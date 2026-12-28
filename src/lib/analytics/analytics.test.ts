// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_INSTALL_ID_KEY,
  ANALYTICS_LAST_DAY_KEY,
  ANALYTICS_LAST_MONTH_KEY,
  ANALYTICS_LAST_VERSION_KEY,
  ANALYTICS_OPT_OUT_KEY,
  PRIMARY_TIMEOUT_MS,
  PROXY_STICKY_TTL_MS,
  UMAMI_HOSTNAME,
  UMAMI_PRIMARY_ENDPOINT,
  UMAMI_PROXY_ENDPOINT,
  UMAMI_WEBSITE_ID,
  classifyBbsError,
  getSessionCacheToken,
  isAnalyticsEnabled,
  isAnalyticsOptedOut,
  isProxySticky,
  normalizeAppVersion,
  resetAnalyticsStateForTests,
  setAnalyticsOptOut,
  trackBbsAction,
  trackHeartbeat,
} from './index';
import { getRawAppVersion, setBuildDisabledOverrideForTests } from './config';
import { setDemoModeOverrideForTests } from '../demoMode';

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
  body: {
    type: string;
    payload: {
      website: string;
      hostname: string;
      url: string;
      title: string;
      id: string;
      name?: string;
      data?: Record<string, string | number | boolean>;
    };
  };
}

