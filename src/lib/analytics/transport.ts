import {
  ANALYTICS_PROXY_STICKY_KEY,
  PRIMARY_TIMEOUT_MS,
  PROXY_STICKY_TTL_MS,
  PROXY_TIMEOUT_MS,
  UMAMI_PRIMARY_ENDPOINT,
  UMAMI_PROXY_ENDPOINT,
  isAnalyticsEnabled,
} from './config';

export interface UmamiEventPayload {
  website: string;
  hostname: string;
  language: string;
  referrer: string;
  screen: string;
  title: string;
  url: string;
  id: string;
  name?: string;
  data?: Record<string, string | number | boolean>;
}

export interface UmamiSendResult {
  ok: boolean;
  usedProxy: boolean;
  status?: number;
}

let sessionCacheToken: string | null = null;
let proxyStickyUntil = 0;
let transportGeneration = 0;
const inFlightControllers = new Set<AbortController>();

function readSessionStickyUntil(): number {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return 0;
    const raw = window.sessionStorage.getItem(ANALYTICS_PROXY_STICKY_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeSessionStickyUntil(untilMs: number): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (untilMs <= 0) {
      window.sessionStorage.removeItem(ANALYTICS_PROXY_STICKY_KEY);
    } else {
      window.sessionStorage.setItem(ANALYTICS_PROXY_STICKY_KEY, String(untilMs));
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function isProxySticky(now = Date.now()): boolean {
  const effectiveUntil = Math.max(proxyStickyUntil, readSessionStickyUntil());
  return effectiveUntil > now;
}

function markProxySticky(now: number): void {
  const until = now + PROXY_STICKY_TTL_MS;
  proxyStickyUntil = until;
  writeSessionStickyUntil(until);
}

function clearProxySticky(): void {
  proxyStickyUntil = 0;
  writeSessionStickyUntil(0);
}

export function getSessionCacheToken(): string | null {
  return sessionCacheToken;
}

export function clearSessionCacheToken(): void {
  sessionCacheToken = null;
}

/**
 * Aborts all in-flight telemetry requests and bumps the transport generation so
 * racing promises cannot trigger proxy failover or write `sessionCacheToken` after opt-out.
 */
export function abortInFlightAnalyticsRequests(): void {
  transportGeneration += 1;
  sessionCacheToken = null;
  clearProxySticky();
  for (const controller of Array.from(inFlightControllers)) {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors on already-settled controllers
    }
  }
  inFlightControllers.clear();
}

export function resetTransportStateForTests(): void {
  abortInFlightAnalyticsRequests();
}

function shouldFallbackToProxy(status: number): boolean {
  return status === 0 || status === 403 || status === 451 || status >= 500;
}

function getSafeFetch(): typeof fetch | null {
  const fn = globalThis.fetch;
  if (typeof fn !== 'function') return null;
  // Bind explicitly to globalThis so iOS WKWebView never throws Illegal Invocation
  return fn.bind(globalThis);
}

async function extractCacheToken(res: Response): Promise<string | null> {
  try {
    const headerToken = res.headers?.get?.('x-umami-cache')?.trim();
    if (headerToken) return headerToken;
  } catch {
    // ignore
  }

  try {
    if (typeof res.text === 'function') {
      const raw = (await res.text()).trim();
      if (!raw) return null;
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as { cache?: unknown };
        if (typeof parsed.cache === 'string' && parsed.cache.trim()) {
          return parsed.cache.trim();
        }
        return null;
      }
      if (raw.length >= 16 && !/\s/.test(raw) && raw !== 'ok') {
        return raw;
      }
      return null;
    }
    if (typeof res.json === 'function') {
      const parsed = (await res.json()) as { cache?: unknown };
      if (typeof parsed?.cache === 'string' && parsed.cache.trim()) {
        return parsed.cache.trim();
      }
    }
  } catch {
    // Non-JSON or unreadable response body is fine
  }
  return null;
}

async function postToEndpoint(
  endpoint: string,
  body: string,
  timeoutMs: number,
  generation: number,
): Promise<{
  ok: boolean;
  status: number;
  networkError: boolean;
  aborted: boolean;
  cacheToken: string | null;
}> {
  if (generation !== transportGeneration || !isAnalyticsEnabled()) {
    return { ok: false, status: 0, networkError: false, aborted: true, cacheToken: null };
  }

  const fetchFn = getSafeFetch();
  if (!fetchFn) {
    return { ok: false, status: 0, networkError: true, aborted: false, cacheToken: null };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionCacheToken) {
    headers['x-umami-cache'] = sessionCacheToken;
  }

  let timedOut = false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  if (controller !== null) {
    inFlightControllers.add(controller);
  }
  const timer =
    controller !== null
      ? globalThis.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body,
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (generation !== transportGeneration || !isAnalyticsEnabled()) {
      return { ok: false, status: 0, networkError: false, aborted: true, cacheToken: null };
    }

    if (res.ok) {
      const cacheToken = await extractCacheToken(res);
      if (generation !== transportGeneration || !isAnalyticsEnabled()) {
        return { ok: false, status: 0, networkError: false, aborted: true, cacheToken: null };
      }
      return { ok: true, status: res.status, networkError: false, aborted: false, cacheToken };
    }
    return { ok: false, status: res.status, networkError: false, aborted: false, cacheToken: null };
  } catch {
    if (generation !== transportGeneration || !isAnalyticsEnabled() || (!timedOut && controller?.signal.aborted)) {
      return { ok: false, status: 0, networkError: false, aborted: true, cacheToken: null };
    }
    return { ok: false, status: 0, networkError: true, aborted: false, cacheToken: null };
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
    if (controller !== null) {
      inFlightControllers.delete(controller);
    }
  }
}

