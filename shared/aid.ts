const AID_TABLE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

const ARTICLE_ID_REGEX = /^([MG])\.(\d+)\.A(?:\.([0-9A-Fa-f]{1,3}))?$/;
const AID_REGEX = /^#?([0-9A-Za-z\-_]{8})$/;

/**
 * Convert PTT web article ID (e.g. "M.1419434423.A.DF0") into PTT #AID (e.g. "#1Kd-77xF").
 * Matches pttbbs `mbbsd/aids.c` 48-bit layout:
 *   bits 47..44: type (0 for M., 1 for G.)
 *   bits 43..12: 32-bit unix timestamp
 *   bits 11..0 : 12-bit hex random
 */
export function articleIdToAid(articleId: string): string | null {
  const cleaned = articleId.replace(/\.html$/i, '').trim();
  const match = ARTICLE_ID_REGEX.exec(cleaned);
  if (!match) return null;

  const typeBit = match[1] === 'M' ? 0n : 1n;
  const timestamp = BigInt(parseInt(match[2], 10));
  const randomHex = match[3] ? BigInt(parseInt(match[3], 16)) : 0n;

  const aidu = (typeBit << 44n) | ((timestamp & 0xffffffffn) << 12n) | (randomHex & 0xfffn);

  let out = '';
  for (let shift = 42; shift >= 0; shift -= 6) {
    const idx = Number((aidu >> BigInt(shift)) & 63n);
    out += AID_TABLE[idx];
  }
  return `#${out}`;
}

/**
 * Convert PTT #AID (e.g. "#1Kd-77xF" or "1Kd-77xF") back into PTT article ID ("M.1419434423.A.DF0").
 */
export function aidToArticleId(aid: string): string | null {
  const match = AID_REGEX.exec(aid.trim());
  if (!match) return null;

  const code = match[1];
  let aidu = 0n;
  for (let i = 0; i < 8; i++) {
    const idx = AID_TABLE.indexOf(code[i]);
    if (idx < 0) return null;
    aidu = (aidu << 6n) | BigInt(idx);
  }

  const typeBit = Number((aidu >> 44n) & 0xfn);
  const prefix = typeBit === 0 ? 'M' : typeBit === 1 ? 'G' : null;
  if (!prefix) return null;

  const timestamp = Number((aidu >> 12n) & 0xffffffffn);
  const randomHex = Number(aidu & 0xfffn)
    .toString(16)
    .toUpperCase()
    .padStart(3, '0');

  return `${prefix}.${timestamp}.A.${randomHex}`;
}

/**
 * Approximate Big5 byte length for PTT single-line push budgeting.
 * ASCII characters occupy 1 column/byte; full-width CJK & symbols occupy 2 columns/bytes.
 */
export function getBig5ByteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp <= 0x7f ? 1 : 2;
  }
  return bytes;
}

/**
 * Split a long comment cleanly into PTT-safe push lines within maxBytes per line.
 */
export function splitPushText(text: string, maxBytes = 46): string[] {
  const cleaned = text.replace(/\r?\n/g, ' ').trim();
  if (!cleaned) return [];

  const lines: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of cleaned) {
    const w = (ch.codePointAt(0) ?? 0) <= 0x7f ? 1 : 2;
    if (currentBytes + w > maxBytes && current.length > 0) {
      lines.push(current);
      current = ch;
      currentBytes = w;
    } else {
      current += ch;
      currentBytes += w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Extract category, reply status, and clean thread title from a PTT article title.
 */
export function extractTitleParts(rawTitle: string): {
  category: string | null;
  cleanTitle: string;
  isReply: boolean;
} {
  const trimmed = rawTitle.trim();
  const isReply = /^(?:Re|R):/i.test(trimmed);
  const withoutPrefix = trimmed.replace(/^(?:(?:Re|Fw|R):\s*)+/i, '').trim();
  const catMatch = /^\[([^\]]{1,12})\]\s*(.*)$/.exec(withoutPrefix);

  return {
    category: catMatch ? catMatch[1].trim() : null,
    cleanTitle: withoutPrefix,
    isReply,
  };
}

export function isValidBoardName(board: string): boolean {
  return /^[A-Za-z0-9_.-]{1,32}$/.test(board);
}

export function isValidArticleId(articleId: string): boolean {
  return ARTICLE_ID_REGEX.test(articleId.replace(/\.html$/i, '').trim());
}
