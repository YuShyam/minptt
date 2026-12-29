import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_IMAGE_UPLOAD_BYTES } from '../shared/mediaTools.js';
import {
  clearServerMediaToolsCache,
  MediaToolsError,
  shortenUrlServer,
  uploadImageServer,
} from './mediaTools.js';

describe('server/mediaTools', () => {
  beforeEach(() => {
    clearServerMediaToolsCache();
  });

  describe('shortenUrlServer', () => {
    it('rejects invalid, credentialed, or private/localhost URLs with 400', async () => {
      const fetchFn = vi.fn();
      for (const bad of [
        '',
        'javascript:alert(1)',
        'http://127.0.0.1/secret',
        'http://localhost:3000/test',
        'http://192.168.1.5/admin',
        'http://169.254.169.254/latest/meta-data/',
        'https://user:pass@example.com/private',
      ]) {
        await expect(shortenUrlServer(bad, { fetchFn })).rejects.toMatchObject({
          status: 400,
        });
      }
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('uses is.gd as primary provider and caches results', async () => {
      const fetchFn = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        expect(url).toContain('https://is.gd/create.php?format=json&url=');
        return new Response(JSON.stringify({ shorturl: 'https://is.gd/abc123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      const first = await shortenUrlServer(
        'https://www.example.com/articles/2026/super-long-link',
        { fetchFn: fetchFn as unknown as typeof fetch },
      );
      expect(first).toEqual({
        shortUrl: 'https://is.gd/abc123',
        provider: 'is.gd',
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);

      // Second call hits bounded LRU cache
      const second = await shortenUrlServer(
        'https://www.example.com/articles/2026/super-long-link',
        { fetchFn: fetchFn as unknown as typeof fetch },
      );
      expect(second).toEqual(first);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('falls back to tinyurl.com when is.gd fails or returns invalid data', async () => {
      const fetchFn = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.startsWith('https://is.gd/')) {
          return new Response(JSON.stringify({ errorcode: 4, errormessage: 'rate limit' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.startsWith('https://tinyurl.com/')) {
          return new Response('https://tinyurl.com/yx123456\n', {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          });
        }
        throw new Error(`unexpected url ${url}`);
      });

      const res = await shortenUrlServer('https://example.org/some/very/long/page', {
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      expect(res).toEqual({
        shortUrl: 'https://tinyurl.com/yx123456',
        provider: 'tinyurl.com',
      });
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('throws 502 when both providers fail or return non-https URLs', async () => {
      const fetchFn = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.startsWith('https://is.gd/')) {
          return new Response(JSON.stringify({ shorturl: 'http://insecure.example/x' }), {
            status: 200,
          });
        }
        return new Response('Error', { status: 500 });
      });

      await expect(
        shortenUrlServer('https://example.org/another/very/long/page', {
          fetchFn: fetchFn as unknown as typeof fetch,
        }),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('evicts oldest cache entries past 500 items', async () => {
      let counter = 0;
      const fetchFn = vi.fn(async () => {
        counter += 1;
        return new Response(JSON.stringify({ shorturl: `https://is.gd/k${counter}` }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      for (let i = 0; i < 505; i++) {
        await shortenUrlServer(`https://example.com/item/${i}/long-slug-value`, {
          fetchFn: fetchFn as unknown as typeof fetch,
        });
      }
      expect(fetchFn).toHaveBeenCalledTimes(505);

      // Item 0 should have been evicted, so re-requesting it triggers another fetch
      await shortenUrlServer('https://example.com/item/0/long-slug-value', {
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      expect(fetchFn).toHaveBeenCalledTimes(506);

      // Item 504 should still be cached
      await shortenUrlServer('https://example.com/item/504/long-slug-value', {
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      expect(fetchFn).toHaveBeenCalledTimes(506);
    });
  });

  describe('uploadImageServer', () => {
    const sampleBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    );

    it('rejects unsupported MIME types and invalid/empty base64 with 400', async () => {
      const fetchFn = vi.fn();

      await expect(
        uploadImageServer(
          { dataBase64: sampleBase64, mimeType: 'image/svg+xml', filename: 'x.svg' },
          { fetchFn },
        ),
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        uploadImageServer({ dataBase64: '', mimeType: 'image/png' }, { fetchFn }),
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        uploadImageServer({ dataBase64: 'not!valid@base64', mimeType: 'image/png' }, { fetchFn }),
      ).rejects.toMatchObject({ status: 400 });

      // Non-GIF bytes (e.g. PNG header or JPEG) claiming image/gif must fail closed with 400
      await expect(
        uploadImageServer({ dataBase64: sampleBase64, mimeType: 'image/gif', filename: 'fake.gif' }, { fetchFn }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        uploadImageServer(
          { dataBase64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64'), mimeType: 'image/gif' },
          { fetchFn },
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(fetchFn).not.toHaveBeenCalled();

      // Valid GIF87a / GIF89a magic bytes proceed
      const okFetch = vi.fn(async () =>
        new Response(JSON.stringify({ status_code: 200, image: { url: 'https://iili.io/ok.gif' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      const gif89a = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1').toString('base64');
      const gif87a = Buffer.from('GIF87a\x01\x00\x01\x00\x00\x00\x00;', 'latin1').toString('base64');
      await expect(
        uploadImageServer({ dataBase64: gif89a, mimeType: 'image/gif' }, { fetchFn: okFetch as unknown as typeof fetch }),
      ).resolves.toEqual({ url: 'https://iili.io/ok.gif', provider: 'freeimage.host' });
      await expect(
        uploadImageServer({ dataBase64: gif87a, mimeType: 'image/gif' }, { fetchFn: okFetch as unknown as typeof fetch }),
      ).resolves.toEqual({ url: 'https://iili.io/ok.gif', provider: 'freeimage.host' });
    });

    it('rejects decoded images exceeding 10 MB with 413', async () => {
      const fetchFn = vi.fn();
      const oversized = Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 3, 0xaa).toString('base64');

      await expect(
        uploadImageServer({ dataBase64: oversized, mimeType: 'image/jpeg' }, { fetchFn }),
      ).rejects.toSatisfy((err: unknown) => err instanceof MediaToolsError && err.status === 413);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('uploads to freeimage.host as primary provider with expected multipart fields', async () => {
      let seenForm: FormData | null = null;
      const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe('https://freeimage.host/api/1/upload');
        expect(init?.method).toBe('POST');
        seenForm = init?.body as FormData;
        return new Response(
          JSON.stringify({
            status_code: 200,
            image: { url: 'https://iili.io/3xYzAbC.png' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      });

      const res = await uploadImageServer(
        { dataBase64: sampleBase64, filename: '../my pic.png', mimeType: 'image/png' },
        { fetchFn: fetchFn as unknown as typeof fetch },
      );

      expect(res).toEqual({
        url: 'https://iili.io/3xYzAbC.png',
        provider: 'freeimage.host',
      });
      expect(seenForm).not.toBeNull();
      expect(seenForm!.get('key')).toBe('6d207e02198a847aa98d0a2a901485a5');
      expect(seenForm!.get('action')).toBe('upload');
      expect(seenForm!.get('format')).toBe('json');
      const sourceFile = seenForm!.get('source') as File;
      expect(sourceFile.name).toBe('my_pic.png');
    });

    it('falls back to catbox.moe when freeimage.host fails', async () => {
      let catboxForm: FormData | null = null;
      const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://freeimage.host/api/1/upload') {
          return new Response('upstream unavailable', { status: 503 });
        }
        if (url === 'https://catbox.moe/user/api.php') {
          catboxForm = init?.body as FormData;
          return new Response('https://files.catbox.moe/abc123.jpg\n', {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          });
        }
        throw new Error(`unexpected url ${url}`);
      });

      const res = await uploadImageServer(
        { dataBase64: sampleBase64, filename: 'photo.jpg', mimeType: 'image/jpeg' },
        { fetchFn: fetchFn as unknown as typeof fetch },
      );
      expect(res).toEqual({
        url: 'https://files.catbox.moe/abc123.jpg',
        provider: 'catbox.moe',
      });
      expect(catboxForm!.get('reqtype')).toBe('fileupload');
      expect((catboxForm!.get('fileToUpload') as File).name).toBe('photo.jpg');
    });

    it('throws 502 when both image hosts fail', async () => {
      const fetchFn = vi.fn(async () => new Response('down', { status: 502 }));
      await expect(
        uploadImageServer(
          { dataBase64: sampleBase64, mimeType: 'image/jpeg' },
          { fetchFn: fetchFn as unknown as typeof fetch },
        ),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('rejects non-image magic bytes, enforces redirect: error, cancels error bodies, and checks provider host', async () => {
      const fetchFn = vi.fn();
      const htmlBase64 = Buffer.from('<html><body>not an image</body></html>').toString('base64');
      await expect(
        uploadImageServer(
          { dataBase64: htmlBase64, mimeType: 'image/png', filename: 'x.png' },
          { fetchFn },
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(fetchFn).not.toHaveBeenCalled();

      let primaryCancelled = false;
      const seenRedirects: Array<RequestRedirect | undefined> = [];
      const guardedFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        seenRedirects.push(init?.redirect);
        const url = String(input);
        if (url === 'https://freeimage.host/api/1/upload') {
          const stream = new ReadableStream({
            start() {},
            cancel() {
              primaryCancelled = true;
            },
          });
          return new Response(stream, { status: 503 });
        }
        // Unexpected host from fallback must be rejected -> 502
        return new Response('https://evil.example.com/pwn.png\n', { status: 200 });
      });

      await expect(
        uploadImageServer(
          { dataBase64: sampleBase64, mimeType: 'image/png' },
          { fetchFn: guardedFetch as unknown as typeof fetch },
        ),
      ).rejects.toMatchObject({ status: 502 });
      expect(seenRedirects).toEqual(['error', 'error']);
      expect(primaryCancelled).toBe(true);
    });
  });
});