function canCommitResult(generation: number): boolean {
  return generation === transportGeneration && isAnalyticsEnabled();
}

/**
 * Sends a single Umami `/api/send` payload:
 * - Primary: `https://gateway.umami.is/api/send` (3.5s timeout)
 * - Automatic failover to `https://mp-edge.chiehmin18.workers.dev/np/api/send` (5s timeout)
 *   with a 20-minute session sticky cache (recorded only once the proxy actually succeeds)
 *   on network error, timeout, HTTP 403, 451, or 5xx.
 * - Captures and forwards `x-umami-cache` to chain pageview + events into one Umami session.
 */
export async function sendUmamiPayload(
  payload: UmamiEventPayload,
  now = Date.now(),
): Promise<UmamiSendResult> {
  if (!isAnalyticsEnabled()) {
    return { ok: false, usedProxy: false };
  }

  const generation = transportGeneration;
  const serialized = JSON.stringify({
    type: 'event',
    payload,
  });

  if (isProxySticky(now)) {
    const proxyRes = await postToEndpoint(
      UMAMI_PROXY_ENDPOINT,
      serialized,
      PROXY_TIMEOUT_MS,
      generation,
    );
    if (proxyRes.aborted || !canCommitResult(generation)) {
      return { ok: false, usedProxy: false };
    }
    if (proxyRes.ok && proxyRes.cacheToken) {
      sessionCacheToken = proxyRes.cacheToken;
    } else if (proxyRes.networkError || shouldFallbackToProxy(proxyRes.status)) {
      clearProxySticky();
    }
    return { ok: proxyRes.ok, usedProxy: true, status: proxyRes.status };
  }

  const primaryRes = await postToEndpoint(
    UMAMI_PRIMARY_ENDPOINT,
    serialized,
    PRIMARY_TIMEOUT_MS,
    generation,
  );
  if (primaryRes.aborted || !canCommitResult(generation)) {
    return { ok: false, usedProxy: false };
  }
  if (primaryRes.ok) {
    if (primaryRes.cacheToken) {
      sessionCacheToken = primaryRes.cacheToken;
    }
    return { ok: true, usedProxy: false, status: primaryRes.status };
  }

  if (primaryRes.networkError || shouldFallbackToProxy(primaryRes.status)) {
    if (!canCommitResult(generation)) {
      return { ok: false, usedProxy: false };
    }
    const proxyRes = await postToEndpoint(
      UMAMI_PROXY_ENDPOINT,
      serialized,
      PROXY_TIMEOUT_MS,
      generation,
    );
    if (proxyRes.aborted || !canCommitResult(generation)) {
      return { ok: false, usedProxy: false };
    }
    if (proxyRes.ok) {
      markProxySticky(now);
      if (proxyRes.cacheToken) {
        sessionCacheToken = proxyRes.cacheToken;
      }
    }
    return { ok: proxyRes.ok, usedProxy: true, status: proxyRes.status };
  }

  return { ok: false, usedProxy: false, status: primaryRes.status };
}