function makeOkResponse(cacheToken?: string, status = 200): Response {
  const body = cacheToken ? JSON.stringify({ cache: cacheToken }) : JSON.stringify({ ok: true });
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseCall(call: [RequestInfo | URL, RequestInit?]): CapturedRequest {
  const [url, init] = call;
  return {
    url: String(url),
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: JSON.parse(String(init?.body ?? '{}')),
  };
}

function mockFetch(impl: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn<typeof fetch>(impl);
  globalThis.fetch = fn;
  return fn;
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('MinPtt cookieless Umami analytics + mp-edge fallback proxy', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'sessionStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    setBuildDisabledOverrideForTests(null);
    setDemoModeOverrideForTests(null);
    resetAnalyticsStateForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    setBuildDisabledOverrideForTests(null);
    setDemoModeOverrideForTests(null);
    resetAnalyticsStateForTests();
  });

  it('normalizes version strings cleanly (strips v prefix and +build metadata)', () => {
    expect(normalizeAppVersion('0.3.3-nightly+12.abc')).toBe('0.3.3-nightly');
    expect(normalizeAppVersion('v0.3.3-nightly+45.def123')).toBe('0.3.3-nightly');
    expect(normalizeAppVersion('v0.3.3')).toBe('0.3.3');
    expect(normalizeAppVersion('0.3.3+99')).toBe('0.3.3');
    expect(normalizeAppVersion('   ')).toBe('unknown');
  });

  it('sends pageview first to primary collector, chains x-umami-cache, and separates MinPtt URLs/titles per platform', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('umami-cache-token-123'));

    const now = Date.UTC(2026, 11, 27, 8, 0, 0);
    const result = await trackHeartbeat({
      platform: 'ios',
      appVersion: '0.3.3-nightly+12.abc',
      now,
    });

    expect(result).toEqual({
      sent: true,
      events: ['minptt_install', 'minptt_daily_active', 'minptt_monthly_active'],
      usedProxy: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getSessionCacheToken()).toBe('umami-cache-token-123');

    const calls = fetchMock.mock.calls.map(parseCall);

    // 1. Pageview is sent first without x-umami-cache
    expect(calls[0].url).toBe(UMAMI_PRIMARY_ENDPOINT);
    expect(calls[0].headers['x-umami-cache']).toBeUndefined();
    expect(calls[0].body.payload).toMatchObject({
      website: UMAMI_WEBSITE_ID,
      hostname: UMAMI_HOSTNAME,
      url: '/minptt/app/ios',
      title: 'MinPtt (ios)',
    });
    expect(calls[0].body.payload.name).toBeUndefined();
    expect(calls[0].body.payload.id).toBeTruthy();

    // 2..4. Heartbeat events reuse the exact x-umami-cache token & random per-install UUID
    for (const req of calls.slice(1)) {
      expect(req.url).toBe(UMAMI_PRIMARY_ENDPOINT);
      expect(req.headers['x-umami-cache']).toBe('umami-cache-token-123');
      expect(req.body.payload.id).toBe(calls[0].body.payload.id);
      expect(req.body.payload.hostname).toBe('minptt.cmwang.dev');
      expect(req.body.payload.url).toBe('/minptt/app/ios');
      expect(req.body.payload.title).toBe('MinPtt (ios)');
      expect(req.body.payload.data).toMatchObject({
        version: '0.3.3-nightly',
        platform: 'ios',
        channel: 'nightly',
      });
    }
    expect(calls.slice(1).map((c) => c.body.payload.name)).toEqual([
      'minptt_install',
      'minptt_daily_active',
      'minptt_monthly_active',
    ]);
  });

  it('emits distinct /minptt/app/* URLs and titles for android and web platforms', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('tok-plat'));

    await trackBbsAction('push', 'ok', undefined, {
      platform: 'android',
      appVersion: '0.3.3',
    });
    await trackBbsAction('login', 'ok', undefined, {
      platform: 'web',
      appVersion: '0.3.3',
    });

    const [androidReq, webReq] = fetchMock.mock.calls.map(parseCall);
    expect(androidReq.body.payload.url).toBe('/minptt/app/android');
    expect(androidReq.body.payload.title).toBe('MinPtt (android)');
    expect(webReq.body.payload.url).toBe('/minptt/app/web');
    expect(webReq.body.payload.title).toBe('MinPtt (web)');
  });

  it('falls back to mp-edge proxy on network error and sticks to proxy for 20 minutes', async () => {
    const fetchMock = mockFetch(async (url) => {
      if (String(url) === UMAMI_PRIMARY_ENDPOINT) {
        throw new TypeError('Failed to fetch');
      }
      return makeOkResponse('proxy-cache-tok');
    });

    const t0 = Date.UTC(2026, 11, 27, 10, 0, 0);
    const res1 = await trackHeartbeat({ platform: 'android', appVersion: '0.3.3', now: t0 });

    expect(res1.sent).toBe(true);
    expect(res1.usedProxy).toBe(true);
    expect(isProxySticky(t0 + 1000)).toBe(true);

    const urls1 = fetchMock.mock.calls.map((c) => String(c[0]));
    // First attempt hits primary (fails), immediately falls back to proxy,
    // and the 3 queued events skip primary completely because proxy is now sticky!
    expect(urls1).toEqual([
      UMAMI_PRIMARY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
    ]);

    // 10 minutes later: still sticky -> directly hits proxy
    fetchMock.mockClear();
    await trackBbsAction('push', 'ok', undefined, {
      platform: 'android',
      appVersion: '0.3.3',
      now: t0 + 10 * 60 * 1000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(UMAMI_PROXY_ENDPOINT);

    // After 20 minutes TTL expires: primary is tried again
    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => makeOkResponse('primary-recovered'));
    await trackBbsAction('push', 'ok', undefined, {
      platform: 'android',
      appVersion: '0.3.3',
      now: t0 + PROXY_STICKY_TTL_MS + 1000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(UMAMI_PRIMARY_ENDPOINT);
  });

  it.each([403, 451, 500, 502, 503])(
    'falls back to mp-edge proxy on HTTP %i from primary collector',
    async (status) => {
      const fetchMock = mockFetch(async (url) => {
        if (String(url) === UMAMI_PRIMARY_ENDPOINT) {
          return new Response('blocked', { status });
        }
        return makeOkResponse('proxy-ok');
      });

      const ok = await trackBbsAction('favorites_sync', 'ok', undefined, {
        platform: 'ios',
        appVersion: '0.3.3',
      });

      expect(ok).toBe(true);
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
        UMAMI_PRIMARY_ENDPOINT,
        UMAMI_PROXY_ENDPOINT,
      ]);
      expect(isProxySticky()).toBe(true);
    },
  );

  it('does NOT trigger proxy fallback on HTTP 400 validation errors', async () => {
    const fetchMock = mockFetch(async () => new Response('bad request', { status: 400 }));

    const ok = await trackBbsAction('push', 'ok', undefined, {
      platform: 'web',
      appVersion: '0.3.3',
    });

    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(UMAMI_PRIMARY_ENDPOINT);
    expect(isProxySticky()).toBe(false);
  });

  it('falls back to mp-edge proxy when primary exceeds the 3.5s timeout', async () => {
    vi.useFakeTimers();

    const fetchMock = mockFetch(async (url, init) => {
      if (String(url) === UMAMI_PRIMARY_ENDPOINT) {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        });
      }
      return makeOkResponse('proxy-after-timeout');
    });

    const promise = trackBbsAction('mail_list', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.3.3',
    });

    await vi.advanceTimersByTimeAsync(PRIMARY_TIMEOUT_MS + 10);
    const ok = await promise;

    expect(ok).toBe(true);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      UMAMI_PRIMARY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
    ]);
  });

  it('respects user opt-out (minptt_analytics_opt_out) and build-time kill switch with zero network or storage side effects', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('should-not-send'));

    setAnalyticsOptOut(true);
    expect(isAnalyticsOptedOut()).toBe(true);
    expect(isAnalyticsEnabled()).toBe(false);
    expect(window.localStorage.getItem(ANALYTICS_OPT_OUT_KEY)).toBe('1');

    const hbOptOut = await trackHeartbeat({ platform: 'ios', appVersion: '0.3.3' });
    const bbsOptOut = await trackBbsAction('login', 'ok');
    expect(hbOptOut).toEqual({
      sent: false,
      events: [],
      usedProxy: false,
      skippedReason: 'opted_out',
    });
    expect(bbsOptOut).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(ANALYTICS_INSTALL_ID_KEY)).toBeNull();

    // Opt back in, then flip build-time kill switch
    setAnalyticsOptOut(false);
    setBuildDisabledOverrideForTests(true);
    expect(isAnalyticsEnabled()).toBe(false);

    const hbBuild = await trackHeartbeat({ platform: 'android', appVersion: '0.3.3' });
    expect(hbBuild.skippedReason).toBe('disabled_by_build');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deduplicates install, app_updated, daily_active, and monthly_active across sessions, days, months, and upgrades', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('tok-dedupe'));

    const day1 = Date.UTC(2026, 11, 27, 9, 0, 0);
    const r1 = await trackHeartbeat({ platform: 'android', appVersion: '0.3.2', now: day1 });
    expect(r1.events).toEqual([
      'minptt_install',
      'minptt_daily_active',
      'minptt_monthly_active',
    ]);
    expect(window.localStorage.getItem(ANALYTICS_LAST_VERSION_KEY)).toBe('0.3.2');
    expect(window.localStorage.getItem(ANALYTICS_LAST_DAY_KEY)).toBe('2026-12-27');
    expect(window.localStorage.getItem(ANALYTICS_LAST_MONTH_KEY)).toBe('2026-12');

    // Same day, same session -> zero requests
    fetchMock.mockClear();
    const r2 = await trackHeartbeat({ platform: 'android', appVersion: '0.3.2', now: day1 + 60_000 });
    expect(r2).toEqual({
      sent: false,
      events: [],
      usedProxy: false,
      skippedReason: 'already_tracked',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Same day, fresh app launch -> pageview only, no duplicate install/DAU/MAU
    resetAnalyticsStateForTests();
    const r3 = await trackHeartbeat({ platform: 'android', appVersion: '0.3.2', now: day1 + 120_000 });
    expect(r3.sent).toBe(true);
    expect(r3.events).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Next day in same month -> pageview + daily_active only
    fetchMock.mockClear();
    const day2 = Date.UTC(2026, 11, 28, 9, 0, 0);
    const r4 = await trackHeartbeat({ platform: 'android', appVersion: '0.3.2', now: day2 });
    expect(r4.events).toEqual(['minptt_daily_active']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Next month + upgraded nightly version -> pageview + app_updated + daily_active + monthly_active
    fetchMock.mockClear();
    const nextMonth = Date.UTC(2027, 0, 2, 9, 0, 0);
    const r5 = await trackHeartbeat({
      platform: 'android',
      appVersion: '0.3.3-nightly+18.abcdef',
      now: nextMonth,
    });
    expect(r5.events).toEqual([
      'minptt_app_updated',
      'minptt_daily_active',
      'minptt_monthly_active',
    ]);
    const updatedCall = fetchMock.mock.calls.map(parseCall).find(
      (c) => c.body.payload.name === 'minptt_app_updated',
    );
    expect(updatedCall?.body.payload.data).toEqual({
      version: '0.3.3-nightly',
      from_version: '0.3.2',
      platform: 'android',
      channel: 'nightly',
    });
  });

  it('does not commit dedupe markers when both primary and proxy fail offline', async () => {
    const fetchMock = mockFetch(async () => {
      throw new TypeError('Offline');
    });

    const now = Date.UTC(2026, 11, 27, 12, 0, 0);
    const failed = await trackHeartbeat({ platform: 'ios', appVersion: '0.3.3', now });
    expect(failed.sent).toBe(false);
    expect(failed.events).toEqual([]);
    expect(window.localStorage.getItem(ANALYTICS_LAST_DAY_KEY)).toBeNull();
    expect(window.localStorage.getItem(ANALYTICS_LAST_VERSION_KEY)).toBeNull();

    // Once back online, retry succeeds and records all lifecycle events
    fetchMock.mockImplementation(async () => makeOkResponse('online-tok'));
    const recovered = await trackHeartbeat({ platform: 'ios', appVersion: '0.3.3', now: now + 5000 });
    expect(recovered.sent).toBe(true);
    expect(recovered.events).toEqual([
      'minptt_install',
      'minptt_daily_active',
      'minptt_monthly_active',
    ]);
  });

  it('enforces strict coarse enum codes on trackBbsAction with zero PII leakage', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('bbs-tok'));

    await trackBbsAction('push', 'error', 'rate_limited', {
      platform: 'ios',
      appVersion: '0.3.3',
    });
    await trackBbsAction(
      'post',
      'error',
      'secret_username_or_Gossiping_text' as unknown as 'unknown',
      { platform: 'ios', appVersion: '0.3.3' },
    );

    const [req1, req2] = fetchMock.mock.calls.map(parseCall);
    expect(req1.body.payload.name).toBe('minptt_bbs_action');
    expect(req1.body.payload.data).toEqual({
      action: 'push',
      status: 'error',
      error_code: 'rate_limited',
      platform: 'ios',
      version: '0.3.3',
    });
    expect(req2.body.payload.data).toEqual({
      action: 'post',
      status: 'error',
      error_code: 'unknown',
      platform: 'ios',
      version: '0.3.3',
    });
    expect(JSON.stringify(req2)).not.toContain('secret_username');

    expect(classifyBbsError(new Error('您目前被水桶中無法推文'))).toBe('board_restricted');
    expect(classifyBbsError(new Error('此文章已被標記保留（m），無法刪除'))).toBe('board_restricted');
    expect(classifyBbsError(new Error('無權刪除此文章（僅能刪除本人發表的文章）'))).toBe('permission_denied');
    expect(classifyBbsError(new Error('推文速度過快，請稍後再試'))).toBe('rate_limited');
    expect(classifyBbsError(new Error('推文冷卻時間尚未結束，請稍候幾秒再試'))).toBe('rate_limited');
    expect(classifyBbsError(new Error('登入太頻繁，請稍後再試'))).toBe('rate_limited');
    expect(classifyBbsError(new Error('操作失敗，請稍後重試'))).toBe('protocol_error');
    expect(classifyBbsError(new Error('請先完成 PTT 兩步驟驗證'))).toBe('needs_2fa');
    expect(classifyBbsError(new Error('操作逾時'))).toBe('timeout');
    expect(classifyBbsError(new Error('密碼不對或無此帳號'))).toBe('auth_failed');
    expect(getRawAppVersion()).toBeTruthy();

    const delOk = await trackBbsAction('delete_post', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.3.3',
    });
    expect(delOk).toBe(true);
    const delReq = parseCall(fetchMock.mock.calls[fetchMock.mock.calls.length - 1]);
    expect(delReq.body.payload.data).toMatchObject({
      action: 'delete_post',
      status: 'ok',
    });

    const editTitleOk = await trackBbsAction('edit_title', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.3.3',
    });
    const editBodyOk = await trackBbsAction('edit_body', 'error', 'permission_denied', {
      platform: 'android',
      appVersion: '0.3.3',
    });
    expect(editTitleOk).toBe(true);
    expect(editBodyOk).toBe(true);
    expect(parseCall(fetchMock.mock.calls[fetchMock.mock.calls.length - 2]).body.payload.data).toMatchObject({
      action: 'edit_title',
      status: 'ok',
    });
    expect(parseCall(fetchMock.mock.calls[fetchMock.mock.calls.length - 1]).body.payload.data).toMatchObject({
      action: 'edit_body',
      status: 'error',
      error_code: 'permission_denied',
    });
    expect(classifyBbsError(new Error('無法修改標題，請確認您為該篇文章作者'))).toBe('permission_denied');
    expect(classifyBbsError(new Error('無法編輯內文，請確認您為該篇文章作者'))).toBe('permission_denied');
    expect(classifyBbsError(new Error('文章標題過長（PTT 上限為 32 個中文字／64 Bytes）'))).toBe('validation_error');
  });

  it('binds globalThis.fetch safely for WKWebView Illegal Invocation protection', async () => {
    let seenReceiver: unknown = null;
    const strictFetch = function (this: unknown) {
      seenReceiver = this;
      if (this !== globalThis) {
        throw new TypeError('Can only call Window.fetch on instances of Window');
      }
      return Promise.resolve(makeOkResponse('wk-ok'));
    };
    globalThis.fetch = strictFetch as unknown as typeof fetch;

    const ok = await trackBbsAction('auto_login', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.3.3',
    });
    expect(ok).toBe(true);
    expect(seenReceiver).toBe(globalThis);
  });

  it('aborts in-flight requests on setAnalyticsOptOut(true), prevents proxy failover, and blocks sessionCacheToken writes', async () => {
    let primarySignal: AbortSignal | null | undefined;
    let resolvePrimary: ((res: Response) => void) | null = null;
    const fetchMock = mockFetch(async (_url, init) => {
      primarySignal = init?.signal;
      return await new Promise<Response>((resolve, reject) => {
        resolvePrimary = resolve;
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const pending = trackBbsAction('push', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.4.6',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(primarySignal?.aborted).toBe(false);

    // User opts out while primary is still in flight
    setAnalyticsOptOut(true);
    expect(primarySignal?.aborted).toBe(true);
    const ok = await pending;
    expect(ok).toBe(false);
    // Must NOT fail over to proxy or mark proxy sticky
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isProxySticky()).toBe(false);
    expect(getSessionCacheToken()).toBeNull();
    void resolvePrimary;

    // Also verify a slow fetch that ignores AbortSignal and resolves later cannot persist sessionCacheToken
    setAnalyticsOptOut(false);
    let resolveLate!: (res: Response) => void;
    fetchMock.mockImplementationOnce(
      async () =>
        await new Promise<Response>((resolve) => {
          resolveLate = resolve;
        }),
    );
    const latePending = trackBbsAction('login', 'ok', undefined, {
      platform: 'android',
      appVersion: '0.4.6',
    });
    setAnalyticsOptOut(true);
    // Even if user toggles back on before the stale request finishes, stale response must not write token
    setAnalyticsOptOut(false);
    resolveLate(makeOkResponse('stale-token-must-be-ignored'));
    expect(await latePending).toBe(false);
    expect(getSessionCacheToken()).toBeNull();
  });

  it('disables analytics in Demo mode with zero network or storage side effects', async () => {
    const fetchMock = mockFetch(async () => makeOkResponse('demo-should-not-send'));
    setDemoModeOverrideForTests({ demoMode: true });

    expect(isAnalyticsEnabled()).toBe(false);
    const hb = await trackHeartbeat({ platform: 'web', appVersion: '0.4.6' });
    expect(hb).toEqual({
      sent: false,
      events: [],
      usedProxy: false,
      skippedReason: 'demo_mode',
    });
    expect(await trackBbsAction('push', 'ok')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(ANALYTICS_INSTALL_ID_KEY)).toBeNull();
  });

  it('does not mark proxy sticky when both primary and proxy fail offline', async () => {
    const fetchMock = mockFetch(async () => {
      throw new TypeError('Offline');
    });

    const t0 = Date.UTC(2026, 11, 27, 14, 0, 0);
    const ok = await trackBbsAction('push', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.4.6',
      now: t0,
    });
    expect(ok).toBe(false);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      UMAMI_PRIMARY_ENDPOINT,
      UMAMI_PROXY_ENDPOINT,
    ]);
    expect(isProxySticky(t0 + 1000)).toBe(false);

    // Once back online, primary is tried first again
    fetchMock.mockClear();
    fetchMock.mockImplementationOnce(async () => makeOkResponse('primary-ok'));
    const recovered = await trackBbsAction('push', 'ok', undefined, {
      platform: 'ios',
      appVersion: '0.4.6',
      now: t0 + 2000,
    });
    expect(recovered).toBe(true);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([UMAMI_PRIMARY_ENDPOINT]);
  });

  it('classifies not_authenticated and rate_limited accurately before auth_failed', () => {
    expect(classifyBbsError(new Error('請先登入 PTT 帳號'))).toBe('not_authenticated');
    expect(classifyBbsError(new Error('帳號已變更或已登出，已取消操作'))).toBe('not_authenticated');
    expect(classifyBbsError(new Error('not authenticated'))).toBe('not_authenticated');
    expect(classifyBbsError(new Error('此帳號登入太頻繁，請稍後再試'))).toBe('rate_limited');
    expect(classifyBbsError(new Error('登入失敗：PTT 防護系統暫停連線'))).toBe('rate_limited');
    expect(classifyBbsError(new Error('author mismatch'))).toBe('protocol_error');
    expect(classifyBbsError(new Error('authentication failed'))).toBe('auth_failed');
  });
});
