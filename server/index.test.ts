import { describe, expect, it } from 'vitest';
import { createApp, MAX_SHORTEN_BODY_BYTES, MAX_UPLOAD_BODY_BYTES } from './index.js';

function createChunkedStream(totalBytes: number, chunkSize = 64 * 1024): ReadableStream<Uint8Array> {
  let sent = 0;
  const fill = new Uint8Array(chunkSize);
  fill.fill(0x61); // 'a'
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const remaining = totalBytes - sent;
      const chunk = remaining >= chunkSize ? fill : fill.subarray(0, remaining);
      sent += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
}

describe('server/index Hono routes, CORS & bodyLimit enforcement', () => {
  it('responds on /api/health and enforces non-wildcard CORS policy', async () => {
    const app = createApp({ corsOrigin: 'https://allowed.example.com' });

    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; name: string };
    expect(health.ok).toBe(true);
    expect(health.name).toBe('MinPtt Relay');

    // Configured CORS origin is echoed
    const allowedRes = await app.request('http://localhost:3001/api/health', {
      headers: { Origin: 'https://allowed.example.com' },
    });
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('https://allowed.example.com');

    // Same-host Origin is allowed
    const sameHostRes = await app.request('http://localhost:3001/api/health', {
      headers: { Origin: 'http://localhost:3001', Host: 'localhost:3001' },
    });
    expect(sameHostRes.headers.get('access-control-allow-origin')).toBe('http://localhost:3001');

    // Untrusted cross-origin is rejected (no ACAO header)
    const evilRes = await app.request('http://localhost:3001/api/health', {
      headers: { Origin: 'https://evil.example.org', Host: 'localhost:3001' },
    });
    expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('rejects missing, malformed, and SSRF URLs on /api/link-preview with 400', async () => {
    const app = createApp({ corsOrigin: '' });

    for (const bad of [
      '',
      'not-a-url',
      'javascript:alert(1)',
      'http://127.0.0.1/secret',
      'http://localhost:3001/api/health',
      'http://169.254.169.254/latest/meta-data/',
      'https://user:pass@example.com/page',
    ]) {
      const qs = bad ? `?url=${encodeURIComponent(bad)}` : '';
      const res = await app.request(`/api/link-preview${qs}`);
      expect(res.status, `expected 400 for ${bad}`).toBe(400);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBeTruthy();
    }
  });

  it('returns 400 for invalid /api/tools/shorten-url bodies and 413 for >16KB payloads (including chunked)', async () => {
    const app = createApp({ corsOrigin: '' });

    // Invalid JSON / missing url -> 400
    const badRes = await app.request('/api/tools/shorten-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(badRes.status).toBe(400);

    // Oversized > 16 KB streamed body WITHOUT Content-Length -> 413 JSON
    const reqInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: createChunkedStream(MAX_SHORTEN_BODY_BYTES + 1024, 4096),
      duplex: 'half',
    };
    const oversizeRes = await app.request(
      new Request('http://localhost/api/tools/shorten-url', reqInit),
    );
    expect(oversizeRes.status).toBe(413);
    const oversizeBody = (await oversizeRes.json()) as { error?: string };
    expect(oversizeBody.error).toBeTruthy();
  });

  it('returns 400 for missing /api/tools/upload-image params and 413 for chunked >15MB payloads without Content-Length', async () => {
    const app = createApp({ corsOrigin: '' });

    const missingRes = await app.request('/api/tools/upload-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mimeType: 'image/png' }),
    });
    expect(missingRes.status).toBe(400);

    // Chunked streaming payload exceeding 15 MB with NO Content-Length header -> 413 JSON
    const reqInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: createChunkedStream(MAX_UPLOAD_BODY_BYTES + 64 * 1024, 256 * 1024),
      duplex: 'half',
    };
    const chunkedOversizeRes = await app.request(
      new Request('http://localhost/api/tools/upload-image', reqInit),
    );
    expect(chunkedOversizeRes.status).toBe(413);
    const body = (await chunkedOversizeRes.json()) as { error?: string };
    expect(body.error).toBe('圖片超過 10 MB 上限');
  });
});
