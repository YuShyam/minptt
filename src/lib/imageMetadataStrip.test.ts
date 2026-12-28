import { describe, expect, it } from 'vitest';
import { ImageMetadataStripError, stripImageMetadata } from './imageMetadataStrip';

const encoder = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function u16be(value: number): Uint8Array {
  return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}

function u32be(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  return concat(new Uint8Array([0xff, marker]), u16be(payload.byteLength + 2), payload);
}

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type: string, data: Uint8Array, crc = new Uint8Array([0xde, 0xad, 0xbe, 0xef])): Uint8Array {
  return concat(u32be(data.byteLength), encoder.encode(type), data, crc);
}

function webpChunk(fourCC: string, data: Uint8Array): Uint8Array {
  const pad = data.byteLength & 1 ? new Uint8Array([0x00]) : new Uint8Array(0);
  return concat(encoder.encode(fourCC), u32le(data.byteLength), data, pad);
}

function makeWebp(...chunks: Uint8Array[]): Uint8Array {
  const body = concat(encoder.encode('WEBP'), ...chunks);
  return concat(encoder.encode('RIFF'), u32le(body.byteLength), body);
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  const target = encoder.encode(needle);
  outer: for (let i = 0; i <= bytes.byteLength - target.byteLength; i++) {
    for (let j = 0; j < target.byteLength; j++) {
      if (bytes[i + j] !== target[j]) continue outer;
    }
    return true;
  }
  return false;
}

