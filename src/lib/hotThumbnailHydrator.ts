import type { ArticleDetail, ArticleSummary } from '../../shared/types';
import { fetchArticlePreviewDetail } from '../api/pttApi';

interface ThumbCacheEntry {
  url: string | null;
  expiresAt: number;
}

const THUMB_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 240;
const thumbCache = new Map<string, ThumbCacheEntry>();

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

/**
 * Politely hydrate preview thumbnails for the top hot articles in the background
 * (concurrency = 3) so the hot articles feed renders immediately and fills in
 * Politely hydrates right-side image thumbnails for Hot Articles smoothly without blocking initial paint.
 */
export function hydrateHotThumbnails(options: {
  articles: ArticleSummary[];
  over18: boolean;
  maxArticles?: number;
  concurrency?: number;
  onThumbnail: (key: string, url: string) => void;
}): () => void {
    const {
      articles,
      over18,
      maxArticles = 14,
      concurrency = 3,
      onThumbnail,
    } = options;

  let cancelled = false;
  const targets = articles.slice(0, maxArticles).filter((a) => !a.isDeleted);
  const queue: ArticleSummary[] = [];

  for (const art of targets) {
    const cached = getCachedThumbnail(art.board, art.id);
    if (cached !== undefined) {
      if (cached) {
        onThumbnail(getThumbCacheKey(art.board, art.id), cached);
      }
    } else {
      queue.push(art);
    }
  }

  if (queue.length === 0) {
    return () => {
      cancelled = true;
    };
  }

  let cursor = 0;

  const worker = async () => {
    while (!cancelled && cursor < queue.length) {
      const art = queue[cursor++];
      try {
        const detail = await fetchArticlePreviewDetail({
          board: art.board,
          articleId: art.id,
          over18,
        });
        if (cancelled) return;
        if (detail.requiresOver18) continue;
        const thumb = extractBestThumbnail(detail);
        setCachedThumbnail(art.board, art.id, thumb);
        if (thumb) {
          onThumbnail(getThumbCacheKey(art.board, art.id), thumb);
        }
      } catch {
        // Silently skip failed articles; do not cache transient errors
      }
    }
  };

  const workerCount = Math.min(concurrency, queue.length);
  for (let i = 0; i < workerCount; i++) {
    void worker();
  }

  return () => {
    cancelled = true;
  };
}
