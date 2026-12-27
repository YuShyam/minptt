import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDemoModeOverrideForTests } from '../lib/demoMode';

const mockState = vi.hoisted(() => ({
  nativeApp: false,
  shortenUrlNative: vi.fn(),
  uploadImageNative: vi.fn(),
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
    },
  };
});

import {
  clearMediaToolsCache,
  prepareImageForUpload,
  shortenUrl,
  shortenUrlsInText,
  uploadImageFile,
} from './mediaTools';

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
    vi.restoreAllMocks();
  });

  afterEach(() => {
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
    it('keeps GIF files intact if <= 8 MB and rejects GIFs > 8 MB', async () => {
      const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
      const prepared = await prepareImageForUpload(makeFile(gifBytes, 'funny cat.gif', 'image/gif'));
      expect(prepared.mimeType).toBe('image/gif');
      expect(prepared.filename).toBe('funny_cat.gif');
      expect(prepared.originalBytes).toBe(6);
      expect(prepared.finalBytes).toBe(6);
      expect(prepared.dataBase64).toBe('R0lGODlh');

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

    it('falls back cleanly to raw bytes when canvas decode is unavailable', async () => {
      const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const file = makeFile(jpegBytes, 'IMG_1024.JPG', '');
      const prepared = await prepareImageForUpload(file);
      expect(prepared.mimeType).toBe('image/jpeg');
      expect(prepared.filename).toBe('IMG_1024.jpg');
      expect(prepared.finalBytes).toBe(jpegBytes.byteLength);
      expect(prepared.dataBase64.length).toBeGreaterThan(0);
    });

    it('resizes oversized photos to max 1920px and re-encodes as JPEG via canvas when available', async () => {
      const drawImage = vi.fn();
      const close = vi.fn();
      const fakeOutBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
      const fakeCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn(() => ({
          drawImage,
          getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([255, 255, 255, 255]) })),
        })),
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
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(prepared.mimeType).toBe('image/jpeg');
      expect(prepared.filename).toBe('IMG_9999.jpg');
      expect(prepared.originalBytes).toBe(1024);
      expect(prepared.finalBytes).toBe(fakeOutBytes.byteLength);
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

      const gif = makeFile(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'ok.gif', 'image/gif');
      const res = await uploadImageFile(gif);
      expect(res).toEqual({ url: 'https://iili.io/web123.gif', provider: 'freeimage.host' });
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/tools/upload-image',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('dispatches to PttNative.uploadImage on native platforms', async () => {
      mockState.nativeApp = true;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      mockState.uploadImageNative.mockResolvedValueOnce({
        url: 'https://iili.io/native123.gif',
        provider: 'freeimage.host',
      });

      const gif = makeFile(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'nat.gif', 'image/gif');
      const res = await uploadImageFile(gif);
      expect(res).toEqual({ url: 'https://iili.io/native123.gif', provider: 'freeimage.host' });
      expect(mockState.uploadImageNative).toHaveBeenCalledWith({
        dataBase64: 'R0lGODlh',
        filename: 'nat.gif',
        mimeType: 'image/gif',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