describe('stripImageMetadata', () => {
  describe('input & MIME validation', () => {
    it('rejects empty or unrecognized inputs and MIME mismatches', () => {
      expect(() => stripImageMetadata(new Uint8Array(0))).toThrow(ImageMetadataStripError);
      expect(() => stripImageMetadata(encoder.encode('not an image'))).toThrow(ImageMetadataStripError);
      expect(() => stripImageMetadata(encoder.encode('GIF89a\x01\x00\x01\x00'))).toThrow(
        ImageMetadataStripError,
      );

      const minimalJpeg = concat(
        new Uint8Array([0xff, 0xd8]),
        jpegSegment(0xda, new Uint8Array([0x01, 0x00, 0x00, 0x3f, 0x00])),
        new Uint8Array([0x12, 0x34, 0xff, 0xd9]),
      );
      expect(() => stripImageMetadata(minimalJpeg, 'image/png')).toThrow(ImageMetadataStripError);
      expect(() => stripImageMetadata(minimalJpeg, 'image/webp')).toThrow(ImageMetadataStripError);
      expect(() => stripImageMetadata(minimalJpeg, 'image/gif')).toThrow(ImageMetadataStripError);

      // Accepts image/jpg alias and MIME parameters
      const aliasRes = stripImageMetadata(minimalJpeg, 'image/jpg; charset=binary');
      expect(aliasRes.mimeType).toBe('image/jpeg');
      expect(aliasRes.strippedCount).toBe(0);
    });
  });

  describe('JPEG', () => {
    it('strips APP1 EXIF/GPS, APP2 ICC, APP13 IPTC, and COM while keeping APP0 and byte-stuffed scan data', () => {
      const app0 = jpegSegment(0xe0, concat(encoder.encode('JFIF\0'), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 0, 0])));
      const app1 = jpegSegment(0xe1, encoder.encode('Exif\0\0GPS_SECRET_25.0330_121.5654'));
      const app2 = jpegSegment(0xe2, encoder.encode('ICC_PROFILE_DATA'));
      const app13 = jpegSegment(0xed, encoder.encode('Photoshop 3.0 IPTC'));
      const com = jpegSegment(0xfe, encoder.encode('Captured on Private Phone'));
      const dqt = jpegSegment(0xdb, new Uint8Array([0x00, 0x10, 0x20, 0x30]));
      const sof0 = jpegSegment(0xc0, new Uint8Array([0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]));
      const dht = jpegSegment(0xc4, new Uint8Array([0x00, 0x01, 0x02]));
      const dri = jpegSegment(0xdd, new Uint8Array([0x00, 0x04]));
      const sosHeader = jpegSegment(0xda, new Uint8Array([0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]));
      // Include byte-stuffed 0xFF 0x00 and restart marker 0xFF 0xD0 inside entropy-coded data
      const scanData = new Uint8Array([0xaa, 0xff, 0x00, 0xbb, 0xff, 0xd0, 0xcc, 0xff, 0x00]);
      // Fill 0xFF padding before COM
      const filledCom = concat(new Uint8Array([0xff, 0xff]), com);
      const trailingJunk = encoder.encode('TRAILING_SECRET_AFTER_EOI');

      const input = concat(
        new Uint8Array([0xff, 0xd8]),
        app0,
        app1,
        app2,
        app13,
        filledCom,
        dqt,
        sof0,
        dht,
        dri,
        sosHeader,
        scanData,
        new Uint8Array([0xff, 0xd9]),
        trailingJunk,
      );

      const expected = concat(
        new Uint8Array([0xff, 0xd8]),
        app0,
        dqt,
        sof0,
        dht,
        dri,
        sosHeader,
        scanData,
        new Uint8Array([0xff, 0xd9]),
      );

      const result = stripImageMetadata(input, 'image/jpeg');
      expect(result.mimeType).toBe('image/jpeg');
      expect(result.strippedCount).toBe(4);
      expect(result.bytes).toEqual(expected);
      expect(containsAscii(result.bytes, 'GPS_SECRET')).toBe(false);
      expect(containsAscii(result.bytes, 'ICC_PROFILE')).toBe(false);
      expect(containsAscii(result.bytes, 'IPTC')).toBe(false);
      expect(containsAscii(result.bytes, 'Private Phone')).toBe(false);
      expect(containsAscii(result.bytes, 'TRAILING_SECRET')).toBe(false);
      expect(containsAscii(result.bytes, 'JFIF')).toBe(true);
    });

    it('supports progressive multi-SOS JPEGs and strips metadata between scans', () => {
      const sof2 = jpegSegment(0xc2, new Uint8Array([0x08, 0x00, 0x02, 0x00, 0x02, 0x01]));
      const sos1 = jpegSegment(0xda, new Uint8Array([0x01, 0x01, 0x00, 0x00, 0x00, 0x00]));
      const scan1 = new Uint8Array([0x11, 0xff, 0x00, 0x22]);
      const midCom = jpegSegment(0xfe, encoder.encode('MID_SCAN_COMMENT'));
      const dht2 = jpegSegment(0xc4, new Uint8Array([0x10, 0x05]));
      const sos2 = jpegSegment(0xda, new Uint8Array([0x01, 0x01, 0x00, 0x01, 0x3f, 0x00]));
      const scan2 = new Uint8Array([0x33, 0xff, 0xd7, 0x44]);

      const input = concat(
        new Uint8Array([0xff, 0xd8]),
        sof2,
        sos1,
        scan1,
        midCom,
        dht2,
        sos2,
        scan2,
        new Uint8Array([0xff, 0xff, 0xd9]),
      );

      const expected = concat(
        new Uint8Array([0xff, 0xd8]),
        sof2,
        sos1,
        scan1,
        dht2,
        sos2,
        scan2,
        new Uint8Array([0xff, 0xd9]),
      );

      const result = stripImageMetadata(input);
      expect(result.strippedCount).toBe(1);
      expect(result.bytes).toEqual(expected);
      expect(containsAscii(result.bytes, 'MID_SCAN_COMMENT')).toBe(false);
    });

    it('returns a zero-metadata JPEG intact and handles non-zero Uint8Array byteOffset', () => {
      const clean = concat(
        new Uint8Array([0xff, 0xd8]),
        jpegSegment(0xe0, encoder.encode('JFIF\0')),
        jpegSegment(0xda, new Uint8Array([0x01, 0x02])),
        new Uint8Array([0x55, 0x66, 0xff, 0xd9]),
      );
      const padded = concat(new Uint8Array([0x00, 0x99, 0x88]), clean, new Uint8Array([0x77]));
      const view = padded.subarray(3, 3 + clean.byteLength);

      const result = stripImageMetadata(view, 'image/jpeg');
      expect(result.strippedCount).toBe(0);
      expect(result.bytes).toEqual(clean);
      expect(result.bytes).not.toBe(view);
    });

    it('throws on malformed or truncated JPEGs', () => {
      // Truncated length
      expect(() => stripImageMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00]))).toThrow(
        ImageMetadataStripError,
      );
      // Segment length < 2
      expect(() => stripImageMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x01, 0xff, 0xd9]))).toThrow(
        ImageMetadataStripError,
      );
      // Out-of-bounds segment
      expect(() => stripImageMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toThrow(
        ImageMetadataStripError,
      );
      // Missing SOS
      expect(() =>
        stripImageMetadata(
          concat(new Uint8Array([0xff, 0xd8]), jpegSegment(0xe0, encoder.encode('JFIF\0')), new Uint8Array([0xff, 0xd9])),
        ),
      ).toThrow(ImageMetadataStripError);
      // Missing EOI after SOS
      expect(() =>
        stripImageMetadata(
          concat(new Uint8Array([0xff, 0xd8]), jpegSegment(0xda, new Uint8Array([0x01])), new Uint8Array([0xaa, 0xbb])),
        ),
      ).toThrow(ImageMetadataStripError);
      // Truncated at trailing 0xFF inside entropy scan
      expect(() =>
        stripImageMetadata(
          concat(new Uint8Array([0xff, 0xd8]), jpegSegment(0xda, new Uint8Array([0x01])), new Uint8Array([0xaa, 0xff])),
        ),
      ).toThrow(ImageMetadataStripError);
      // Non-0xFF marker prefix between segments
      expect(() =>
        stripImageMetadata(new Uint8Array([0xff, 0xd8, 0x12, 0x34, 0xff, 0xd9])),
      ).toThrow(ImageMetadataStripError);
    });
  });

  describe('PNG', () => {
    it('strips eXIf, tEXt, iTXt, zTXt, and tIME while preserving critical and rendering chunks', () => {
      const ihdr = pngChunk('IHDR', new Uint8Array(13));
      const srgb = pngChunk('sRGB', new Uint8Array([0x00]));
      const gama = pngChunk('gAMA', u32be(45455));
      const phys = pngChunk('pHYs', new Uint8Array([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]));
      const exif = pngChunk('eXIf', encoder.encode('GPS_EXIF_PAYLOAD'));
      const text = pngChunk('tEXt', encoder.encode('Author\0SecretUser'));
      const itxt = pngChunk('iTXt', encoder.encode('XML:com.adobe.xmp\0\0\0\0\0<xmp/>'));
      const ztxt = pngChunk('zTXt', encoder.encode('Comment\0\0compressed'));
      const time = pngChunk('tIME', new Uint8Array([0x07, 0xea, 12, 28, 3, 55, 0]));
      const idat = pngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]));
      const iend = pngChunk('IEND', new Uint8Array(0));

      const input = concat(PNG_SIG, ihdr, srgb, exif, text, gama, itxt, phys, ztxt, time, idat, iend);
      const expected = concat(PNG_SIG, ihdr, srgb, gama, phys, idat, iend);

      const result = stripImageMetadata(input, 'image/png');
      expect(result.mimeType).toBe('image/png');
      expect(result.strippedCount).toBe(5);
      expect(result.bytes).toEqual(expected);
      expect(containsAscii(result.bytes, 'SecretUser')).toBe(false);
      expect(containsAscii(result.bytes, 'GPS_EXIF')).toBe(false);
      expect(containsAscii(result.bytes, 'sRGB')).toBe(true);
      expect(containsAscii(result.bytes, 'IDAT')).toBe(true);
    });

    it('returns a zero-metadata PNG intact', () => {
      const clean = concat(
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        pngChunk('IDAT', new Uint8Array([0x01, 0x02])),
        pngChunk('IEND', new Uint8Array(0)),
      );
      const result = stripImageMetadata(clean);
      expect(result.strippedCount).toBe(0);
      expect(result.bytes).toEqual(clean);
    });

    it('throws on malformed or truncated PNGs', () => {
      // Missing IHDR first
      expect(() =>
        stripImageMetadata(
          concat(PNG_SIG, pngChunk('IDAT', new Uint8Array([0x01])), pngChunk('IEND', new Uint8Array(0))),
        ),
      ).toThrow(ImageMetadataStripError);
      // Missing IEND
      expect(() =>
        stripImageMetadata(concat(PNG_SIG, pngChunk('IHDR', new Uint8Array(13)))),
      ).toThrow(ImageMetadataStripError);
      // Non-ASCII chunk type
      const badType = concat(
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        u32be(0),
        new Uint8Array([0x80, 0x50, 0x4e, 0x47]),
        new Uint8Array([0, 0, 0, 0]),
        pngChunk('IEND', new Uint8Array(0)),
      );
      expect(() => stripImageMetadata(badType)).toThrow(ImageMetadataStripError);
      // Truncated chunk (uint32 length exceeds file)
      const truncated = concat(
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        u32be(100),
        encoder.encode('IDAT'),
        new Uint8Array([0x01, 0x02]),
      );
      expect(() => stripImageMetadata(truncated)).toThrow(ImageMetadataStripError);
      // uint32 overflow length (0xffffffff)
      const overflow = concat(
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        u32be(0xffffffff),
        encoder.encode('tEXt'),
        new Uint8Array([0, 0, 0, 0]),
        pngChunk('IEND', new Uint8Array(0)),
      );
      expect(() => stripImageMetadata(overflow)).toThrow(ImageMetadataStripError);
      // Non-empty IEND
      const badIend = concat(
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        pngChunk('IEND', new Uint8Array([0x01])),
      );
      expect(() => stripImageMetadata(badIend)).toThrow(ImageMetadataStripError);
    });
  });

  describe('WebP', () => {
    it('strips EXIF and XMP chunks from VP8X WebP, clears EXIF/XMP flags, and updates RIFF size', () => {
      // Flags: ICC (0x20) | Alpha (0x10) | EXIF (0x08) | XMP (0x04) = 0x3c
      const vp8xPayload = new Uint8Array([0x3c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
      const vp8x = webpChunk('VP8X', vp8xPayload);
      const vp8 = webpChunk('VP8 ', new Uint8Array([0x9d, 0x01, 0x2a, 0x01, 0x00])); // odd length 5 -> padded to 6
      const exif = webpChunk('EXIF', encoder.encode('EXIF_GPS_12345'));
      const xmp = webpChunk('XMP ', encoder.encode('<x:xmpmeta>secret</x:xmpmeta>')); // odd length 29 -> padded to 30

      const input = makeWebp(vp8x, vp8, exif, xmp);
      const inputSnapshot = new Uint8Array(input);
      const result = stripImageMetadata(input, 'image/webp');

      expect(result.mimeType).toBe('image/webp');
      expect(result.strippedCount).toBe(2);
      expect(containsAscii(result.bytes, 'EXIF_GPS')).toBe(false);
      expect(containsAscii(result.bytes, 'xmpmeta')).toBe(false);
      expect(containsAscii(result.bytes, 'VP8 ')).toBe(true);

      // Verify updated RIFF size matches out.length - 8
      const outRiffSize = new DataView(result.bytes.buffer, result.bytes.byteOffset).getUint32(4, true);
      expect(outRiffSize).toBe(result.bytes.byteLength - 8);

      // Verify VP8X flags cleared EXIF (0x08) and XMP (0x04) while keeping ICC (0x20) and Alpha (0x10)
      expect(result.bytes[12 + 8]).toBe(0x30);
      // Verify input buffer was not mutated
      expect(input).toEqual(inputSnapshot);
    });

    it('supports VP8L, animated VP8X+ANMF, and zero-metadata WebP intact', () => {
      const vp8lClean = makeWebp(webpChunk('VP8L', new Uint8Array([0x2f, 0x00, 0x00, 0x00])));
      const vp8lRes = stripImageMetadata(vp8lClean);
      expect(vp8lRes.strippedCount).toBe(0);
      expect(vp8lRes.bytes).toEqual(vp8lClean);

      const animVp8x = webpChunk(
        'VP8X',
        new Uint8Array([0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 0]), // EXIF (0x08) | Animation (0x02)
      );
      const anim = webpChunk('ANIM', new Uint8Array([0, 0, 0, 0, 0, 0]));
      const anmf = webpChunk('ANMF', new Uint8Array(16));
      const exif = webpChunk('EXIF', encoder.encode('ANIM_EXIF'));
      const animInput = makeWebp(animVp8x, anim, anmf, exif);
      const animRes = stripImageMetadata(animInput);
      expect(animRes.strippedCount).toBe(1);
      expect(animRes.bytes[20]).toBe(0x02);
    });

    it('throws on malformed or truncated WebPs', () => {
      // Oversized riffSize
      const oversized = concat(encoder.encode('RIFF'), u32le(999), encoder.encode('WEBP'));
      expect(() => stripImageMetadata(oversized)).toThrow(ImageMetadataStripError);
      // riffSize < 4
      const tinyRiff = concat(encoder.encode('RIFF'), u32le(2), encoder.encode('WEBP'));
      expect(() => stripImageMetadata(tinyRiff)).toThrow(ImageMetadataStripError);
      // Malformed VP8X (< 10 bytes)
      const shortVp8x = makeWebp(
        webpChunk('VP8X', new Uint8Array([0x00, 0x00, 0x00, 0x00])),
        webpChunk('VP8 ', new Uint8Array([1, 2, 3, 4])),
      );
      expect(() => stripImageMetadata(shortVp8x)).toThrow(ImageMetadataStripError);
      // Missing image payload chunk (only VP8X + EXIF)
      const noPayload = makeWebp(
        webpChunk('VP8X', new Uint8Array(10)),
        webpChunk('EXIF', encoder.encode('ONLY_EXIF')),
      );
      expect(() => stripImageMetadata(noPayload)).toThrow(ImageMetadataStripError);
      // Truncated chunk body
      const truncBody = concat(
        encoder.encode('RIFF'),
        u32le(4 + 8 + 2),
        encoder.encode('WEBP'),
        encoder.encode('VP8 '),
        u32le(10),
        new Uint8Array([1, 2]),
      );
      expect(() => stripImageMetadata(truncBody)).toThrow(ImageMetadataStripError);
    });
  });
});
