import {
  buildDirectImageLinkPreview,
  isDirectImageContentType,
  isPreviewableUrl,
  LINK_PREVIEW_MAX_BYTES,
  parseLinkPreviewHtml,
  type LinkPreviewData,
} from '../../shared/linkPreview';
import { isDemoMode } from '../lib/demoMode';
import { isNativeApp, PttNative } from '../native/pttNative';
import { raceWithSignal } from './http';

const MAX_CACHE_ENTRIES = 200;
const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 10 * 60_000;
const MAX_CONCURRENT_REQUESTS = 3;
const FETCH_TIMEOUT_MS = 4500;

interface CacheEntry {
  value: LinkPreviewData | null;
  expiresAt: number;
}

const previewCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<LinkPreviewData | null>>();

let activeRequests = 0;
const waitQueue: Array<() => void> = [];

function normalizeCacheKey(rawUrl: string): string | null {
  try {
    return new URL(rawUrl.trim()).toString();
  } catch {
    return null;
  }
}

function setCachedPreview(key: string, value: LinkPreviewData | null): void {
  const ttl = value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
  previewCache.delete(key);
  previewCache.set(key, {
    value,
    expiresAt: Date.now() + ttl,
  });
  while (previewCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey === undefined) break;
    previewCache.delete(oldestKey);
  }
}

function acquireSlot(): Promise<void> | null {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests += 1;
    return null;
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeRequests += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  if (next) {
    next();
  }
}

function sanitizeServerPreview(raw: unknown): LinkPreviewData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  const domain = typeof obj.domain === 'string' ? obj.domain.trim() : '';
  if (!url || !domain) return null;

  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined;
  const description =
    typeof obj.description === 'string' && obj.description.trim()
      ? obj.description.trim()
      : undefined;
  const image = typeof obj.image === 'string' && obj.image.trim() ? obj.image.trim() : undefined;
  const siteName =
    typeof obj.siteName === 'string' && obj.siteName.trim() ? obj.siteName.trim() : undefined;

  if (!title && !description && !image) return null;

  return {
    url,
    domain,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
    ...(siteName ? { siteName } : {}),
  };
}

async function performPreviewRequest(normalizedUrl: string): Promise<LinkPreviewData | null> {
  const wait = acquireSlot();
  if (wait) {
    await wait;
  }
  try {
    if (isNativeApp()) {
      const res = await PttNative.fetchLinkPreview({
        url: normalizedUrl,
        timeoutMs: FETCH_TIMEOUT_MS,
        maxBytes: LINK_PREVIEW_MAX_BYTES,
      });
      if (!res || typeof res.status !== 'number' || res.status < 200 || res.status >= 400) {
        return null;
      }
      const finalUrl = res.url || normalizedUrl;
      if (isDirectImageContentType(res.contentType)) {
        return res.status < 300 ? buildDirectImageLinkPreview(finalUrl) : null;
      }
      if (typeof res.body !== 'string' || !res.body) {
        return null;
      }
      return parseLinkPreviewHtml(res.body, finalUrl);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS + 1500);
    try {
      const res = await fetch(`/api/link-preview?url=${encodeURIComponent(normalizedUrl)}`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { preview?: unknown } | null;
      return sanitizeServerPreview(data?.preview);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  } finally {
    releaseSlot();
  }
}

export function getCachedLinkPreview(url: string): LinkPreviewData | null | undefined {
  if (isDemoMode()) return null;
  if (!isPreviewableUrl(url)) return null;
  const key = normalizeCacheKey(url);
  if (!key) return null;

  const entry = previewCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    previewCache.delete(key);
    return undefined;
  }

  // Refresh LRU recency
  previewCache.delete(key);
  previewCache.set(key, entry);
  return entry.value;
}

export async function fetchLinkPreview(
  url: string,
  signal?: AbortSignal,
): Promise<LinkPreviewData | null> {
  if (isDemoMode()) return null;
  if (!isPreviewableUrl(url)) return null;
  const key = normalizeCacheKey(url);
  if (!key) return null;

  const cached = getCachedLinkPreview(key);
  if (cached !== undefined) {
    return cached;
  }

  if (signal?.aborted) {
    return null;
  }

  let sharedPromise = inflightRequests.get(key);
  if (!sharedPromise) {
    const created = performPreviewRequest(key)
      .then((result) => {
        setCachedPreview(key, result);
        return result;
      })
      .catch(() => {
        setCachedPreview(key, null);
        return null;
      })
      .finally(() => {
        if (inflightRequests.get(key) === created) {
          inflightRequests.delete(key);
        }
      });
    inflightRequests.set(key, created);
    sharedPromise = created;
  }

  try {
    return await raceWithSignal(sharedPromise, signal);
  } catch {
    return null;
  }
}

export function clearLinkPreviewCache(): void {
  previewCache.clear();
  inflightRequests.clear();
}
