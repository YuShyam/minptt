import type { ArticleLine, RichSegment } from './types.js';
import { tokenizeFloorRefs } from './nestComments.js';

export const URL_REGEX = /(https?:\/\/[^\s<>"'()[\]{}]+)/gi;
export const DIRECT_IMAGE_REGEX =
  /(?:\.(?:jpe?g|png|gif|webp)(?:\?.*)?$|^https?:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9_-]+(?:\?.*)?$)/i;
export const IMGUR_SINGLE_REGEX =
  /^https?:\/\/(?:www\.|m\.)?imgur\.com\/([A-Za-z0-9]{5,10})(?:\/)?(?:\?.*)?$/i;
export const IMGUR_DIRECT_REGEX =
  /^https?:\/\/i\.imgur\.com\/([A-Za-z0-9]+)\.(?:jpe?g|png|gif|webp)(?:\?.*)?$/i;
export const YOUTUBE_REGEX =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;

export const ALLOWED_ANSI_CLASSES = new Set([
  'f0',
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'b0',
  'b1',
  'b2',
  'b3',
  'b4',
  'b5',
  'b6',
  'b7',
  'hl',
]);

export const SKIP_BODY_TAGS = new Set(['script', 'style']);

const PTT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const PTT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ANSI_BLOCK_ART_REGEX = /[█▉▊▋▌▍▎▏▄▀▆▇▅▃▂▁▓▒░◢◣◤◥]/g;
const ANSI_BOX_STRUCTURE_REGEX = /[╭╮╰╯┌┐└┘├┤┬┴┼│║╔╗╚╝╠╣╦╩╬╞╟╡╢╤╥╧╨╪╫]/g;
const ANSI_ALL_ART_REGEX =
  /[█▉▊▋▌▍▎▏▄▀▆▇▅▃▂▁▓▒░◢◣◤◥╭╮╰╯┌┐└┘├┤┬┴┼│─═║╔╗╚╝╠╣╦╩╬╞╟╡╢╤╥╧╨╪╫]/g;
export const ANSI_BG_COLOR_REGEX = /\bb[1-7]\b/;
const CROSSPOST_META_REGEX = /^※\s*[A-Za-z0-9_]+:轉錄至看板\s/;

export function isSameUserId(a?: string | null, b?: string | null): boolean {
  const na = a?.trim().toLowerCase();
  const nb = b?.trim().toLowerCase();
  return Boolean(na && nb && na === nb);
}

export function filterAnsiClass(rawClass?: string | null): string | undefined {
  if (!rawClass) return undefined;
  const kept = rawClass
    .split(/\s+/)
    .filter((token) => ALLOWED_ANSI_CLASSES.has(token));
  return kept.length > 0 ? kept.join(' ') : undefined;
}

export function mergeAnsiClass(inherited?: string, own?: string): string | undefined {
  if (!own) return inherited;
  if (!inherited) return own;
  let fg: string | undefined;
  let bg: string | undefined;
  let hl = false;
  for (const token of inherited.split(/\s+/)) {
    if (token.startsWith('f')) fg = token;
    else if (token.startsWith('b')) bg = token;
    else if (token === 'hl') hl = true;
  }
  for (const token of own.split(/\s+/)) {
    if (token.startsWith('f')) fg = token;
    else if (token.startsWith('b')) bg = token;
    else if (token === 'hl') hl = true;
  }
  const merged = [fg, bg, hl ? 'hl' : undefined].filter(Boolean);
  return merged.length > 0 ? merged.join(' ') : undefined;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function cleanFallbackTitle(raw: string | undefined | null, board: string): string {
  if (!raw) return '';
  let cleaned = raw.trim();
  // Strip trailing PTT site & board suffixes
  cleaned = cleaned.replace(/\s*-\s*看板\s+[^\s-]+\s*-\s*批踢踢實業坊\s*$/i, '').trim();
  cleaned = cleaned.replace(/\s*-\s*批踢踢實業坊\s*$/i, '').trim();
  // Strip leading PTT site / board prefixes (never stripping article categories like [BOX ] or [問卦])
  cleaned = cleaned.replace(/^批踢踢實業坊\s*[-–—:|]\s*/i, '').trim();
  cleaned = cleaned.replace(/^看板\s+[A-Za-z0-9_.-]+\s*[-–—:|]\s*/i, '').trim();
  if (board) {
    const boardPrefixRe = new RegExp(`^${escapeRegExp(board)}\\s*看板\\s*[-–—:|]\\s*`, 'i');
    cleaned = cleaned.replace(boardPrefixRe, '').trim();
  }
  // Reject PTT's generic placeholders for metaline-stripped articles
  if (
    !cleaned ||
    cleaned === '閱讀文章' ||
    cleaned === '批踢踢實業坊' ||
    cleaned === '看板' ||
    cleaned === '(無標題)' ||
    cleaned === '無標題' ||
    (board && cleaned.toLowerCase() === `看板 ${board.toLowerCase()}`)
  ) {
    return '';
  }
  return cleaned;
}

export function formatPttTimestamp(articleId: string): string {
  const m = /^[MG]\.(\d+)\.A(?:\.[0-9A-Fa-f]{1,3})?$/.exec(articleId);
  if (!m) return '';
  const ts = parseInt(m[1], 10);
  if (!Number.isFinite(ts) || ts < 946684800 || ts > 4102444800) return '';
  // PTT operates in Asia/Taipei (fixed UTC+8, no DST)
  const d = new Date((ts + 8 * 3600) * 1000);
  const dow = PTT_DAYS[d.getUTCDay()];
  const mon = PTT_MONTHS[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${dow} ${mon} ${day} ${hh}:${mm}:${ss} ${d.getUTCFullYear()}`;
}

export function getLinePlainText(line: ArticleLine): string {
  return line.segments
    .map((s) =>
      s.type === 'text'
        ? s.text
        : s.type === 'floorRef'
          ? s.raw
          : s.type === 'link'
            ? s.label
            : s.url,
    )
    .join('');
}

export function getLineRawText(line: ArticleLine): string {
  return line.segments
    .map((s) =>
      s.type === 'text'
        ? s.text
        : s.type === 'floorRef'
          ? s.raw
          : s.type === 'image'
            ? s.originalUrl
            : s.url,
    )
    .join('');
}

export function getDisplayColumns(text: string): number {
  let cols = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    cols += cp <= 0x7f ? 1 : 2;
  }
  return cols;
}

export function detectHasAnsiArt(lines: ArticleLine[]): boolean {
  let blockChars = 0;
  let blockLines = 0;
  let boxStructureChars = 0;
  let boxStructureLines = 0;
  let totalArtChars = 0;
  let artLines = 0;
  let bgColorLines = 0;
  let wideTableLines = 0;

  for (const line of lines) {
    if (line.isMeta || line.isSignature) continue;
    const plain = getLinePlainText(line);
    const trimmed = plain.trim();
    if (!trimmed) continue;

    if (
      line.segments.some(
        (seg) => seg.type === 'text' && seg.colorClass && ANSI_BG_COLOR_REGEX.test(seg.colorClass),
      )
    ) {
      bgColorLines++;
      if (bgColorLines >= 3) return true;
    }

    const blockCount = plain.match(ANSI_BLOCK_ART_REGEX)?.length ?? 0;
    if (blockCount > 0) {
      blockChars += blockCount;
      blockLines++;
      if (blockChars >= 8 || blockLines >= 2) return true;
    }

    const boxCount = plain.match(ANSI_BOX_STRUCTURE_REGEX)?.length ?? 0;
    if (boxCount > 0) {
      boxStructureChars += boxCount;
      boxStructureLines++;
      if (boxStructureChars >= 6 || boxStructureLines >= 3) return true;
    }

    const allArtCount = plain.match(ANSI_ALL_ART_REGEX)?.length ?? 0;
    if (allArtCount >= 2) {
      totalArtChars += allArtCount;
      artLines++;
      if (totalArtChars >= 10 && artLines >= 3) return true;
    }

    // Wide aligned table / boxscore lines (>= 45 display cols with >= 3 aligned columns)
    if (!line.isQuote && !/^https?:\/\//i.test(trimmed)) {
      const cols = getDisplayColumns(plain.trimEnd());
      if (cols >= 45) {
        const columns = trimmed.split(/ {2,}|\t+/).filter(Boolean);
        if (columns.length >= 3) {
          wideTableLines++;
          if (wideTableLines >= 4) return true;
        }
      }
    }
  }

  return false;
}

export function isFooterMetaLine(trimmed: string): boolean {
  return (
    trimmed.startsWith('※ 發信站:') ||
    trimmed.startsWith('※ 文章網址:') ||
    trimmed.startsWith('※ 編輯:') ||
    trimmed.startsWith('※ 轉錄者:') ||
    CROSSPOST_META_REGEX.test(trimmed)
  );
}

export function isLineBlank(line: ArticleLine): boolean {
  if (line.segments.length === 0) return true;
  return line.segments.every(
    (seg) =>
      seg.type === 'text' &&
      seg.text.trim().length === 0 &&
      !(seg.colorClass && ANSI_BG_COLOR_REGEX.test(seg.colorClass)),
  );
}

export function parsePositiveIntAttr(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^[~#]+/, '').replace(/[Ff]$/, '').trim();
  if (!/^[1-9]\d*$/.test(cleaned)) return undefined;
  const n = parseInt(cleaned, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function parseIntAttr(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return undefined;
  const n = parseInt(trimmed, 10);
  return Number.isSafeInteger(n) ? n : undefined;
}

export function parsePushScore(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  if (s === '爆') return 100;
  if (s === 'XX') return -100;
  if (s.startsWith('X')) {
    const n = parseInt(s.slice(1), 10);
    return Number.isFinite(n) ? -n * 10 : -10;
  }
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : 0;
}

export function isOver18Html(html: string): boolean {
  return (
    html.includes('class="over18-notice"') ||
    html.includes('name="yes" value="yes"') ||
    html.includes('/ask/over18')
  );
}

export function extractPageNumberFromHref(
  href: string | null | undefined,
  isSearch: boolean,
): number | null {
  if (!href) return null;
  if (isSearch) {
    const m = /[?&]page=(\d+)/.exec(href);
    return m ? parseInt(m[1], 10) : null;
  }
  const m = /index(\d+)\.html/.exec(href);
  return m ? parseInt(m[1], 10) : null;
}

export function classifyUrl(rawUrl: string): RichSegment {
  const url = rawUrl.replace(/[.,;:!?)]+$/, '');
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { type: 'text', text: rawUrl };
    }
  } catch {
    return { type: 'text', text: rawUrl };
  }

  const ytMatch = YOUTUBE_REGEX.exec(url);
  if (ytMatch) {
    return { type: 'youtube', videoId: ytMatch[1], url };
  }

  if (IMGUR_DIRECT_REGEX.test(url) || DIRECT_IMAGE_REGEX.test(url)) {
    return { type: 'image', url, originalUrl: url };
  }

  const imgurSingle = IMGUR_SINGLE_REGEX.exec(url);
  if (imgurSingle) {
    const id = imgurSingle[1];
    // Exclude imgur reserved paths
    if (!['gallery', 'albums', 'upload', 'signin', 'register'].includes(id.toLowerCase())) {
      return {
        type: 'image',
        url: `https://i.imgur.com/${id}.jpg`,
        originalUrl: url,
      };
    }
  }

  return { type: 'link', url, label: url };
}

export function tokenizeTextWithUrls(text: string, colorClass?: string): RichSegment[] {
  if (!text) return [];
  const segments: RichSegment[] = [];
  let lastIdx = 0;

  URL_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_REGEX.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        type: 'text',
        text: text.slice(lastIdx, match.index),
        ...(colorClass ? { colorClass } : {}),
      });
    }
    const rawUrl = match[1];
    const cleanUrl = rawUrl.replace(/[.,;:!?)]+$/, '');
    const trailing = rawUrl.slice(cleanUrl.length);
    segments.push(classifyUrl(cleanUrl));
    if (trailing) {
      segments.push({
        type: 'text',
        text: trailing,
        ...(colorClass ? { colorClass } : {}),
      });
    }
    lastIdx = match.index + rawUrl.length;
  }

  if (lastIdx < text.length) {
    segments.push({
      type: 'text',
      text: text.slice(lastIdx),
      ...(colorClass ? { colorClass } : {}),
    });
  }
  return segments;
}

export function tokenizeCommentText(text: string, colorClass?: string): RichSegment[] {
  return tokenizeFloorRefs(tokenizeTextWithUrls(text, colorClass));
}
