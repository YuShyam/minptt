import type {
  ArticleDetail,
  ArticleLine,
  MediaItem,
  PushItem,
  PushTag,
  RichSegment,
} from './types.js';
import { appendPushesToArticleDetail } from './polling.js';
import { getDisplayColumns, tokenizeCommentText } from './pttParserCore.js';

/**
 * Matches standard 80-column PTT BBS push rows, with optional IPv4 address before `MM/DD HH:MM`:
 * - `推 alice       : hello world                                     12/27 22:35`
 * - `噓 bob_99      : nope                              114.34.238.12 12/27 22:36`
 * - `→ cmturtle    :                                                 12/27 22:37`
 */
const BBS_PUSH_LINE_RE =
  /^(推|噓|→)\s+([A-Za-z][A-Za-z0-9_]{1,15})\s*[:：]\s*(.*?)\s+(?:((?:\d{1,3}\.){3}(?:\d{1,3}|\*))\s+)?(\d{1,2}\/\d{2}\s+\d{2}:\d{2})\s*$/;

const BBS_META_LINE_RE =
  /^(?:※\s*(?:編輯|發信站|文章網址|轉錄者)\s*[:：]|※\s*[A-Za-z0-9_]+:轉錄至看板\s)/;

const BBS_STATUS_BAR_RE =
  /(?:瀏覽\s+第\s+\d+(?:~\d+)?\s*\/\s*\d+\s*頁|目前顯示\s*[:：]\s*第\s*\d+\s*~\s*\d+\s*行)/;

const PUSH_DATETIME_RE = /(\d{1,2})\/(\d{1,2})(?:\/\d{4})?\s+(\d{2}):(\d{2})/;

function isSkippableBbsFooterOrStatus(trimmed: string): boolean {
  if (!trimmed) return false;
  if (trimmed === '--') return true;
  if (BBS_META_LINE_RE.test(trimmed)) return true;
  if (BBS_STATUS_BAR_RE.test(trimmed)) return true;
  return false;
}

function buildArticleLine(rawText: string): ArticleLine {
  const segments = tokenizeCommentText(rawText);
  const isQuote =
    rawText.startsWith('※ 引述') || rawText.startsWith(': ') || rawText.startsWith('> ');
  return {
    segments,
    ...(isQuote ? { isQuote: true } : {}),
  };
}

function extractMediaFromSegments(
  segments: RichSegment[],
  seenUrls: Set<string>,
  floor: number,
  author: string | undefined,
  out: MediaItem[],
): void {
  for (const seg of segments) {
    if (seg.type === 'image' && !seenUrls.has(seg.url)) {
      seenUrls.add(seg.url);
      out.push({
        id: `push-${floor}-${out.length}`,
        url: seg.url,
        originalUrl: seg.originalUrl,
        source: 'push',
        floor,
        ...(author ? { author } : {}),
      });
    }
  }
}

/**
 * Parses 80-column PTT BBS article screen lines captured from the bottom of an article
 * into structured `PushItem[]` (including URL/image/YouTube/`>>N` floorRef tokenization,
 * image `MediaItem[]` extraction, and OP inline replies placed between pushes).
 */
export function parseBbsTailLines(screenLines: string[], authorId?: string): PushItem[] {
  const normalizedAuthor = authorId?.trim().toLowerCase() || '';
  const pushes: PushItem[] = [];
  let pendingInline: string[] = [];

  const flushPendingInline = () => {
    if (pushes.length === 0 || pendingInline.length === 0) {
      pendingInline = [];
      return;
    }

    let start = 0;
    let end = pendingInline.length - 1;
    while (start <= end && pendingInline[start].trim() === '') start++;
    while (end >= start && pendingInline[end].trim() === '') end--;

    if (start <= end) {
      const target = pushes[pushes.length - 1];
      const replyLines: ArticleLine[] = [];
      const seenUrls = new Set(target.media.map((m) => m.url));

      for (let i = start; i <= end; i++) {
        const line = buildArticleLine(pendingInline[i]);
        replyLines.push(line);
        extractMediaFromSegments(
          line.segments,
          seenUrls,
          target.floor,
          authorId?.trim() || undefined,
          target.media,
        );
      }

      target.inlineReplies = target.inlineReplies
        ? [...target.inlineReplies, ...replyLines]
        : replyLines;
    }

    pendingInline = [];
  };

  for (const raw of screenLines) {
    const line = raw.replace(/\r$/, '').trimEnd();
    const trimmed = line.trim();

    if (isSkippableBbsFooterOrStatus(trimmed)) {
      continue;
    }

    const pushMatch = BBS_PUSH_LINE_RE.exec(line);
    if (pushMatch) {
      flushPendingInline();

      const tag = pushMatch[1] as PushTag;
      const userId = pushMatch[2];
      const content = pushMatch[3].trimEnd();
      const ip = pushMatch[4]?.trim() || '';
      const rawDt = pushMatch[5].replace(/\s+/g, ' ').trim();
      const ipDatetime = ip ? `${ip} ${rawDt}` : rawDt;
      const floor = pushes.length + 1;
      const segments = tokenizeCommentText(content);
      const media: MediaItem[] = [];
      extractMediaFromSegments(segments, new Set<string>(), floor, userId, media);

      pushes.push({
        floor,
        tag,
        userId,
        content,
        segments,
        ipDatetime,
        isOp: Boolean(normalizedAuthor && userId.toLowerCase() === normalizedAuthor),
        media,
      });
      continue;
    }

    // Ignore article headers, body, and blank padding prior to the first visible push
    if (pushes.length === 0) {
      continue;
    }

    pendingInline.push(line);
  }

  flushPendingInline();
  return pushes;
}

