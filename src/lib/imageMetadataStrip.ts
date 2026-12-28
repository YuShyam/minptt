export type StrippedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export type ImageMetadataStripErrorCode =
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_FORMAT'
  | 'MIME_MISMATCH'
  | 'MALFORMED_IMAGE';

export interface StripImageMetadataResult {
  bytes: Uint8Array;
  mimeType: StrippedImageMimeType;
  strippedCount: number;
}

export class ImageMetadataStripError extends Error {
  readonly code: ImageMetadataStripErrorCode;

  constructor(message: string, code: ImageMetadataStripErrorCode) {
    super(message);
    this.name = 'ImageMetadataStripError';
    this.code = code;
  }
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_MAX_CHUNK_LENGTH = 0x7fffffff;
const STRIPPED_PNG_CHUNKS: ReadonlySet<string> = new Set([
  'eXIf',
  'tEXt',
  'iTXt',
  'zTXt',
  'tIME',
]);

const WEBP_VP8X_EXIF_FLAG = 0x08;
const WEBP_VP8X_XMP_FLAG = 0x04;
const WEBP_VP8X_MIN_SIZE = 10;

function normalizeExpectedMime(mimeType: string | undefined): string | null {
  if (!mimeType) return null;
  const cleaned = mimeType.trim().toLowerCase().split(';')[0].trim();
  if (!cleaned) return null;
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return cleaned;
}

function detectImageMime(bytes: Uint8Array): StrippedImageMimeType | null {
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg';
  }
  if (bytes.byteLength >= PNG_SIGNATURE.byteLength) {
    let matchesPng = true;
    for (let i = 0; i < PNG_SIGNATURE.byteLength; i++) {
      if (bytes[i] !== PNG_SIGNATURE[i]) {
        matchesPng = false;
        break;
      }
    }
    if (matchesPng) return 'image/png';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  return null;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

function isAsciiLetter(byte: number): boolean {
  return (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
}

function isPrintableAscii(byte: number): boolean {
  return byte >= 0x20 && byte <= 0x7e;
}

function isRestartMarker(marker: number): boolean {
  return marker >= 0xd0 && marker <= 0xd7;
}

function stripJpegMetadata(bytes: Uint8Array): StripImageMetadataResult {
  const len = bytes.byteLength;
  const parts: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  let offset = 2;
  let strippedCount = 0;
  let sawSos = false;
  let sawEoi = false;

  while (offset < len) {
    if (bytes[offset] !== 0xff) {
      throw new ImageMetadataStripError('Expected JPEG marker prefix 0xFF', 'MALFORMED_IMAGE');
    }
    while (offset < len && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= len) {
      throw new ImageMetadataStripError('Truncated JPEG marker', 'MALFORMED_IMAGE');
    }
    const marker = bytes[offset++];

    if (marker === 0x00 || marker === 0xd8) {
      throw new ImageMetadataStripError(
        `Unexpected JPEG marker 0xFF${marker.toString(16).padStart(2, '0').toUpperCase()}`,
        'MALFORMED_IMAGE',
      );
    }

    if (marker === 0xd9) {
      parts.push(new Uint8Array([0xff, 0xd9]));
      sawEoi = true;
      break;
    }

    // Standalone markers without a length field (TEM and RST0-RST7)
    if (marker === 0x01 || isRestartMarker(marker)) {
      parts.push(new Uint8Array([0xff, marker]));
      continue;
    }

    if (offset + 2 > len) {
      throw new ImageMetadataStripError('Truncated JPEG segment length', 'MALFORMED_IMAGE');
    }
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2) {
      throw new ImageMetadataStripError('Invalid JPEG segment length', 'MALFORMED_IMAGE');
    }
    if (segLen > len - offset) {
      throw new ImageMetadataStripError('JPEG segment extends past end of file', 'MALFORMED_IMAGE');
    }
    const segEnd = offset + segLen;

    if (marker === 0xda) {
      // SOS header followed by entropy-coded scan data
      sawSos = true;
      parts.push(new Uint8Array([0xff, 0xda]), bytes.subarray(offset, segEnd));
      offset = segEnd;

      const scanStart = offset;
      let nextMarker: number | null = null;
      let nextMarkerStart = offset;

      while (offset < len) {
        if (bytes[offset] !== 0xff) {
          offset++;
          continue;
        }
        const ffStart = offset;
        while (offset < len && bytes[offset] === 0xff) {
          offset++;
        }
        if (offset >= len) {
          throw new ImageMetadataStripError(
            'Truncated JPEG entropy-coded scan before EOI',
            'MALFORMED_IMAGE',
          );
        }
        const code = bytes[offset++];
        if (code === 0x00 || isRestartMarker(code)) {
          continue;
        }
        nextMarkerStart = ffStart;
        nextMarker = code;
        break;
      }

      if (nextMarker === null) {
        throw new ImageMetadataStripError('Missing JPEG EOI marker after SOS', 'MALFORMED_IMAGE');
      }

      if (nextMarkerStart > scanStart) {
        parts.push(bytes.subarray(scanStart, nextMarkerStart));
      }

      if (nextMarker === 0xd9) {
        parts.push(new Uint8Array([0xff, 0xd9]));
        sawEoi = true;
        break;
      }

      // Rewind to the start of the next marker (e.g. progressive JPEG DHT/SOS/DRI)
      offset = nextMarkerStart;
      continue;
    }

    // Strip APP1-APP15 (EXIF/GPS/XMP/IPTC/ICC/Adobe/etc.) and COM; preserve APP0 and image markers
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      strippedCount++;
    } else {
      parts.push(new Uint8Array([0xff, marker]), bytes.subarray(offset, segEnd));
    }

    offset = segEnd;
  }

  if (!sawSos) {
    throw new ImageMetadataStripError('Missing JPEG SOS marker', 'MALFORMED_IMAGE');
  }
  if (!sawEoi) {
    throw new ImageMetadataStripError('Missing JPEG EOI marker', 'MALFORMED_IMAGE');
  }

  return {
    bytes: concatBytes(parts),
    mimeType: 'image/jpeg',
    strippedCount,
  };
}

function stripPngMetadata(bytes: Uint8Array): StripImageMetadataResult {
  const len = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
  const parts: Uint8Array[] = [PNG_SIGNATURE];
  let offset = PNG_SIGNATURE.byteLength;
  let chunkIndex = 0;
  let strippedCount = 0;
  let sawIend = false;

  while (offset < len) {
    if (offset + 12 > len) {
      throw new ImageMetadataStripError('Truncated PNG chunk header', 'MALFORMED_IMAGE');
    }
    const chunkLength = view.getUint32(offset, false);
    if (chunkLength > PNG_MAX_CHUNK_LENGTH || chunkLength > len - offset - 12) {
      throw new ImageMetadataStripError('PNG chunk extends past end of file', 'MALFORMED_IMAGE');
    }

    const b0 = bytes[offset + 4];
    const b1 = bytes[offset + 5];
    const b2 = bytes[offset + 6];
    const b3 = bytes[offset + 7];
    if (!isAsciiLetter(b0) || !isAsciiLetter(b1) || !isAsciiLetter(b2) || !isAsciiLetter(b3)) {
      throw new ImageMetadataStripError('Invalid PNG chunk type', 'MALFORMED_IMAGE');
    }
    const type = String.fromCharCode(b0, b1, b2, b3);

    if (chunkIndex === 0 && type !== 'IHDR') {
      throw new ImageMetadataStripError('PNG must start with an IHDR chunk', 'MALFORMED_IMAGE');
    }
    if (type === 'IEND' && chunkLength !== 0) {
      throw new ImageMetadataStripError('Invalid non-empty PNG IEND chunk', 'MALFORMED_IMAGE');
    }

    const chunkEnd = offset + 12 + chunkLength;
    if (STRIPPED_PNG_CHUNKS.has(type)) {
      strippedCount++;
    } else {
      parts.push(bytes.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;
    chunkIndex++;

    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (chunkIndex === 0) {
    throw new ImageMetadataStripError('PNG contains no chunks', 'MALFORMED_IMAGE');
  }
  if (!sawIend) {
    throw new ImageMetadataStripError('Missing PNG IEND chunk', 'MALFORMED_IMAGE');
  }

  return {
    bytes: concatBytes(parts),
    mimeType: 'image/png',
    strippedCount,
  };
}

function stripWebpMetadata(bytes: Uint8Array): StripImageMetadataResult {
  const len = bytes.byteLength;
  if (len < 12) {
    throw new ImageMetadataStripError('Truncated WebP RIFF header', 'MALFORMED_IMAGE');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
  const riffSize = view.getUint32(4, true);
  if (riffSize < 4 || riffSize > len - 8) {
    throw new ImageMetadataStripError('Invalid WebP RIFF payload size', 'MALFORMED_IMAGE');
  }

  const endOffset = 8 + riffSize;
  const parts: Uint8Array[] = [];
  let payloadBytes = 4; // "WEBP" FourCC
  let offset = 12;
  let strippedCount = 0;
  let hasSimpleImage = false;
  let hasVp8x = false;
  let hasAnmf = false;

  while (offset < endOffset) {
    if (offset + 8 > endOffset) {
      throw new ImageMetadataStripError('Truncated WebP chunk header', 'MALFORMED_IMAGE');
    }
    const b0 = bytes[offset];
    const b1 = bytes[offset + 1];
    const b2 = bytes[offset + 2];
    const b3 = bytes[offset + 3];
    if (
      !isPrintableAscii(b0) ||
      !isPrintableAscii(b1) ||
      !isPrintableAscii(b2) ||
      !isPrintableAscii(b3)
    ) {
      throw new ImageMetadataStripError('Invalid WebP chunk FourCC', 'MALFORMED_IMAGE');
    }
    const fourCC = String.fromCharCode(b0, b1, b2, b3);
    const chunkSize = view.getUint32(offset + 4, true);
    const pad = chunkSize & 1;
    const remaining = endOffset - offset - 8;
    if (chunkSize > remaining || pad > remaining - chunkSize) {
      throw new ImageMetadataStripError('WebP chunk extends past RIFF boundary', 'MALFORMED_IMAGE');
    }

    const chunkEnd = offset + 8 + chunkSize + pad;

    if (fourCC === 'EXIF' || fourCC === 'XMP ') {
      strippedCount++;
    } else if (fourCC === 'VP8X') {
      if (chunkSize < WEBP_VP8X_MIN_SIZE) {
        throw new ImageMetadataStripError('Malformed WebP VP8X chunk', 'MALFORMED_IMAGE');
      }
      hasVp8x = true;
      const copy = new Uint8Array(bytes.subarray(offset, chunkEnd));
      // Clear EXIF (bit 3) and XMP (bit 2) flags in VP8X payload byte 0 without mutating input
      copy[8] &= ~(WEBP_VP8X_EXIF_FLAG | WEBP_VP8X_XMP_FLAG);
      parts.push(copy);
      payloadBytes += copy.byteLength;
    } else {
      if (fourCC === 'VP8 ' || fourCC === 'VP8L') {
        hasSimpleImage = true;
      } else if (fourCC === 'ANMF') {
        hasAnmf = true;
      }
      const slice = bytes.subarray(offset, chunkEnd);
      parts.push(slice);
      payloadBytes += slice.byteLength;
    }

    offset = chunkEnd;
  }

  if (!(hasSimpleImage || (hasVp8x && hasAnmf))) {
    throw new ImageMetadataStripError('WebP missing image bitstream chunk', 'MALFORMED_IMAGE');
  }
  if (payloadBytes > 0xffffffff) {
    throw new ImageMetadataStripError('WebP output exceeds RIFF size limit', 'MALFORMED_IMAGE');
  }

  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(header.buffer).setUint32(4, payloadBytes, true);
  header.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP

  return {
    bytes: concatBytes([header, ...parts]),
    mimeType: 'image/webp',
    strippedCount,
  };
}

const ALLOWED_GIF_APP_EXTENSIONS: ReadonlySet<string> = new Set([
  'NETSCAPE2.0',
  'ANIMEXTS1.0',
]);

function skipGifSubBlocks(bytes: Uint8Array, start: number): number {
  const len = bytes.byteLength;
  let pos = start;
  while (pos < len) {
    const subLen = bytes[pos++];
    if (subLen === 0) return pos;
    if (subLen > len - pos) return -1;
    pos += subLen;
  }
  return -1;
}

/**
 * Strictly validates a GIF87a/GIF89a stream and strips non-animation metadata
 * (Comment 0xFE, Plain Text 0x01, non-looping Application Extensions such as
 * `XMP DataXMP` / `ICCRGBG1012`, and trailing bytes after the 0x3B trailer).
 * Preserves image frames, color tables, Graphic Control Extensions (0xF9), and
 * standard animation extensions (`NETSCAPE2.0`, `ANIMEXTS1.0`).
 * Returns `null` (fail-closed) on invalid headers, truncation, missing trailer,
 * or unknown block introducers/extension labels.
 */
export function stripGifMetadata(bytes: Uint8Array): Uint8Array | null {
  if (!(bytes instanceof Uint8Array)) return null;
  const len = bytes.byteLength;
  // Minimum: 6-byte header + 7-byte Logical Screen Descriptor + 1-byte trailer (0x3B)
  if (len < 14) return null;

  if (
    bytes[0] !== 0x47 || // G
    bytes[1] !== 0x49 || // I
    bytes[2] !== 0x46 || // F
    bytes[3] !== 0x38 || // 8
    (bytes[4] !== 0x37 && bytes[4] !== 0x39) || // 7 or 9
    bytes[5] !== 0x61 // a
  ) {
    return null;
  }

  const lsdPacked = bytes[10];
  const hasGct = (lsdPacked & 0x80) !== 0;
  const gctSize = hasGct ? 3 * (1 << ((lsdPacked & 0x07) + 1)) : 0;
  let offset = 13 + gctSize;
  if (offset >= len) return null;

  const parts: Uint8Array[] = [bytes.subarray(0, offset)];
  let sawTrailer = false;

  while (offset < len) {
    const introducer = bytes[offset];

    if (introducer === 0x3b) {
      parts.push(new Uint8Array([0x3b]));
      sawTrailer = true;
      break;
    }

    if (introducer === 0x2c) {
      // Image Descriptor: 1-byte introducer + 9-byte descriptor
      const blockStart = offset;
      if (offset + 10 > len) return null;
      const imgPacked = bytes[offset + 9];
      const hasLct = (imgPacked & 0x80) !== 0;
      const lctSize = hasLct ? 3 * (1 << ((imgPacked & 0x07) + 1)) : 0;
      const lzwMinPos = offset + 10 + lctSize;
      // 1-byte LZW minimum code size + sub-blocks terminated by 0x00
      if (lzwMinPos + 1 > len) return null;
      const dataEnd = skipGifSubBlocks(bytes, lzwMinPos + 1);
      if (dataEnd === -1) return null;
      parts.push(bytes.subarray(blockStart, dataEnd));
      offset = dataEnd;
      continue;
    }

    if (introducer === 0x21) {
      const blockStart = offset;
      if (offset + 3 > len) return null;
      const label = bytes[offset + 1];
      const subEnd = skipGifSubBlocks(bytes, offset + 2);
      if (subEnd === -1) return null;

      if (label === 0xf9) {
        // Graphic Control Extension (frame delay / disposal / transparency)
        parts.push(bytes.subarray(blockStart, subEnd));
      } else if (label === 0xff) {
        // Application Extension: keep only standard looping animation identifiers
        if (bytes[offset + 2] === 11) {
          const appId = String.fromCharCode(
            bytes[offset + 3],
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
            bytes[offset + 8],
            bytes[offset + 9],
            bytes[offset + 10],
            bytes[offset + 11],
            bytes[offset + 12],
            bytes[offset + 13],
          );
          if (ALLOWED_GIF_APP_EXTENSIONS.has(appId)) {
            parts.push(bytes.subarray(blockStart, subEnd));
          }
        }
      } else if (label === 0xfe || label === 0x01) {
        // Drop Comment (0xFE) and Plain Text (0x01) extensions
      } else {
        return null;
      }

      offset = subEnd;
      continue;
    }

    // Unknown block introducer -> fail closed
    return null;
  }

  if (!sawTrailer) return null;
  return concatBytes(parts);
}

/**
 * Strips EXIF/GPS/XMP/IPTC/comment metadata from JPEG, PNG, and WebP binaries without
 * external dependencies or re-encoding. Fails closed by throwing `ImageMetadataStripError`
 * on unrecognized formats, MIME mismatches, or malformed/truncated containers.
 */
export function stripImageMetadata(
  bytes: Uint8Array,
  mimeType?: string,
): StripImageMetadataResult {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new ImageMetadataStripError('Image data must be a non-empty Uint8Array', 'INVALID_INPUT');
  }

  const detected = detectImageMime(bytes);
  if (!detected) {
    throw new ImageMetadataStripError('Unsupported or unrecognized image format', 'UNSUPPORTED_FORMAT');
  }

  const expected = normalizeExpectedMime(mimeType);
  if (expected && expected !== detected) {
    throw new ImageMetadataStripError(
      `Image MIME type mismatch: expected ${expected}, detected ${detected}`,
      'MIME_MISMATCH',
    );
  }

  switch (detected) {
    case 'image/jpeg':
      return stripJpegMetadata(bytes);
    case 'image/png':
      return stripPngMetadata(bytes);
    case 'image/webp':
      return stripWebpMetadata(bytes);
  }
}
