export type PttEncoding = 'big5' | 'utf-8';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;
const OPT_NAWS = 31;

type IacState = 'data' | 'iac' | 'iac_opt' | 'sb' | 'sb_iac';

export interface ProtocolOptions {
  onSendRaw?: (bytes: Uint8Array) => void;
}

function trimIncompleteUtf8Tail(bytes: Uint8Array): Uint8Array {
  const len = bytes.length;
  if (len === 0) return bytes;
  let i = len - 1;
  let contCount = 0;
  while (i >= 0 && contCount < 3 && (bytes[i] & 0xc0) === 0x80) {
    i--;
    contCount++;
  }
  if (i < 0) return bytes;
  const lead = bytes[i];
  let expectedLen = 0;
  if (lead >= 0xc2 && lead <= 0xdf) expectedLen = 2;
  else if (lead >= 0xe0 && lead <= 0xef) expectedLen = 3;
  else if (lead >= 0xf0 && lead <= 0xf4) expectedLen = 4;
  else return bytes;
  return len - i < expectedLen ? bytes.subarray(0, i) : bytes;
}

/**
 * Decodes raw binary frames from wss://ws.ptt.cc/bbs:
 * 1. Strips optional initial "HTTP/1.1 200 OK\r\n...\r\n\r\n" preamble
 * 2. Filters Telnet IAC negotiation bytes (replying NAWS 80x24 if requested)
 * 3. Decodes Big5 initially and seamlessly switches to UTF-8 once enabled/detected
 */
export class PttStreamDecoder {
  private preambleDone = false;
  private preambleBuf: number[] = [];
  private iacState: IacState = 'data';
  private iacCmd = 0;

  private encoding: PttEncoding = 'big5';
  private autoSwitchUtf8 = false;
  private big5Decoder = new TextDecoder('big5');
  private utf8Decoder = new TextDecoder('utf-8');
  private utf8Strict = new TextDecoder('utf-8', { fatal: true });
  private onSendRaw?: (bytes: Uint8Array) => void;

  constructor(options: ProtocolOptions = {}) {
    this.onSendRaw = options.onSendRaw;
  }

  getEncoding(): PttEncoding {
    return this.encoding;
  }

  setEncoding(enc: PttEncoding): void {
    this.encoding = enc;
    this.autoSwitchUtf8 = false;
    this.big5Decoder = new TextDecoder('big5');
    this.utf8Decoder = new TextDecoder('utf-8');
  }

  /**
   * Called after sending "<username>," to let decoder automatically lock onto UTF-8
   * as soon as PTT begins transmitting valid multi-byte UTF-8 sequences.
   */
  armAutoUtf8Switch(): void {
    this.autoSwitchUtf8 = true;
  }

  reset(): void {
    this.preambleDone = false;
    this.preambleBuf = [];
    this.iacState = 'data';
    this.iacCmd = 0;
    this.encoding = 'big5';
    this.autoSwitchUtf8 = false;
    this.big5Decoder = new TextDecoder('big5');
    this.utf8Decoder = new TextDecoder('utf-8');
  }

  feed(chunk: Uint8Array): string {
    const cleanBytes = this.stripPreambleAndTelnet(chunk);
    if (cleanBytes.length === 0) return '';

    if (this.autoSwitchUtf8 && this.encoding === 'big5') {
      const probeBytes = trimIncompleteUtf8Tail(cleanBytes);
      const hasHighBytes = probeBytes.some((b) => b >= 0x80);
      if (hasHighBytes) {
        try {
          this.utf8Strict.decode(probeBytes);
          // Valid non-ASCII UTF-8 confirmed -> permanently switch session to UTF-8
          this.encoding = 'utf-8';
          this.autoSwitchUtf8 = false;
          this.utf8Decoder = new TextDecoder('utf-8');
          return this.utf8Decoder.decode(cleanBytes, { stream: true });
        } catch {
          // Still Big5 bytes, fall through to Big5 stream decoder
        }
      }
    }

    if (this.encoding === 'utf-8') {
      return this.utf8Decoder.decode(cleanBytes, { stream: true });
    }
    return this.big5Decoder.decode(cleanBytes, { stream: true });
  }

  private stripPreambleAndTelnet(chunk: Uint8Array): Uint8Array {
    let input = chunk;

    if (!this.preambleDone) {
      const httpPrefix = [0x48, 0x54, 0x54, 0x50, 0x2f]; // "HTTP/"
      for (let i = 0; i < chunk.length; i++) {
        this.preambleBuf.push(chunk[i]);
      }

      // Immediately bail out if any received prefix byte doesn't match "HTTP/"
      let matchesHttpPrefix = true;
      const checkLen = Math.min(this.preambleBuf.length, httpPrefix.length);
      for (let i = 0; i < checkLen; i++) {
        if (this.preambleBuf[i] !== httpPrefix[i]) {
          matchesHttpPrefix = false;
          break;
        }
      }

      if (!matchesHttpPrefix) {
        this.preambleDone = true;
        input = new Uint8Array(this.preambleBuf);
        this.preambleBuf = [];
      } else if (this.preambleBuf.length < httpPrefix.length) {
        return new Uint8Array(0);
      } else {
        // Find \r\n\r\n
        let sepIdx = -1;
        for (let i = 0; i <= this.preambleBuf.length - 4; i++) {
          if (
            this.preambleBuf[i] === 0x0d &&
            this.preambleBuf[i + 1] === 0x0a &&
            this.preambleBuf[i + 2] === 0x0d &&
            this.preambleBuf[i + 3] === 0x0a
          ) {
            sepIdx = i + 4;
            break;
          }
        }
        if (sepIdx === -1) {
          if (this.preambleBuf.length > 512) {
            this.preambleDone = true;
            input = new Uint8Array(this.preambleBuf);
            this.preambleBuf = [];
          } else {
            return new Uint8Array(0);
          }
        } else {
          this.preambleDone = true;
          input = new Uint8Array(this.preambleBuf.slice(sepIdx));
          this.preambleBuf = [];
        }
      }
    }

    const out: number[] = [];
    for (let i = 0; i < input.length; i++) {
      const b = input[i];
      switch (this.iacState) {
        case 'data':
          if (b === IAC) {
            this.iacState = 'iac';
          } else {
            out.push(b);
          }
          break;
        case 'iac':
          if (b === IAC) {
            out.push(IAC);
            this.iacState = 'data';
          } else if (b === DO || b === DONT || b === WILL || b === WONT) {
            this.iacCmd = b;
            this.iacState = 'iac_opt';
          } else if (b === SB) {
            this.iacState = 'sb';
          } else {
            this.iacState = 'data';
          }
          break;
        case 'iac_opt':
          if (this.iacCmd === DO && b === OPT_NAWS && this.onSendRaw) {
            // Reply WILL NAWS + window size 80x24
            this.onSendRaw(
              new Uint8Array([IAC, WILL, OPT_NAWS, IAC, SB, OPT_NAWS, 0, 80, 0, 24, IAC, SE]),
            );
          }
          this.iacState = 'data';
          break;
        case 'sb':
          if (b === IAC) {
            this.iacState = 'sb_iac';
          }
          break;
        case 'sb_iac':
          if (b === SE) {
            this.iacState = 'data';
          } else if (b !== IAC) {
            this.iacState = 'sb';
          }
          break;
      }
    }

    return new Uint8Array(out);
  }
}

export function encodeUtf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
