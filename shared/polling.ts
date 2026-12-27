import type { ArticleDetail, MediaItem, PushItem } from './types.js';

export interface ArticlePollingMeta {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  tagStart: number;
}

export interface LongPollPayload {
  size?: number;
  sig?: string;
  cacheKey?: string;
  brdname?: string;
  filename?: string;
}

export interface PollDeltaPayload {
  success?: boolean;
  contentHtml?: string;
  pollUrl?: string;
}

export interface LongPollCursor {
  lastModified?: string | null;
  etag?: string | null;
}

export function isSafePttRelativePath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//');
}

export function appendCacheBuster(path: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_t=${Date.now()}`;
}

export function extractPollCacheKey(pollUrl: string): string | null {
  const m = /(?:[?&])cacheKey=([^&]+)/i.exec(pollUrl);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export function replacePollCacheKey(pollUrl: string, cacheKey: string): string {
  if (!cacheKey) return pollUrl;
  const encoded = encodeURIComponent(cacheKey);
  if (/(?:[?&])cacheKey=[^&]*/i.test(pollUrl)) {
    return pollUrl.replace(/([?&])cacheKey=[^&]*/i, `$1cacheKey=${encoded}`);
  }
  const sep = pollUrl.includes('?') ? '&' : '?';
  return `${pollUrl}${sep}cacheKey=${encoded}`;
}

export function buildPollingDeltaPath(pollUrl: string, size: number, sig: string): string {
  const sep = pollUrl.includes('?') ? '&' : '?';
  return `${pollUrl}${sep}size=${encodeURIComponent(String(size))}&size-sig=${encodeURIComponent(sig)}`;
}

/**
 * Builds candidate `/poll/...` URLs for fetching trailing push HTML.
 * When earlier posts on the board are deleted, PTT's live `cacheKey` returned by `/v1/longpoll`
 * can shift by 1 compared to the cached static HTML's `data-pollurl`; trying the updated
 * `cacheKey` first avoids a 404 while keeping the original `pollUrl` as fallback.
 */
export function buildPollingDeltaCandidates(
  pollUrl: string,
  size: number,
  sig: string,
  longPollCacheKey?: string,
): string[] {
  const original = buildPollingDeltaPath(pollUrl, size, sig);
  const trimmedKey = longPollCacheKey?.trim();
  if (!trimmedKey) return [original];
  const existingKey = extractPollCacheKey(pollUrl);
  if (!existingKey || existingKey === trimmedKey) {
    return [original];
  }
  const updatedPollUrl = replacePollCacheKey(pollUrl, trimmedKey);
  const updated = buildPollingDeltaPath(updatedPollUrl, size, sig);
  return updated === original ? [original] : [updated, original];
}

/**
 * Mirrors PTT `bbs.js` `refollow(data)` when an article was edited mid-stream.
 */
export function buildRefollowPollUrl(
  pollUrl: string,
  size: number,
  sig: string,
  cacheKey: string,
): string | null {
  if (!cacheKey || !sig || !Number.isFinite(size)) return null;
  const qIdx = pollUrl.indexOf('?');
  const basePath = qIdx >= 0 ? pollUrl.slice(0, qIdx) : pollUrl;
  if (!isSafePttRelativePath(basePath)) return null;
  return (
    `${basePath}?cacheKey=${encodeURIComponent(cacheKey)}` +
    `&offset=${encodeURIComponent(String(size))}` +
    `&offset-sig=${encodeURIComponent(sig)}`
  );
}

/**
 * Builds HTTP headers for PTT's `/v1/longpoll` (nginx-push-stream / nchan) endpoint.
 * Note: Cloudflare often strips `ETag`, and nchan returns HTTP 400 ("Message ID invalid")
 * if `If-Modified-Since` is sent without `If-None-Match`. Always pair them with `'0'` fallback.
 */
export function buildLongPollHeaders(cursor?: LongPollCursor): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, */*',
  };
  const lastModified = cursor?.lastModified?.trim();
  if (lastModified) {
    headers['If-Modified-Since'] = lastModified;
    headers['If-None-Match'] = cursor?.etag?.trim() || '0';
  }
  return headers;
}

export function extractArticlePollingMeta(html: string): ArticlePollingMeta | null {
  const tagMatch = /<div\b[^>]*\bid=["']article-polling["'][^>]*>/i.exec(html);
  if (!tagMatch || tagMatch.index === undefined) return null;
  const tag = tagMatch[0];
  const pollMatch = /\bdata-pollurl=["']([^"']+)["']/i.exec(tag);
  const longPollMatch = /\bdata-longpollurl=["']([^"']+)["']/i.exec(tag);
  const offsetMatch = /\bdata-offset=["'](\d+)["']/i.exec(tag);
  if (!pollMatch || !longPollMatch || !offsetMatch) return null;
  const pollUrl = pollMatch[1].replace(/&amp;/g, '&');
  const longPollUrl = longPollMatch[1].replace(/&amp;/g, '&');
  const offset = parseInt(offsetMatch[1], 10);
  if (
    !isSafePttRelativePath(pollUrl) ||
    !isSafePttRelativePath(longPollUrl) ||
    !Number.isFinite(offset)
  ) {
    return null;
  }
  return { pollUrl, longPollUrl, offset, tagStart: tagMatch.index };
}

export function splicePollingContentHtml(
  html: string,
  tagStart: number,
  contentHtml: string,
): string {
  if (!contentHtml.trim()) return html;

  const mainOpenMatch = /<div\b[^>]*\bid=["']main-content["'][^>]*>/i.exec(html);
  if (mainOpenMatch && mainOpenMatch.index !== undefined && mainOpenMatch.index < tagStart) {
    const startSearch = mainOpenMatch.index + mainOpenMatch[0].length;
    const divTagRe = /<\/?div\b[^>]*>/gi;
    divTagRe.lastIndex = startSearch;
    let depth = 1;
    let match: RegExpExecArray | null;
    while ((match = divTagRe.exec(html)) !== null) {
      if (match.index >= tagStart) {
        return `${html.slice(0, tagStart)}${contentHtml}${html.slice(tagStart)}`;
      }
      const tag = match[0];
      if (tag.startsWith('</')) {
        depth--;
        if (depth === 0) {
          return `${html.slice(0, match.index)}${contentHtml}${html.slice(match.index)}`;
        }
      } else if (!tag.endsWith('/>')) {
        depth++;
      }
    }
    return `${html.slice(0, tagStart)}${contentHtml}${html.slice(tagStart)}`;
  }

  const closeMainIdx = html.lastIndexOf('</div>', tagStart);
  if (closeMainIdx < 0) return html;
  return `${html.slice(0, closeMainIdx)}${contentHtml}${html.slice(closeMainIdx)}`;
}

/**
 * Checks whether a parsed article snapshot appears older than the board list's push count (`nrec`).
 */
export function isArticleLikelyStale(
  detail: Pick<ArticleDetail, 'pushes' | 'stats'>,
  expectedPushScore?: number,
): boolean {
  if (expectedPushScore === undefined || !Number.isFinite(expectedPushScore) || expectedPushScore === 0) {
    return false;
  }
  if (expectedPushScore > 0) {
    return detail.stats.score < expectedPushScore || detail.pushes.length < expectedPushScore;
  }
  return detail.stats.score > expectedPushScore;
}

/**
 * Returns true when a `/poll/...` response or `/v1/longpoll` size update indicates
 * the article was rewritten in place (e.g., Nest comment edit, delete, or 3-minute merge)
 * and callers should perform a clean full article re-fetch instead of byte-offset appending.
 */
export function shouldReloadArticleOnPollDelta(
  payload?: PollDeltaPayload | null,
  previousOffset?: number,
  nextSize?: number,
): boolean {
  if (payload && payload.success === false) return true;
  if (
    previousOffset !== undefined &&
    nextSize !== undefined &&
    Number.isFinite(previousOffset) &&
    Number.isFinite(nextSize) &&
    nextSize < previousOffset
  ) {
    return true;
  }
  return false;
}

/**
 * Immutably appends newly polled pushes & media onto an existing `ArticleDetail`,
 * re-numbering floors cleanly, deduplicating media by URL, updating push stats,
 * and preserving all Nest comment & article rating metadata.
 */
export function appendPushesToArticleDetail(
  detail: ArticleDetail,
  deltaPushes: PushItem[],
  deltaMedia: MediaItem[] = [],
): ArticleDetail {
  if (deltaPushes.length === 0) return detail;

  const existingMediaByUrl = new Map<string, MediaItem>();
  for (const m of detail.media) {
    existingMediaByUrl.set(m.url, m);
  }
  const nextMedia = [...detail.media];
  const registerMedia = (item: MediaItem, floor: number): MediaItem => {
    const existing = existingMediaByUrl.get(item.url);
    if (existing) return existing;
    const assigned: MediaItem = {
      ...item,
      id: `push-${nextMedia.length}`,
      source: 'push',
      floor,
    };
    existingMediaByUrl.set(assigned.url, assigned);
    nextMedia.push(assigned);
    return assigned;
  };

  let addPush = 0;
  let addBoo = 0;
  let addArrow = 0;
  const startFloor = detail.pushes.length;
  const usedFloors = new Set<number>(detail.pushes.map((p) => p.floor));
  let maxFloor = detail.pushes.reduce((max, p) => Math.max(max, p.floor), 0);
  let hasNestDelta = false;

  const normalizedAuthor = detail.authorId?.trim().toLowerCase() || '';

  const normalizedDelta: PushItem[] = deltaPushes.map((p, idx) => {
    if (p.mode === 'nest') hasNestDelta = true;
    const floor =
      p.mode === 'nest' && Number.isInteger(p.floor) && p.floor > 0 && !usedFloors.has(p.floor)
        ? p.floor
        : p.mode === 'nest'
          ? maxFloor + 1
          : startFloor + idx + 1;
    usedFloors.add(floor);
    if (floor > maxFloor) maxFloor = floor;

    if (p.tag === '推') addPush++;
    else if (p.tag === '噓') addBoo++;
    else addArrow++;
    const pushMedia = p.media.map((m) => registerMedia(m, floor));
    return {
      ...p,
      floor,
      isOp: normalizedAuthor
        ? p.userId.trim().toLowerCase() === normalizedAuthor
        : Boolean(p.isOp),
      media: pushMedia,
    };
  });

  for (const m of deltaMedia) {
    if (!existingMediaByUrl.has(m.url)) {
      registerMedia(m, m.floor ?? startFloor + 1);
    }
  }

  const push = detail.stats.push + addPush;
  const boo = detail.stats.boo + addBoo;
  const arrow = detail.stats.arrow + addArrow;
  const pushes = [...detail.pushes, ...normalizedDelta];
  const nextCommentMode = detail.commentMode ?? (hasNestDelta ? 'nest' : undefined);
  const nextRating = detail.rating
    ? {
        ...detail.rating,
        ...(detail.rating.commentCount !== undefined
          ? { commentCount: detail.rating.commentCount + normalizedDelta.length }
          : {}),
      }
    : undefined;

  return {
    ...detail,
    pushes,
    media: nextMedia,
    stats: {
      total: pushes.length,
      push,
      boo,
      arrow,
      score: push - boo,
    },
    ...(nextCommentMode ? { commentMode: nextCommentMode } : {}),
    ...(nextRating ? { rating: nextRating } : {}),
  };
}
