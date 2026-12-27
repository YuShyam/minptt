import { describe, expect, it } from 'vitest';
import { normalizeClientPayload, sanitizeUpstreamCloseCode } from './wsRelay.js';
import { isAllowedPttUrl } from './pttClient.js';

describe('wsRelay binary framing & close-code sanitization', () => {
  it('concatenates fragmented Buffer[] frames without corrupting bytes', () => {
    const chunk1 = Buffer.from([0x1b, 0x5b, 0x32, 0x4a]);
    const chunk2 = Buffer.from('【主功能表】', 'utf8');
    const merged = normalizeClientPayload([chunk1, chunk2]);

    expect(Buffer.isBuffer(merged)).toBe(true);
    expect(merged.equals(Buffer.concat([chunk1, chunk2]))).toBe(true);
    expect(merged.toString('utf8')).toBe('\x1b[2J【主功能表】');
  });

  it('preserves single Buffer and ArrayBuffer payloads', () => {
    const buf = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    expect(normalizeClientPayload(buf)).toBe(buf);

    const ab = new Uint8Array([1, 2, 3, 4]).buffer;
    expect(Array.from(normalizeClientPayload(ab))).toEqual([1, 2, 3, 4]);
  });

  it('maps unsendable upstream close codes (1005, 1006, 1015) to 1000 while keeping valid app codes', () => {
    expect(sanitizeUpstreamCloseCode(1000)).toBe(1000);
    expect(sanitizeUpstreamCloseCode(1005)).toBe(1000);
    expect(sanitizeUpstreamCloseCode(1006)).toBe(1000);
    expect(sanitizeUpstreamCloseCode(1015)).toBe(1000);
    expect(sanitizeUpstreamCloseCode(3000)).toBe(3000);
    expect(sanitizeUpstreamCloseCode(4001)).toBe(4001);
    expect(sanitizeUpstreamCloseCode(5000)).toBe(1000);
  });
});

describe('pttClient redirect host allowlist', () => {
  it('allows only https://www.ptt.cc without credentials or custom ports', () => {
    expect(isAllowedPttUrl('https://www.ptt.cc/bbs/Gossiping/index.html')).toBe(true);
    expect(isAllowedPttUrl('https://www.ptt.cc/ask/over18?from=%2Fbbs%2FGossiping%2Findex.html')).toBe(true);
    expect(isAllowedPttUrl('http://www.ptt.cc/bbs/Gossiping/index.html')).toBe(false);
    expect(isAllowedPttUrl('https://evil.example.com/bbs/Gossiping/index.html')).toBe(false);
    expect(isAllowedPttUrl('https://user:pass@www.ptt.cc/bbs/Gossiping/index.html')).toBe(false);
    expect(isAllowedPttUrl('https://www.ptt.cc:8443/bbs/Gossiping/index.html')).toBe(false);
    expect(isAllowedPttUrl('not-a-url')).toBe(false);
  });
});