interface ParsedMonthDayTime {
  month: number;
  day: number;
  hour: number;
  minute: number;
  key: string;
}

function parseMonthDayTime(ipDatetime: string): ParsedMonthDayTime | null {
  const m = PUSH_DATETIME_RE.exec(ipDatetime);
  if (!m) return null;
  const month = parseInt(m[1], 10);
  const day = parseInt(m[2], 10);
  const hour = parseInt(m[3], 10);
  const minute = parseInt(m[4], 10);
  if (
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hour) ||
    !Number.isFinite(minute) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  const key = `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { month, day, hour, minute, key };
}

/**
 * Returns true when `candidate` is chronologically `>= reference`, accounting for
 * year rollover between December (`12/xx`) and January (`01/xx`).
 */
function isTimestampGte(candidate: ParsedMonthDayTime, reference: ParsedMonthDayTime): boolean {
  if (reference.month === 12 && candidate.month === 1) return true;
  if (reference.month === 1 && candidate.month === 12) return false;
  const candVal = ((candidate.month * 32 + candidate.day) * 24 + candidate.hour) * 60 + candidate.minute;
  const refVal = ((reference.month * 32 + reference.day) * 24 + reference.hour) * 60 + reference.minute;
  return candVal >= refVal;
}

function normalizePushContent(content: string): string {
  return content.replace(/\s+/g, ' ').trim();
}

function pushContentsMatch(existingContent: string, tailContent: string): boolean {
  const a = normalizePushContent(existingContent);
  const b = normalizePushContent(tailContent);
  if (a === b) return true;
  if (!a || !b) return false;

  // Allow prefix match when 80-column BBS rendering wraps or truncates a long URL or long line
  if (a.length > b.length && a.startsWith(b)) {
    return b.includes('http://') || b.includes('https://') || getDisplayColumns(b) >= 24;
  }
  if (b.length > a.length && b.startsWith(a)) {
    return a.includes('http://') || a.includes('https://') || getDisplayColumns(a) >= 24;
  }
  return false;
}

function pushesMatch(existingPush: PushItem, tailPush: PushItem): boolean {
  if (existingPush.tag !== tailPush.tag) return false;
  if (existingPush.userId.trim().toLowerCase() !== tailPush.userId.trim().toLowerCase()) {
    return false;
  }

  const tsA = parseMonthDayTime(existingPush.ipDatetime);
  const tsB = parseMonthDayTime(tailPush.ipDatetime);
  if (tsA && tsB) {
    if (tsA.key !== tsB.key) return false;
  } else if (existingPush.ipDatetime.trim() !== tailPush.ipDatetime.trim()) {
    return false;
  }

  return pushContentsMatch(existingPush.content, tailPush.content);
}

export interface MergeBbsTailPushesResult {
  detail: ArticleDetail;
  addedCount: number;
  updatedInlineReplies: number;
}

/**
 * Merges BBS tail pushes onto an existing `ArticleDetail` with zero duplication:
 * - Finds the exact suffix-prefix overlap between `existing.pushes` and `tailPushes`
 * - Attaches newly added OP `inlineReplies` on overlapping tail pushes
 * - Appends only genuinely new trailing pushes via `appendPushesToArticleDetail`
 * - Handles empty `existing.pushes` and zero-overlap windows safely via timestamp guards
 */
export function mergeBbsTailPushes(
  existing: ArticleDetail,
  tailPushes: PushItem[],
): MergeBbsTailPushesResult {
  if (tailPushes.length === 0) {
    return { detail: existing, addedCount: 0, updatedInlineReplies: 0 };
  }

  if (existing.pushes.length === 0) {
    const newMedia = tailPushes.flatMap((p) => p.media);
    const appended = appendPushesToArticleDetail(existing, tailPushes, newMedia);
    return {
      detail: appended,
      addedCount: tailPushes.length,
      updatedInlineReplies: 0,
    };
  }

  const m = existing.pushes.length;
  const n = tailPushes.length;
  const overlapPairs: Array<{ existingIdx: number; tailIdx: number }> = [];
  let newPushes: PushItem[] = [];
  let matched = false;

  // 1. Exact suffix of `existing.pushes` matching prefix of `tailPushes` (largest k first)
  const maxK = Math.min(m, n);
  for (let k = maxK; k >= 1; k--) {
    let allMatch = true;
    for (let i = 0; i < k; i++) {
      if (!pushesMatch(existing.pushes[m - k + i], tailPushes[i])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      for (let i = 0; i < k; i++) {
        overlapPairs.push({ existingIdx: m - k + i, tailIdx: i });
      }
      newPushes = tailPushes.slice(k);
      matched = true;
      break;
    }
  }

  // 2. If not a suffix-prefix overlap, check if `tailPushes` is already wholly contained near the tail
  if (!matched && n <= m) {
    const searchFloor = Math.max(0, m - n - 30);
    for (let start = m - n; start >= searchFloor; start--) {
      let allMatch = true;
      for (let i = 0; i < n; i++) {
        if (!pushesMatch(existing.pushes[start + i], tailPushes[i])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        for (let i = 0; i < n; i++) {
          overlapPairs.push({ existingIdx: start + i, tailIdx: i });
        }
        newPushes = [];
        matched = true;
        break;
      }
    }
  }

  // 3. Zero-overlap guard: only append pushes with `(MM/DD HH:MM) >= lastExistingTs`
  if (!matched) {
    const lastExistingTs = parseMonthDayTime(existing.pushes[m - 1].ipDatetime);
    if (lastExistingTs) {
      newPushes = tailPushes.filter((p) => {
        const ts = parseMonthDayTime(p.ipDatetime);
        return ts !== null && isTimestampGte(ts, lastExistingTs);
      });
    } else {
      newPushes = [];
    }
  }

  // Update inlineReplies on overlapping existing pushes if BBS captured newly edited OP replies
  let updatedInlineReplies = 0;
  let workingDetail = existing;

  if (overlapPairs.length > 0) {
    let nextPushes: PushItem[] | null = null;
    let nextMedia: MediaItem[] | null = null;
    const seenMediaUrls = new Set(existing.media.map((item) => item.url));

    for (const { existingIdx, tailIdx } of overlapPairs) {
      const existingPush = existing.pushes[existingIdx];
      const tailPush = tailPushes[tailIdx];
      const incomingReplies = tailPush.inlineReplies;
      if (!incomingReplies || incomingReplies.length === 0) continue;

      const existingReplyCount = existingPush.inlineReplies?.length ?? 0;
      if (existingReplyCount === 0 || incomingReplies.length > existingReplyCount) {
        if (!nextPushes) nextPushes = [...existing.pushes];
        const pushMedia = [...existingPush.media];
        const seenPushMedia = new Set(pushMedia.map((item) => item.url));

        for (const replyLine of incomingReplies) {
          for (const seg of replyLine.segments) {
            if (seg.type !== 'image') continue;
            if (!seenMediaUrls.has(seg.url)) {
              if (!nextMedia) nextMedia = [...existing.media];
              const mediaItem: MediaItem = {
                id: `push-${nextMedia.length}`,
                url: seg.url,
                originalUrl: seg.originalUrl,
                source: 'push',
                floor: existingPush.floor,
                ...(existing.authorId ? { author: existing.authorId } : {}),
              };
              seenMediaUrls.add(seg.url);
              nextMedia.push(mediaItem);
              if (!seenPushMedia.has(seg.url)) {
                seenPushMedia.add(seg.url);
                pushMedia.push(mediaItem);
              }
            } else if (!seenPushMedia.has(seg.url)) {
              const found = (nextMedia ?? existing.media).find((item) => item.url === seg.url);
              if (found) {
                seenPushMedia.add(seg.url);
                pushMedia.push(found);
              }
            }
          }
        }

        nextPushes[existingIdx] = {
          ...existingPush,
          inlineReplies: incomingReplies,
          media: pushMedia,
        };
        updatedInlineReplies++;
      }
    }

    if (nextPushes) {
      workingDetail = {
        ...workingDetail,
        pushes: nextPushes,
        ...(nextMedia ? { media: nextMedia } : {}),
      };
    }
  }

  if (newPushes.length > 0) {
    const newMedia = newPushes.flatMap((p) => p.media);
    workingDetail = appendPushesToArticleDetail(workingDetail, newPushes, newMedia);
  }

  return {
    detail: workingDetail,
    addedCount: newPushes.length,
    updatedInlineReplies,
  };
}
