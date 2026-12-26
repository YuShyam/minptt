import type { ArticleDetail, ArticleSummary } from '../../shared/types';
import { fetchArticlePreviewDetail } from '../api/pttApi';

interface ThumbCacheEntry {
  url: string | null;
  expiresAt: number;
}

const THUMB_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 240;
const DEFAULT_BATCH_DELAY_MS = 60;
const thumbCache = new Map<string, ThumbCacheEntry>();
const inFlightFetches = new Map<string, Promise<string | null | undefined>>();

export function clearThumbnailCache(): void {
  thumbCache.clear();
  inFlightFetches.clear();
}

export function getThumbCacheKey(board: string, articleId: string): string {
  return `${board.toLowerCase()}:${articleId}`;
}

export function getCachedThumbnail(board: string, articleId: string): string | null | undefined {
  const key = getThumbCacheKey(board, articleId);
  const entry = thumbCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    thumbCache.delete(key);
    return undefined;
  }
  return entry.url;
}

function setCachedThumbnail(board: string, articleId: string, url: string | null): void {
  const key = getThumbCacheKey(board, articleId);
  if (thumbCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest) thumbCache.delete(oldest);
  }
  thumbCache.set(key, { url, expiresAt: Date.now() + THUMB_TTL_MS });
}

/**
 * Pick the best preview thumbnail from a parsed PTT article:
 * 1) First body image
 * 2) First YouTube video thumbnail in body
 * 3) First push image (e.g. Beauty / C_Chat replies)
 */
export function extractBestThumbnail(detail: ArticleDetail): string | null {
  const bodyImg = detail.media.find((m) => m.source === 'body');
  if (bodyImg) return bodyImg.url;

  for (const line of detail.lines) {
    for (const seg of line.segments) {
      if (seg.type === 'youtube') {
        return `https://i.ytimg.com/vi/${seg.videoId}/mqdefault.jpg`;
      }
    }
  }

  if (detail.media.length > 0) {
    return detail.media[0].url;
  }
  return null;
}

function fetchThumbnailDeduped(
  board: string,
  articleId: string,
  over18: boolean,
): Promise<string | null | undefined> {
  const flightKey = `${getThumbCacheKey(board, articleId)}:${over18 ? '1' : '0'}`;
  const existing = inFlightFetches.get(flightKey);
  if (existing) return existing;

  const promise = fetchArticlePreviewDetail({
    board,
    articleId,
    over18,
  })
    .then((detail) => {
      if (detail.requiresOver18) return undefined;
      const thumb = extractBestThumbnail(detail);
      setCachedThumbnail(board, articleId, thumb);
      return thumb;
    })
    .catch(() => undefined)
    .finally(() => {
      inFlightFetches.delete(flightKey);
    });

  inFlightFetches.set(flightKey, promise);
  return promise;
}

/**
 * Politely hydrate preview thumbnails for the top hot articles in the background
 * (concurrency = 3, in-flight deduplicated, batched state callbacks) so the hot
 * articles feed renders immediately and fills in thumbnails without blocking paint.
 */
export function hydrateHotThumbnails(options: {
  articles: ArticleSummary[];
  over18: boolean;
  maxArticles?: number;
  concurrency?: number;
  onThumbnail?: (key: string, url: string) => void;
  onBatch?: (updates: Record<string, string>) => void;
  batchDelayMs?: number;
}): () => void {
  const {
    articles,
    over18,
    maxArticles = 14,
    concurrency = 3,
    onThumbnail,
    onBatch,
    batchDelayMs = DEFAULT_BATCH_DELAY_MS,
  } = options;

  let cancelled = false;
  const targets: ArticleSummary[] = [];
  const seenKeys = new Set<string>();
  for (const art of articles.slice(0, maxArticles)) {
    if (art.isDeleted) continue;
    const key = getThumbCacheKey(art.board, art.id);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    targets.push(art);
  }

  const emitBatch = (batch: Record<string, string>) => {
    if (cancelled) return;
    const entries = Object.entries(batch);
    if (entries.length === 0) return;
    onBatch?.(batch);
    if (onThumbnail) {
      for (const [k, url] of entries) {
        onThumbnail(k, url);
      }
    }
  };

  const initialBatch: Record<string, string> = {};
  const queue: ArticleSummary[] = [];

  for (const art of targets) {
    const cached = getCachedThumbnail(art.board, art.id);
    if (cached !== undefined) {
      if (cached) {
        initialBatch[getThumbCacheKey(art.board, art.id)] = cached;
      }
    } else {
      queue.push(art);
    }
  }

  emitBatch(initialBatch);

  if (queue.length === 0) {
    return () => {
      cancelled = true;
    };
  }

  let cursor = 0;
  let pendingBatch: Record<string, string> = {};
  let pendingCount = 0;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPending = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (cancelled || pendingCount === 0) return;
    const batch = pendingBatch;
    pendingBatch = {};
    pendingCount = 0;
    emitBatch(batch);
  };

  const scheduleUpdate = (key: string, url: string) => {
    pendingBatch[key] = url;
    pendingCount++;
    if (flushTimer === null) {
      flushTimer = setTimeout(flushPending, batchDelayMs);
    }
  };

  const workerCount = Math.min(concurrency, queue.length);
  let activeWorkers = workerCount;

  const worker = async () => {
    try {
      while (!cancelled && cursor < queue.length) {
        const art = queue[cursor++];
        const thumb = await fetchThumbnailDeduped(art.board, art.id, over18);
        if (cancelled) return;
        if (thumb) {
          scheduleUpdate(getThumbCacheKey(art.board, art.id), thumb);
        }
      }
    } finally {
      activeWorkers--;
      if (activeWorkers === 0) {
        flushPending();
      }
    }
  };

  for (let i = 0; i < workerCount; i++) {
    void worker();
  }

  return () => {
    cancelled = true;
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pendingBatch = {};
    pendingCount = 0;
  };
}
