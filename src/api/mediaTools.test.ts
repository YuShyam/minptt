import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDemoModeOverrideForTests } from '../lib/demoMode';

const mockState = vi.hoisted(() => ({
  nativeApp: false,
  shortenUrlNative: vi.fn(),
  uploadImageNative: vi.fn(),
  cancelUploadNative: vi.fn(),
}));

vi.mock('../native/pttNative', async () => {
  const actual = await vi.importActual<typeof import('../native/pttNative')>('../native/pttNative');
  return {
    ...actual,
    isNativeApp: () => mockState.nativeApp,
    PttNative: {
      ...actual.PttNative,
      shortenUrl: (...args: unknown[]) => mockState.shortenUrlNative(...args),
      uploadImage: (...args: unknown[]) => mockState.uploadImageNative(...args),
      cancelUpload: (...args: unknown[]) => mockState.cancelUploadNative(...args),
    },
  };
});

import { base64ToBytes, bytesToBase64 } from '../native/pttNative';
import {
  clearMediaToolsCache,
  prepareImageForUpload,
  shortenUrl,
  shortenUrlsInText,
  uploadImageFile,
} from './mediaTools';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('latin1');

const MINIMAL_GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
  0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, // LSD (1x1, no GCT)
  0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, // Image descriptor
  0x02, 0x02, 0x4c, 0x01, 0x00, // LZW data
  0x3b, // Trailer
]);
const MINIMAL_GIF_BASE64 = bytesToBase64(MINIMAL_GIF_BYTES);

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function makeJpegWithExif(secret: string): Uint8Array {
  const exifPayload = textEncoder.encode(`Exif\0\0${secret}`);
  const app1Len = exifPayload.byteLength + 2;
  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    new Uint8Array([0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff]),
    exifPayload,
    new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]),
    new Uint8Array([0xaa, 0xff, 0x00, 0xbb]),
    new Uint8Array([0xff, 0xd9]),
  );
}

function makePngWithText(secret: string): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const lenBuf = new Uint8Array(4);
    new DataView(lenBuf.buffer).setUint32(0, data.byteLength, false);
    return concatBytes(lenBuf, textEncoder.encode(type), data, new Uint8Array([0, 0, 0, 0]));
  };
  return concatBytes(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', new Uint8Array(13)),
    chunk('tEXt', textEncoder.encode(`Comment\0${secret}`)),
    chunk('IDAT', new Uint8Array([0x01, 0x02])),
    chunk('IEND', new Uint8Array(0)),
  );
}

function makeWebpWithExif(secret: string): Uint8Array {
  const u32le = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    return b;
  };
  const chunk = (fourCC: string, data: Uint8Array) =>
    concatBytes(
      textEncoder.encode(fourCC),
      u32le(data.byteLength),
      data,
      data.byteLength & 1 ? new Uint8Array([0]) : new Uint8Array(0),
    );
  const vp8x = chunk('VP8X', new Uint8Array([0x18, 0, 0, 0, 0, 0, 0, 0, 0, 0])); // Alpha | EXIF
  const vp8 = chunk('VP8 ', new Uint8Array([0x9d, 0x01, 0x2a, 0x01]));
  const exif = chunk('EXIF', textEncoder.encode(secret));
  const body = concatBytes(textEncoder.encode('WEBP'), vp8x, vp8, exif);
  return concatBytes(textEncoder.encode('RIFF'), u32le(body.byteLength), body);
}

