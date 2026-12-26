import { describe, expect, it, vi } from 'vitest';
import { PttStreamDecoder } from './protocol.js';

describe('PttStreamDecoder', () => {
  it('strips HTTP/1.1 200 OK preamble and decodes subsequent Big5 payload', () => {
    const decoder = new PttStreamDecoder();
    const preamble = new TextEncoder().encode('HTTP/1.1 200 OK\r\n\r\nHello PTT');
    expect(decoder.feed(preamble)).toBe('Hello PTT');
  });

  it('filters Telnet IAC sequences and answers DO NAWS with 80x24', () => {
    const onSendRaw = vi.fn();
    const decoder = new PttStreamDecoder({ onSendRaw });
    // "AB" + IAC DO NAWS + "CD" + IAC SB 24 1 IAC SE + "E"
    const payload = new Uint8Array([
      0x41, 0x42,
      255, 253, 31,
      0x43, 0x44,
      255, 250, 24, 1, 255, 240,
      0x45,
    ]);
    expect(decoder.feed(payload)).toBe('ABCDE');
    expect(onSendRaw).toHaveBeenCalledTimes(1);
    const sent = onSendRaw.mock.calls[0][0] as Uint8Array;
    expect(Array.from(sent)).toEqual([255, 251, 31, 255, 250, 31, 0, 80, 0, 24, 255, 240]);
  });

  it('auto-switches from Big5 to UTF-8 when armed and valid UTF-8 CJK arrives', () => {
    const decoder = new PttStreamDecoder();
    // Big5 bytes for "請" = 0xBD 0xD0
    expect(decoder.feed(new Uint8Array([0xbd, 0xd0]))).toBe('請');
    expect(decoder.getEncoding()).toBe('big5');

    decoder.armAutoUtf8Switch();
    // Still Big5 "密" = 0xB1 0x4B -> fails strict UTF-8, stays Big5
    expect(decoder.feed(new Uint8Array([0xb1, 0x4b]))).toBe('密');
    expect(decoder.getEncoding()).toBe('big5');

    // Now PTT switches to UTF-8 "主功能表"
    const utf8Chunk = new TextEncoder().encode('【主功能表】');
    expect(decoder.feed(utf8Chunk)).toBe('【主功能表】');
    expect(decoder.getEncoding()).toBe('utf-8');
  });
});
