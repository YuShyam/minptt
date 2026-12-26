import type { MailSummary } from '../../shared/types';

// Standard pttbbs mail list row (rows 3..22):
// e.g. "●  125 + 12/26 cmturtle     □ [通知] 測試標題"
//      "   124    1/05 SYSOP        ◇ 歡迎光臨批踢踢"
//      "   123 m 12/24 alice        R: 回覆標題"
const MAIL_ROW_RE =
  /^\s*[●>]?\s*(\d+)\s+(?:([+MmRrDd*!s])\s+)?(\d{1,2}\/\d{2})\s+(\S+)\s+(.*)$/;

/**
 * Parse visible mail rows from a pttbbs 80x24 screen (rows 3..22).
 */
export function parseMailListLines(lines: string[]): MailSummary[] {
  const mails: MailSummary[] = [];

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    const m = MAIL_ROW_RE.exec(line);
    if (!m) continue;

    const index = parseInt(m[1], 10);
    if (!Number.isFinite(index) || index <= 0) continue;

    const flag = (m[2] || '').trim();
    if (flag === 'D' || flag === 'd') continue; // marked for deletion

    const date = m[3].trim();
    const author = m[4].trim();
    const rawTitle = m[5].trim();
    const isReply = /^(?:R:|Re:)/i.test(rawTitle);
    const title = rawTitle.replace(/^[□◇●]\s*/, '').replace(/^R:\s*/, 'Re: ').trim();

    mails.push({
      index,
      date,
      author,
      title: title || '(無標題)',
      isUnread: flag === '+',
      isReplied: flag === 'r' || flag === 'R',
      isMarked: flag === 'm' || flag === 'M',
      isReply,
    });
  }

  return mails;
}

export interface MailPagerStatus {
  startLine: number | null;
  endLine: number | null;
  percent: number | null;
  isEnd: boolean;
}

/**
 * Parse pttbbs article/mail pager footer line (row 23):
 * e.g. "  瀏覽 第 1/2 頁 ( 52%)  目前顯示: 第 01~23 行  (y)回應..."
 */
export function parseMailPagerFooter(footerLine: string): MailPagerStatus {
  const rangeMatch = /第\s*(\d+)\s*~\s*(\d+)\s*行/.exec(footerLine);
  const pctMatch = /\(\s*(\d+)%\s*\)/.exec(footerLine);
  const startLine = rangeMatch ? parseInt(rangeMatch[1], 10) : null;
  const endLine = rangeMatch ? parseInt(rangeMatch[2], 10) : null;
  const percent = pctMatch ? parseInt(pctMatch[1], 10) : null;
  const isEnd =
    percent === 100 ||
    footerLine.includes('100%') ||
    footerLine.includes('文章已結束');

  return { startLine, endLine, percent, isEnd };
}

/**
 * Merge newly scrolled pager screen lines into accumulated lines using pttbbs's
 * exact displayed line range to eliminate overlaps without dropping lines.
 */
export function mergePagerPageLines(
  accumulated: string[],
  pageLines: string[],
  prevEndLine: number | null,
  nextStartLine: number | null,
): string[] {
  if (accumulated.length === 0) {
    return [...pageLines];
  }
  if (prevEndLine !== null && nextStartLine !== null) {
    const overlap = prevEndLine - nextStartLine + 1;
    if (overlap >= 0 && overlap < pageLines.length) {
      return [...accumulated, ...pageLines.slice(overlap)];
    }
    if (overlap >= pageLines.length) {
      return accumulated;
    }
  }
  // Fallback when line range is absent: find suffix/prefix overlap
  const maxOverlap = Math.min(accumulated.length, pageLines.length);
  for (let k = maxOverlap; k > 0; k--) {
    let matches = true;
    for (let i = 0; i < k; i++) {
      if (accumulated[accumulated.length - k + i] !== pageLines[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return [...accumulated, ...pageLines.slice(k)];
    }
  }
  return [...accumulated, ...pageLines];
}

/**
 * Extract mail metadata (author, title, date) and clean body lines from raw
 * accumulated pttbbs mail lines.
 */
export function parseMailContent(
  rawLines: string[],
  fallback: { author?: string; title?: string; date?: string } = {},
): {
  author: string;
  authorId: string;
  title: string;
  date: string;
  bodyLines: string[];
} {
  let author = fallback.author || '';
  let title = fallback.title || '';
  let date = fallback.date || '';

  let bodyStart = 0;
  const headerScanLimit = Math.min(6, rawLines.length);
  for (let i = 0; i < headerScanLimit; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.startsWith('作者')) {
      const m = /^作者\s*[:：]?\s*(.+?)(?:\s+看板\s*[:：].*)?$/.exec(trimmed);
      if (m) author = m[1].trim();
      bodyStart = i + 1;
    } else if (trimmed.startsWith('標題')) {
      const m = /^標題\s*[:：]?\s*(.+)$/.exec(trimmed);
      if (m) title = m[1].trim();
      bodyStart = i + 1;
    } else if (trimmed.startsWith('時間')) {
      const m = /^時間\s*[:：]?\s*(.+)$/.exec(trimmed);
      if (m) date = m[1].trim();
      bodyStart = i + 1;
    } else if (bodyStart > 0 && /^─{6,}$/.test(trimmed)) {
      bodyStart = i + 1;
    }
  }

  const bodyLines = rawLines.slice(bodyStart).map((l) => l.replace(/\s+$/, ''));
  while (bodyLines.length > 0 && bodyLines[0].trim() === '') bodyLines.shift();
  while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop();

  const authorId = author.split(/\s+/)[0] || fallback.author || '';
  return {
    author: author.replace(/\s*\(\s*\)$/, '').trim() || authorId,
    authorId,
    title: title || fallback.title || '(無標題)',
    date: date || fallback.date || '',
    bodyLines,
  };
}