function makeFile(bytes: Uint8Array, name: string, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe('src/api/mediaTools', () => {
  beforeEach(() => {
    clearMediaToolsCache();
    setDemoModeOverrideForTests(null);
    mockState.nativeApp = false;
    mockState.shortenUrlNative.mockReset();
    mockState.uploadImageNative.mockReset();
    mockState.cancelUploadNative.mockReset().mockResolvedValue(undefined);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    setDemoModeOverrideForTests(null);
    vi.unstubAllGlobals();
  });

  describe('demo mode guards', () => {
    it('rejects shortenUrl, shortenUrlsInText, and uploadImageFile in demo mode with zero network calls', async () => {
      setDemoModeOverrideForTests({ demoMode: true });
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await expect(
        shortenUrl('https://www.example.com/very/long/article/path'),
      ).rejects.toThrow('試用模式不支援縮網址，請下載 App 使用');

      await expect(
        shortenUrlsInText('see https://www.example.com/very/long/article/path'),
      ).rejects.toThrow('試用模式不支援縮網址，請下載 App 使用');

      const gif = makeFile(new Uint8Array([0x47, 0x49, 0x46, 0x38]), 'a.gif', 'image/gif');
      await expect(uploadImageFile(gif)).rejects.toThrow('試用模式不支援圖床上傳，請下載 App 使用');

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockState.shortenUrlNative).not.toHaveBeenCalled();
      expect(mockState.uploadImageNative).not.toHaveBeenCalled();
    });
  });

  describe('prepareImageForUpload', () => {
    it('validates and strips GIF metadata if <= 8 MB, preserves animation, and rejects invalid/mislabeled or > 8 MB GIFs', async () => {
      const prepared = await prepareImageForUpload(makeFile(MINIMAL_GIF_BYTES, 'funny cat.gif', 'image/gif'));
      expect(prepared.mimeType).toBe('image/gif');
      expect(prepared.filename).toBe('funny_cat.gif');
      expect(prepared.originalBytes).toBe(MINIMAL_GIF_BYTES.byteLength);
      expect(prepared.finalBytes).toBe(MINIMAL_GIF_BYTES.byteLength);
      expect(prepared.dataBase64).toBe(MINIMAL_GIF_BASE64);

      // GIF with NETSCAPE2.0 + Comment + XMP + trailing junk -> keeps NETSCAPE2.0, strips metadata & tail
      const netscape = concatBytes(
        new Uint8Array([0x21, 0xff, 0x0b]),
        textEncoder.encode('NETSCAPE2.0'),
        new Uint8Array([0x03, 0x01, 0x00, 0x00, 0x00]),
      );
      const comment = concatBytes(
        new Uint8Array([0x21, 0xfe, 10]),
        textEncoder.encode('GIF_SECRET'),
        new Uint8Array([0x00]),
      );
      const xmp = concatBytes(
        new Uint8Array([0x21, 0xff, 0x0b]),
        textEncoder.encode('XMP DataXMP'),
        new Uint8Array([9]),
        textEncoder.encode('XMP_TOKEN'),
        new Uint8Array([0x00]),
      );
      const dirtyGif = concatBytes(
        MINIMAL_GIF_BYTES.subarray(0, 13),
        netscape,
        comment,
        xmp,
        MINIMAL_GIF_BYTES.subarray(13),
        textEncoder.encode('TAIL_SECRET'),
      );
      const stripped = await prepareImageForUpload(makeFile(dirtyGif, 'anim.gif', 'image/gif'));
      const decoded = textDecoder.decode(base64ToBytes(stripped.dataBase64));
      expect(stripped.finalBytes).toBeLessThan(dirtyGif.byteLength);
      expect(decoded).toContain('NETSCAPE2.0');
      expect(decoded).not.toContain('GIF_SECRET');
      expect(decoded).not.toContain('XMP_TOKEN');
      expect(decoded).not.toContain('TAIL_SECRET');

      // Empty-MIME JPEG named photo.gif must be rejected fail-closed (no EXIF bypass!)
      const spoofedGif = makeFile(makeJpegWithExif('SPOOF_GPS_SECRET'), 'photo.gif', '');
      await expect(prepareImageForUpload(spoofedGif)).rejects.toThrow(
        '無法驗證 GIF 圖片格式或清除中繼資料，已取消上傳',
      );
      const spoofedGifWithMime = makeFile(makeJpegWithExif('SPOOF_GPS_SECRET'), 'photo.gif', 'image/gif');
      await expect(prepareImageForUpload(spoofedGifWithMime)).rejects.toThrow(
        '無法驗證 GIF 圖片格式或清除中繼資料，已取消上傳',
      );
      // Truncated header-only GIF89a must also fail closed
      const truncatedGif = makeFile(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'short.gif', 'image/gif');
      await expect(prepareImageForUpload(truncatedGif)).rejects.toThrow(
        '無法驗證 GIF 圖片格式或清除中繼資料，已取消上傳',
      );

      const bigGif = makeFile(new Uint8Array(8 * 1024 * 1024 + 1), 'huge.gif', 'image/gif');
      await expect(prepareImageForUpload(bigGif)).rejects.toThrow('GIF 動圖超過 8 MB 上限');
    });

    it('rejects non-image files and files over 25 MB', async () => {
      const pdf = makeFile(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'doc.pdf', 'application/pdf');
      await expect(prepareImageForUpload(pdf)).rejects.toThrow('不支援的檔案格式');

      const fakeLarge = {
        name: 'huge.jpg',
        type: 'image/jpeg',
        size: 26 * 1024 * 1024,
      } as unknown as File;
      await expect(prepareImageForUpload(fakeLarge)).rejects.toThrow('上限 25 MB');
    });

    it('strips binary metadata for valid JPEG/PNG/WebP when canvas decode is unavailable', async () => {
      const jpegBytes = makeJpegWithExif('GPS_TAIPEI_SECRET');
      const jpegPrepared = await prepareImageForUpload(makeFile(jpegBytes, 'IMG_1024.JPG', ''));
      expect(jpegPrepared.mimeType).toBe('image/jpeg');
      expect(jpegPrepared.filename).toBe('IMG_1024.jpg');
      expect(jpegPrepared.finalBytes).toBeLessThan(jpegBytes.byteLength);
      expect(textDecoder.decode(base64ToBytes(jpegPrepared.dataBase64))).not.toContain(
        'GPS_TAIPEI_SECRET',
      );

      const pngBytes = makePngWithText('PNG_AUTHOR_SECRET');
      const pngPrepared = await prepareImageForUpload(makeFile(pngBytes, 'shot.png', 'image/png'));
      expect(pngPrepared.mimeType).toBe('image/png');
      expect(pngPrepared.finalBytes).toBeLessThan(pngBytes.byteLength);
      expect(textDecoder.decode(base64ToBytes(pngPrepared.dataBase64))).not.toContain(
        'PNG_AUTHOR_SECRET',
      );

      const webpBytes = makeWebpWithExif('WEBP_EXIF_SECRET');
      const webpPrepared = await prepareImageForUpload(makeFile(webpBytes, 'pic.webp', 'image/webp'));
      expect(webpPrepared.mimeType).toBe('image/webp');
      const decodedWebp = base64ToBytes(webpPrepared.dataBase64);
      expect(decodedWebp.byteLength).toBeLessThan(webpBytes.byteLength);
      expect(textDecoder.decode(decodedWebp)).not.toContain('WEBP_EXIF_SECRET');
      // VP8X EXIF flag (0x08) cleared while Alpha (0x10) preserved
      expect(decodedWebp[20]).toBe(0x10);
    });

    it('fails closed when canvas is unavailable and bytes are corrupt, truncated, or MIME-mismatched', async () => {
      const truncatedJpeg = makeFile(
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        'broken.jpg',
        'image/jpeg',
      );
      await expect(prepareImageForUpload(truncatedJpeg)).rejects.toThrow(
        '無法移除圖片 EXIF／中繼資料，為保護隱私已取消上傳',
      );

      const mismatched = makeFile(makePngWithText('secret'), 'spoof.jpg', 'image/jpeg');
      await expect(prepareImageForUpload(mismatched)).rejects.toThrow(
        '無法移除圖片 EXIF／中繼資料，為保護隱私已取消上傳',
      );

      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      await expect(uploadImageFile(truncatedJpeg)).rejects.toThrow(
        '無法移除圖片 EXIF／中繼資料，為保護隱私已取消上傳',
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('resizes oversized photos to max 1920px and fills #ffffff before re-encoding as JPEG via canvas', async () => {
      const ops: string[] = [];
      const close = vi.fn();
      const fakeOutBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
      const fakeCtx = {
        fillStyle: '',
        fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
          ops.push(`fillRect:${fakeCtx.fillStyle}:${x},${y},${w},${h}`);
        }),
        drawImage: vi.fn(() => {
          ops.push('drawImage');
        }),
        getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([255, 255, 255, 255]) })),
      };
      const fakeCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn(() => fakeCtx),
        toBlob: vi.fn((cb: (b: Blob | null) => void, mime: string, quality?: number) => {
          expect(mime).toBe('image/jpeg');
          expect(quality).toBe(0.85);
          cb(new Blob([fakeOutBytes], { type: mime }));
        }),
      };

      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(async () => ({ width: 4000, height: 3000, close })),
      );
      vi.stubGlobal('document', {
        createElement: vi.fn((tag: string) => {
          if (tag === 'canvas') return fakeCanvas as unknown as HTMLCanvasElement;
          throw new Error(`unexpected tag ${tag}`);
        }),
      });

      const raw = makeFile(new Uint8Array(1024), 'IMG_9999.PNG', 'image/png');
      const prepared = await prepareImageForUpload(raw);
      expect(fakeCanvas.width).toBe(1920);
      expect(fakeCanvas.height).toBe(1440);
      expect(ops.slice(-2)).toEqual(['fillRect:#ffffff:0,0,1920,1440', 'drawImage']);
      expect(close).toHaveBeenCalledTimes(1);
      expect(prepared.mimeType).toBe('image/jpeg');
      expect(prepared.filename).toBe('IMG_9999.jpg');
      expect(prepared.originalBytes).toBe(1024);
      expect(prepared.finalBytes).toBe(fakeOutBytes.byteLength);
    });

    it('fills #ffffff before drawImage for WebP and when transparent PNG falls back to JPEG', async () => {
      const ops: string[] = [];
      const close = vi.fn();
      const fakeOutBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
      let blobCalls = 0;
      const fakeCtx = {
        fillStyle: '',
        fillRect: vi.fn(() => {
          ops.push(`fillRect:${fakeCtx.fillStyle}`);
        }),
        drawImage: vi.fn(() => {
          ops.push('drawImage');
        }),
        getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([0, 0, 0, 0]) })),
      };
      const fakeCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn(() => fakeCtx),
        toBlob: vi.fn((cb: (b: Blob | null) => void, mime: string) => {
          blobCalls++;
          // Simulate PNG export failing on first call so it retries as JPEG
          if (mime === 'image/png') {
            cb(null);
            return;
          }
          cb(new Blob([fakeOutBytes], { type: mime }));
        }),
      };

      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(async () => ({ width: 800, height: 600, close })),
      );
      vi.stubGlobal('document', {
        createElement: vi.fn(() => fakeCanvas as unknown as HTMLCanvasElement),
      });

      const webpPrepared = await prepareImageForUpload(
        makeFile(new Uint8Array(64), 'alpha.webp', 'image/webp'),
      );
      expect(webpPrepared.mimeType).toBe('image/jpeg');
      expect(ops).toEqual(['fillRect:#ffffff', 'drawImage']);

      ops.length = 0;
      blobCalls = 0;
      const pngPrepared = await prepareImageForUpload(
        makeFile(new Uint8Array(64), 'alpha.png', 'image/png'),
      );
      expect(blobCalls).toBe(2);
      expect(pngPrepared.mimeType).toBe('image/jpeg');
      // Initial transparent draw for alpha check + PNG attempt, then white fill + redraw before JPEG
      expect(ops).toEqual(['drawImage', 'fillRect:#ffffff', 'drawImage']);
    });

    it('rejects prepareImageForUpload when AbortSignal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const gif = makeFile(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'a.gif', 'image/gif');
      await expect(prepareImageForUpload(gif, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
        message: '已取消圖片上傳',
      });
    });
  });

  describe('shortenUrl & shortenUrlsInText', () => {
    it('calls /api/tools/shorten-url on web and caches repeated requests', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ shortUrl: 'https://is.gd/ptt123', provider: 'is.gd' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const url = 'https://www.example.com/news/2026/05/important-announcement';
      const r1 = await shortenUrl(url);
      expect(r1).toEqual({ shortUrl: 'https://is.gd/ptt123', provider: 'is.gd' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/tools/shorten-url',
        expect.objectContaining({ method: 'POST' }),
      );

      const r2 = await shortenUrl(url);
      expect(r2).toEqual(r1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('dispatches to PttNative.shortenUrl on native platforms', async () => {
      mockState.nativeApp = true;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      mockState.shortenUrlNative.mockResolvedValueOnce({
        shortUrl: 'https://is.gd/nat1',
        provider: 'is.gd',
      });

      const res = await shortenUrl('https://www.example.org/native/long/url/test');
      expect(res).toEqual({ shortUrl: 'https://is.gd/nat1', provider: 'is.gd' });
      expect(mockState.shortenUrlNative).toHaveBeenCalledWith({
        url: 'https://www.example.org/native/long/url/test',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('shortens multiple URLs with concurrency <= 3 and preserves failures without corrupting text', async () => {
      let active = 0;
      let maxObserved = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        const body = JSON.parse(String(init?.body)) as { url: string };
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;

        if (body.url.includes('/fail/')) {
          return new Response(JSON.stringify({ error: 'failed' }), { status: 502 });
        }
        const id = body.url.slice(-1);
        return new Response(
          JSON.stringify({ shortUrl: `https://is.gd/u${id}`, provider: 'is.gd' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      });

      const input = [
        '1: https://example.com/very/long/path/item/1',
        '2: https://example.com/very/long/path/item/2',
        '3: https://example.com/very/long/path/fail/3',
        '4: https://example.com/very/long/path/item/4',
        '5: https://example.com/very/long/path/item/5',
        'short: https://is.gd/already1234567890123456789',
      ].join('\n');

      const out = await shortenUrlsInText(input);
      expect(maxObserved).toBeLessThanOrEqual(3);
      expect(out.shortenedCount).toBe(4);
      expect(out.failedCount).toBe(1);
      expect(out.text).toContain('1: https://is.gd/u1');
      expect(out.text).toContain('2: https://is.gd/u2');
      expect(out.text).toContain('3: https://example.com/very/long/path/fail/3');
      expect(out.text).toContain('4: https://is.gd/u4');
      expect(out.text).toContain('5: https://is.gd/u5');
      expect(out.text).toContain('short: https://is.gd/already1234567890123456789');
    });
  });

  describe('uploadImageFile', () => {
    it('uploads via /api/tools/upload-image on web', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ url: 'https://iili.io/web123.gif', provider: 'freeimage.host' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const gif = makeFile(MINIMAL_GIF_BYTES, 'ok.gif', 'image/gif');
      const res = await uploadImageFile(gif);
      expect(res).toEqual({ url: 'https://iili.io/web123.gif', provider: 'freeimage.host' });
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/tools/upload-image',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('dispatches to PttNative.uploadImage on native platforms with a unique requestId', async () => {
      mockState.nativeApp = true;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      mockState.uploadImageNative.mockResolvedValueOnce({
        url: 'https://iili.io/native123.gif',
        provider: 'freeimage.host',
      });

      const gif = makeFile(MINIMAL_GIF_BYTES, 'nat.gif', 'image/gif');
      const res = await uploadImageFile(gif);
      expect(res).toEqual({ url: 'https://iili.io/native123.gif', provider: 'freeimage.host' });
      expect(mockState.uploadImageNative).toHaveBeenCalledWith({
        dataBase64: MINIMAL_GIF_BASE64,
        filename: 'nat.gif',
        mimeType: 'image/gif',
        requestId: expect.any(String),
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('falls back to binary metadata stripping when canvas toBlob returns null', async () => {
      const close = vi.fn();
      const fakeCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn(() => ({
          fillStyle: '',
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([255, 255, 255, 255]) })),
        })),
        toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(null)),
      };
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(async () => ({ width: 100, height: 100, close })),
      );
      vi.stubGlobal('document', {
        createElement: vi.fn(() => fakeCanvas as unknown as HTMLCanvasElement),
      });

      const jpeg = makeFile(makeJpegWithExif('CANVAS_FALLBACK_GPS'), 'cam.jpg', 'image/jpeg');
      const prepared = await prepareImageForUpload(jpeg);
      expect(close).toHaveBeenCalledTimes(1);
      expect(textDecoder.decode(base64ToBytes(prepared.dataBase64))).not.toContain(
        'CANVAS_FALLBACK_GPS',
      );
    });

    it('distinguishes user AbortSignal abort from timeout on web and native uploads and calls PttNative.cancelUpload', async () => {
      const gif = makeFile(MINIMAL_GIF_BYTES, 'wait.gif', 'image/gif');

      // 1. User abort mid-fetch on web
      const userAbort = new AbortController();
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      const webAbortPromise = uploadImageFile(gif, { signal: userAbort.signal });
      // Allow prepareImageForUpload microtasks to reach fetch
      await new Promise((r) => setTimeout(r, 0));
      userAbort.abort();
      await expect(webAbortPromise).rejects.toMatchObject({
        name: 'AbortError',
        message: '已取消圖片上傳',
      });

      // 2. Timeout on web fetch
      vi.useFakeTimers();
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      const webTimeoutPromise = uploadImageFile(gif);
      const webTimeoutAssertion = expect(webTimeoutPromise).rejects.toMatchObject({
        name: 'TimeoutError',
        message: '圖片上傳逾時，請稍後再試',
      });
      await vi.advanceTimersByTimeAsync(45_001);
      await webTimeoutAssertion;
      vi.useRealTimers();

      // 3. Pre-aborted and mid-flight abort on native
      mockState.nativeApp = true;
      const preAborted = new AbortController();
      preAborted.abort();
      await expect(uploadImageFile(gif, { signal: preAborted.signal })).rejects.toMatchObject({
        name: 'AbortError',
        message: '已取消圖片上傳',
      });
      expect(mockState.uploadImageNative).not.toHaveBeenCalled();

      const nativeAbort = new AbortController();
      mockState.uploadImageNative.mockImplementationOnce(() => new Promise(() => {}));
      const nativeAbortPromise = uploadImageFile(gif, { signal: nativeAbort.signal });
      await new Promise((r) => setTimeout(r, 0));
      const abortRequestId = (mockState.uploadImageNative.mock.calls[0]?.[0] as { requestId: string })
        .requestId;
      nativeAbort.abort();
      await expect(nativeAbortPromise).rejects.toMatchObject({
        name: 'AbortError',
        message: '已取消圖片上傳',
      });
      expect(mockState.cancelUploadNative).toHaveBeenCalledWith({ requestId: abortRequestId });

      // 4. Native timeout also invokes PttNative.cancelUpload with matching requestId
      mockState.cancelUploadNative.mockClear();
      vi.useFakeTimers();
      mockState.uploadImageNative.mockImplementationOnce(() => new Promise(() => {}));
      const nativeTimeoutPromise = uploadImageFile(gif);
      const nativeTimeoutAssertion = expect(nativeTimeoutPromise).rejects.toMatchObject({
        name: 'TimeoutError',
        message: '圖片上傳逾時，請稍後再試',
      });
      await vi.advanceTimersByTimeAsync(45_001);
      await nativeTimeoutAssertion;
      const timeoutRequestId = (
        mockState.uploadImageNative.mock.calls[1]?.[0] as { requestId: string }
      ).requestId;
      expect(timeoutRequestId).not.toBe(abortRequestId);
      expect(mockState.cancelUploadNative).toHaveBeenCalledWith({ requestId: timeoutRequestId });
      vi.useRealTimers();

      // 5. Synchronous abort during PttNative.uploadImage invocation never emits unhandled rejection
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      try {
        mockState.cancelUploadNative.mockClear();
        const syncAbort = new AbortController();
        mockState.uploadImageNative.mockImplementationOnce(() => {
          syncAbort.abort();
          return Promise.reject(new Error('late native failure'));
        });
        await expect(uploadImageFile(gif, { signal: syncAbort.signal })).rejects.toMatchObject({
          name: 'AbortError',
          message: '已取消圖片上傳',
        });
        await new Promise((r) => setTimeout(r, 10));
        expect(unhandled).toEqual([]);
        expect(mockState.cancelUploadNative).toHaveBeenCalledTimes(1);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });

    it('forwards AbortSignal in shortenUrlsInText and aborts in-flight web fetches without unhandled rejections', async () => {
      const preAborted = new AbortController();
      preAborted.abort();
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      await expect(
        shortenUrlsInText('see https://example.com/very/long/pre-aborted-path', undefined, {
          signal: preAborted.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchSpy).not.toHaveBeenCalled();

      const seenSignals: AbortSignal[] = [];
      fetchSpy.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            if (init?.signal) seenSignals.push(init.signal);
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );

      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      try {
        const controller = new AbortController();
        const pending = shortenUrlsInText(
          [
            'https://example.com/very/long/abort-item/1',
            'https://example.com/very/long/abort-item/2',
            'https://example.com/very/long/abort-item/3',
            'https://example.com/very/long/abort-item/4',
          ].join('\n'),
          undefined,
          { signal: controller.signal },
        );
        await new Promise((r) => setTimeout(r, 0));
        expect(seenSignals.length).toBeGreaterThanOrEqual(1);
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(seenSignals.every((s) => s.aborted)).toBe(true);
        await new Promise((r) => setTimeout(r, 10));
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });

    it('turns shortenUrl fetch timeout into a friendly Traditional Chinese error', async () => {
      vi.useFakeTimers();
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      const promise = shortenUrl('https://www.example.com/slow/shorten/endpoint/test');
      const assertion = expect(promise).rejects.toMatchObject({
        name: 'TimeoutError',
        message: '縮網址逾時，請稍後再試',
      });
      await vi.advanceTimersByTimeAsync(14_001);
      await assertion;
    });
  });
});
