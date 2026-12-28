import dns from 'node:dns/promises';
import net from 'node:net';
import {
  buildDirectImageLinkPreview,
  isBlockedHostname,
  isBlockedIpAddress,
  isDirectImageContentType,
  isPreviewableUrl,
  isSafeLinkPreviewUrlSyntax,
  LINK_PREVIEW_MAX_BYTES,
  parseLinkPreviewHtml,
  type LinkPreviewData,
} from '../shared/linkPreview.js';

const MAX_CACHE_ENTRIES = 300;
const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 5 * 60_000;
const MAX_REDIRECT_HOPS = 4;
const REQUEST_TIMEOUT_MS = 4500;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const PREVIEW_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

interface CacheEntry {
  value: LinkPreviewData | null;
  expiresAt: number;
}

export interface LinkPreviewServerDeps {
  lookup?: (hostname: string) => Promise<Array<{ address: string; family?: number }>>;
  fetchFn?: typeof fetch;
  now?: () => number;
  maxBytes?: number;
  timeoutMs?: number;
}

const serverCache = new Map<string, CacheEntry>();
const serverInflight = new Map<string, Promise<LinkPreviewData | null>>();

function getCached(key: string, nowFn: () => number): LinkPreviewData | null | undefined {
  const entry = serverCache.get(key);
  if (!entry) return undefined;
  if (nowFn() > entry.expiresAt) {
    serverCache.delete(key);
    return undefined;
  }
  serverCache.delete(key);
  serverCache.set(key, entry);
  return entry.value;
}

function setCached(key: string, value: LinkPreviewData | null, nowFn: () => number): void {
  const ttl = value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
  serverCache.delete(key);
  serverCache.set(key, {
    value,
    expiresAt: nowFn() + ttl,
  });
  while (serverCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = serverCache.keys().next().value;
    if (oldestKey === undefined) break;
    serverCache.delete(oldestKey);
  }
}

export function clearServerLinkPreviewCache(): void {
  serverCache.clear();
  serverInflight.clear();
}

export function isHtmlContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const lower = contentType.toLowerCase();
  return lower.includes('text/html') || lower.includes('application/xhtml+xml');
}

async function defaultDnsLookup(hostname: string): Promise<Array<{ address: string; family?: number }>> {
  return dns.lookup(hostname, { all: true });
}

async function assertSafePublicHost(
  url: URL,
  lookup: (hostname: string) => Promise<Array<{ address: string; family?: number }>>,
): Promise<boolean> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;

  const rawHost = url.hostname.trim().toLowerCase();
  const unbracketed =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  if (isBlockedHostname(unbracketed)) return false;

  // If the hostname is already an IP literal, validate it directly without a DNS lookup
  if (net.isIP(unbracketed) !== 0) {
    return !isBlockedIpAddress(unbracketed);
  }

  try {
    const records = await lookup(unbracketed);
    if (!records || records.length === 0) return false;
    for (const record of records) {
      if (!record?.address || isBlockedIpAddress(record.address)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function findHeadCloseBytes(chunks: Uint8Array[], totalLength: number): boolean {
  // Decode only the tail window needed to detect </head> across chunk boundaries
  const tailLen = Math.min(totalLength, 4096);
  const tail = new Uint8Array(tailLen);
  let remaining = tailLen;
  for (let i = chunks.length - 1; i >= 0 && remaining > 0; i--) {
    const chunk = chunks[i];
    const take = Math.min(chunk.byteLength, remaining);
    const destOffset = remaining - take;
    const srcOffset = chunk.byteLength - take;
    tail.set(chunk.subarray(srcOffset, srcOffset + take), destOffset);
    remaining -= take;
  }
  const text = Buffer.from(tail).toString('latin1');
  return /<\/head\s*>/i.test(text);
}

async function readBoundedHtml(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return '';
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;

      if (findHeadCloseBytes(chunks, total)) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('iso-8859-1') || contentType.includes('latin1')) {
    return Buffer.from(merged).toString('latin1');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function fetchAndParseUncached(
  initialUrl: string,
  deps: Required<Pick<LinkPreviewServerDeps, 'lookup' | 'fetchFn' | 'maxBytes' | 'timeoutMs'>>,
): Promise<LinkPreviewData | null> {
  let currentUrl = new URL(initialUrl);
  const { lookup, fetchFn, maxBytes, timeoutMs } = deps;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    // On hop 0, initialUrl has already passed isPreviewableUrl(); on redirect hops,
    // allow direct image destinations (.jpg/.png/.gif/.webp) while still strictly
    // enforcing scheme/credentials/hostname syntax and public-IP DNS checks.
    if (hop === 0 ? !isPreviewableUrl(currentUrl.toString()) : !isSafeLinkPreviewUrlSyntax(currentUrl.toString())) {
      return null;
    }
    const safeHost = await assertSafePublicHost(currentUrl, lookup);
    if (!safeHost) {
      return null;
    }

    let res: Response;
    try {
      res = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        headers: PREVIEW_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return null;
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location || hop >= MAX_REDIRECT_HOPS) {
        return null;
      }
      try {
        currentUrl = new URL(location, currentUrl);
      } catch {
        return null;
      }
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const contentType = res.headers.get('content-type');
    if (isDirectImageContentType(contentType)) {
      await res.body?.cancel().catch(() => {});
      return buildDirectImageLinkPreview(currentUrl.toString());
    }

    if (!isHtmlContentType(contentType)) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    try {
      const html = await readBoundedHtml(res, maxBytes);
      return parseLinkPreviewHtml(html, currentUrl.toString());
    } catch {
      return null;
    }
  }

  return null;
}

export async function fetchServerLinkPreview(
  rawUrl: string,
  deps: LinkPreviewServerDeps = {},
): Promise<LinkPreviewData | null> {
  if (!isPreviewableUrl(rawUrl)) {
    return null;
  }

  const normalizedUrl = new URL(rawUrl.trim()).toString();
  const nowFn = deps.now ?? (() => Date.now());
  const lookup = deps.lookup ?? defaultDnsLookup;
  const fetchFn = deps.fetchFn ?? fetch;
  const maxBytes = Math.max(8192, Math.min(deps.maxBytes ?? LINK_PREVIEW_MAX_BYTES, 131_072));
  const timeoutMs = Math.max(1000, Math.min(deps.timeoutMs ?? REQUEST_TIMEOUT_MS, 10_000));

  const cached = getCached(normalizedUrl, nowFn);
  if (cached !== undefined) {
    return cached;
  }

  // Only deduplicate concurrent requests when using default production deps
  const useInflight = !deps.fetchFn && !deps.lookup;
  if (useInflight) {
    const existing = serverInflight.get(normalizedUrl);
    if (existing) {
      return existing;
    }
  }

  const promise = fetchAndParseUncached(normalizedUrl, {
    lookup,
    fetchFn,
    maxBytes,
    timeoutMs,
  })
    .then((result) => {
      setCached(normalizedUrl, result, nowFn);
      return result;
    })
    .catch(() => {
      setCached(normalizedUrl, null, nowFn);
      return null;
    })
    .finally(() => {
      if (useInflight) {
        serverInflight.delete(normalizedUrl);
      }
    });

  if (useInflight) {
    serverInflight.set(normalizedUrl, promise);
  }

  return promise;
}
