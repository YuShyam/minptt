import type {
  ArticleDetail,
  BoardInfo,
  BoardPageResponse,
  MediaItem,
  PushItem,
} from '../../shared/types';
import { isValidArticleId, isValidBoardName } from '../../shared/aid';
import { LruTtlCache } from '../../shared/ttlCache';
import {
  appendCacheBuster,
  appendPushesToArticleDetail,
  buildLongPollHeaders,
  buildPollingDeltaCandidates,
  buildRefollowPollUrl,
  extractArticlePollingMeta,
  isArticleLikelyStale,
  isSafePttRelativePath,
  shouldReloadArticleOnPollDelta,
  splicePollingContentHtml,
  type LongPollPayload,
  type PollDeltaPayload,
} from '../../shared/polling';
import { mergeBbsTailPushes } from '../../shared/bbsTailPushes';
import { isNativeApp, PttNative } from '../native/pttNative';
import { isDemoMode } from '../lib/demoMode';
import {
  getDemoArticleDetail,
  getDemoArticlePreviewDetail,
  getDemoBoardPage,
  getDemoHotBoards,
} from '../lib/demoSnapshot';
import {
  parseArticleDom,
  parseBoardPageDom,
  parseHotBoardsDom,
  parsePushDeltaDom,
} from '../lib/pttHtmlParser';
import { fetchJson, isAbortError, raceWithSignal, throwIfAborted } from './http';

export { extractArticlePollingMeta, splicePollingContentHtml };

export {
  fetchHotArticles,
  fetchMissingFavoriteHotBoards,
  getStaleHotArticles,
} from './hotFeed';

const PTT_BASE = 'https://www.ptt.cc';
const NATIVE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MinPtt';
const SWR_HOT_BOARDS_KEY = 'minptt_swr_hotboards_v1';
const SWR_MAX_AGE_MS = 24 * 60 * 60_000;

function swrRead<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.data) return null;
    if (Date.now() - parsed.savedAt > SWR_MAX_AGE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function swrWrite<T>(key: string, data: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // Ignore quota errors
  }
}

export function getStaleHotBoards(): BoardInfo[] {
  if (!isNativeApp() && isDemoMode()) return [];
  return swrRead<BoardInfo[]>(SWR_HOT_BOARDS_KEY) ?? [];
}

interface NativeArticlePollingSession {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  lastModified: string | null;
  etag: string | null;
  authorId: string;
  hydratedDetail: ArticleDetail | null;
  updatedAt: number;
}

const nativeCache = new LruTtlCache<string, unknown>({ maxEntries: 120 });
const nativeCacheKeys = new Set<string>();
const nativePollingSessions = new Map<string, NativeArticlePollingSession>();
const MAX_NATIVE_POLLING_SESSIONS = 120;
const NATIVE_POLLING_SESSION_IDLE_TTL_MS = 20 * 60_000;

function getNativePollingKey(board: string, cleanId: string): string {
  return `${board.toLowerCase()}:${cleanId}`;
}

function pruneNativePollingSessions(now = Date.now()): void {
  for (const [key, session] of nativePollingSessions) {
    if (now - session.updatedAt > NATIVE_POLLING_SESSION_IDLE_TTL_MS) {
      nativePollingSessions.delete(key);
    }
  }
}

function getNativePollingSession(key: string): NativeArticlePollingSession | undefined {
  const session = nativePollingSessions.get(key);
  if (!session) return undefined;
  const now = Date.now();
  if (now - session.updatedAt > NATIVE_POLLING_SESSION_IDLE_TTL_MS) {
    nativePollingSessions.delete(key);
    return undefined;
  }
  return session;
}

function setNativePollingSession(key: string, session: NativeArticlePollingSession): void {
  const now = Date.now();
  pruneNativePollingSessions(now);
  nativePollingSessions.delete(key);
  nativePollingSessions.set(key, session);
  while (nativePollingSessions.size > MAX_NATIVE_POLLING_SESSIONS) {
    const oldest = nativePollingSessions.keys().next().value;
    if (!oldest) break;
    nativePollingSessions.delete(oldest);
  }
}

export function clearPttApiCacheForTests(): void {
  nativeCache.clear();
  nativeCacheKeys.clear();
  nativePollingSessions.clear();
  inflightHotBoards = null;
}

/**
 * Evicts cached native board pages (index and search) matching `board` and, when
 * `articleId` is provided, the cached article entry and active polling session.
 * Matching is case-insensitive on both `board` and `articleId`.
 */
export function invalidateArticleCache(board: string, articleId?: string): void {
  const trimmedBoard = board.trim();
  if (!trimmedBoard) return;

  const encodedBoardLower = encodeURIComponent(trimmedBoard).toLowerCase();
  const boardIndexPrefix = `native:board:/bbs/${encodedBoardLower}/index`;
  const boardSearchPrefix = `native:board:/bbs/${encodedBoardLower}/search`;

  const cleanId = articleId?.replace(/\.html$/i, '').trim() || '';
  const encodedIdLower = cleanId ? encodeURIComponent(cleanId).toLowerCase() : '';
  const articlePrefix = encodedIdLower
    ? `native:article:/bbs/${encodedBoardLower}/${encodedIdLower}.html`
    : '';

  for (const key of Array.from(nativeCacheKeys)) {
    const keyLower = key.toLowerCase();
    const matchesBoard =
      keyLower.startsWith(boardIndexPrefix) || keyLower.startsWith(boardSearchPrefix);
    const matchesArticle =
      Boolean(articlePrefix) &&
      (keyLower === articlePrefix || keyLower.startsWith(`${articlePrefix}:`));
    if (matchesBoard || matchesArticle) {
      nativeCache.delete(key);
      nativeCacheKeys.delete(key);
    }
  }

  if (cleanId) {
    const targetSessionLower = `${trimmedBoard.toLowerCase()}:${cleanId.toLowerCase()}`;
    for (const sessionKey of Array.from(nativePollingSessions.keys())) {
      if (sessionKey.toLowerCase() === targetSessionLower) {
        nativePollingSessions.delete(sessionKey);
      }
    }
  }
}

function cacheGet<T>(key: string): T | null {
  const value = nativeCache.get(key);
  if (value === undefined) {
    nativeCacheKeys.delete(key);
    return null;
  }
  return value as T;
}

function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  nativeCache.set(key, value, ttlMs);
  nativeCacheKeys.add(key);
  if (nativeCacheKeys.size > nativeCache.size + 32) {
    for (const tracked of nativeCacheKeys) {
      if (!nativeCache.has(tracked)) {
        nativeCacheKeys.delete(tracked);
      }
    }
  }
}

function countArticleInlineReplies(detail: ArticleDetail): number {
  let total = 0;
  for (const p of detail.pushes) {
    if (p.inlineReplies?.length) {
      total += p.inlineReplies.length;
    }
  }
  return total;
}

function isArticleDetailAtLeastAsFresh(
  candidate: ArticleDetail,
  cached: ArticleDetail | null | undefined,
): boolean {
  if (!cached) return true;
  if (candidate.pushes.length > cached.pushes.length) return true;
  if (candidate.pushes.length < cached.pushes.length) return false;
  return countArticleInlineReplies(candidate) >= countArticleInlineReplies(cached);
}

function stripOptimisticFromDetail(detail: ArticleDetail): ArticleDetail {
  if (!detail.pushes.some((p) => p.isOptimistic)) return detail;
  let remPush = 0;
  let remBoo = 0;
  let remArrow = 0;
  const pushes: PushItem[] = [];
  for (const p of detail.pushes) {
    if (p.isOptimistic) {
      if (p.tag === '推') remPush++;
      else if (p.tag === '噓') remBoo++;
      else remArrow++;
    } else {
      pushes.push(p);
    }
  }
  const removed = detail.pushes.length - pushes.length;
  return {
    ...detail,
    pushes,
    stats: {
      total: Math.max(0, detail.stats.total - removed),
      push: Math.max(0, detail.stats.push - remPush),
      boo: Math.max(0, detail.stats.boo - remBoo),
      arrow: Math.max(0, detail.stats.arrow - remArrow),
      score: detail.stats.score - remPush + remBoo,
    },
  };
}

/**
 * Syncs locally merged pushes/inline replies (e.g. from BBS tail sync) into
 * the 15s native article cache and active polling session snapshot so reopening
 * within 15s or refreshing stale HTML does not regress newly synced pushes.
 */
export function syncCachedArticleDetail(detail: ArticleDetail, over18: boolean): void {
  const cleanDetail = stripOptimisticFromDetail(detail);
  const cleanId = cleanDetail.id.replace(/\.html$/i, '').trim();
  if (!isValidBoardName(cleanDetail.board) || !isValidArticleId(cleanId)) return;

  const path = `/bbs/${encodeURIComponent(cleanDetail.board)}/${encodeURIComponent(cleanId)}.html`;
  const key = `native:article:${path}:over18=${over18 ? 1 : 0}`;
  const existingCached = cacheGet<ArticleDetail>(key);
  if (isArticleDetailAtLeastAsFresh(cleanDetail, existingCached)) {
    cacheSet(key, cleanDetail, 15_000);
  }

  const sessionKey = getNativePollingKey(cleanDetail.board, cleanId);
  const session = getNativePollingSession(sessionKey);
  if (session && isArticleDetailAtLeastAsFresh(cleanDetail, session.hydratedDetail)) {
    session.hydratedDetail = cleanDetail;
    session.updatedAt = Date.now();
  }
}

async function nativeFetchHtml(
  path: string,
  over18: boolean,
  opts: {
    maxBytes?: number;
    noCache?: boolean;
    cacheBust?: boolean;
    headers?: Record<string, string>;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ status: number; body: string; lastModified: string | null; etag: string | null }> {
  const {
    maxBytes,
    noCache = false,
    cacheBust = noCache,
    headers: extraHeaders,
    timeoutMs = 12_000,
    signal,
  } = opts;
  throwIfAborted(signal);
  const headers: Record<string, string> = {
    'User-Agent': NATIVE_UA,
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
    ...extraHeaders,
  };
  if (over18) {
    headers.Cookie = 'over18=1';
  }
  if (noCache) {
    headers['Cache-Control'] = 'no-cache';
    headers.Pragma = 'no-cache';
  }
  const targetPath = cacheBust ? appendCacheBuster(path) : path;
  const res = await raceWithSignal(
    PttNative.httpGet({
      url: `${PTT_BASE}${targetPath}`,
      headers,
      timeoutMs,
      ...(maxBytes ? { maxBytes } : {}),
    }),
    signal,
  );
  throwIfAborted(signal);
  return {
    status: res.status,
    body: res.body,
    lastModified: res.lastModified ?? null,
    etag: res.etag ?? null,
  };
}

async function fetchNativePollingDeltaPayload(
  pollUrl: string,
  size: number,
  sig: string,
  over18: boolean,
  longPollCacheKey?: string,
  signal?: AbortSignal,
): Promise<PollDeltaPayload | null> {
  const candidates = buildPollingDeltaCandidates(pollUrl, size, sig, longPollCacheKey);
  for (const deltaPath of candidates) {
    const pollRes = await nativeFetchHtml(deltaPath, over18, {
      noCache: false,
      cacheBust: false,
      headers: { Accept: 'application/json, */*' },
      timeoutMs: 4_000,
      signal,
    });
    if (pollRes.status !== 200) continue;
    try {
      const parsed = JSON.parse(pollRes.body) as PollDeltaPayload;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Hydrate trailing real-time pushes via PTT's `#article-polling` endpoints
 * (`/v1/longpoll` + `/poll/...`) so opened & refreshed articles bypass www.ptt.cc's 900s static HTML cache.
 */
async function hydrateNativeArticlePushes(
  html: string,
  over18: boolean,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{
  html: string;
  pollUrl: string | null;
  longPollUrl: string | null;
  offset: number;
  htmlOffset: number;
  lastModified: string | null;
  etag: string | null;
}> {
  const { timeoutMs = 2_500, signal } = opts;
  const meta = extractArticlePollingMeta(html);
  if (!meta) {
    return {
      html,
      pollUrl: null,
      longPollUrl: null,
      offset: 0,
      htmlOffset: 0,
      lastModified: null,
      etag: null,
    };
  }

  let nextPollUrl = meta.pollUrl;
  let nextOffset = meta.offset;
  let lastModified: string | null = null;
  let etag: string | null = null;

  try {
    const lpRes = await nativeFetchHtml(meta.longPollUrl, over18, {
      noCache: false,
      cacheBust: false,
      headers: buildLongPollHeaders(),
      timeoutMs,
      signal,
    });
    if (lpRes.status === 200) {
      lastModified = lpRes.lastModified;
      etag = lpRes.etag;
      const lp = JSON.parse(lpRes.body) as LongPollPayload;
      if (typeof lp.size === 'number' && lp.size > meta.offset && lp.sig) {
        const payload = await fetchNativePollingDeltaPayload(
          meta.pollUrl,
          lp.size,
          lp.sig,
          over18,
          lp.cacheKey,
          signal,
        );
        if (payload?.success && typeof payload.contentHtml === 'string' && payload.contentHtml.trim()) {
          if (payload.pollUrl && isSafePttRelativePath(payload.pollUrl)) {
            nextPollUrl = payload.pollUrl;
          }
          nextOffset = lp.size;
          return {
            html: splicePollingContentHtml(html, meta.tagStart, payload.contentHtml),
            pollUrl: nextPollUrl,
            longPollUrl: meta.longPollUrl,
            offset: nextOffset,
            htmlOffset: meta.offset,
            lastModified,
            etag,
          };
        }
      }
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    // Graceful fallback: return static HTML if longpoll is dormant or times out
  }

  return {
    html,
    pollUrl: nextPollUrl,
    longPollUrl: meta.longPollUrl,
    offset: nextOffset,
    htmlOffset: meta.offset,
    lastModified,
    etag,
  };
}

let inflightHotBoards: Promise<BoardInfo[]> | null = null;

export async function fetchHotBoards(refresh = false, signal?: AbortSignal): Promise<BoardInfo[]> {
  throwIfAborted(signal);
  if (!isNativeApp() && isDemoMode()) {
    return getDemoHotBoards();
  }

  if (isNativeApp()) {
    const key = 'native:hotboards';
    if (!refresh) {
      const cached = cacheGet<BoardInfo[]>(key);
      if (cached) return cached;
      if (inflightHotBoards) return raceWithSignal(inflightHotBoards, signal);
    }
    const req = (async () => {
      const { status, body } = await nativeFetchHtml('/bbs/hotboards.html', true, {
        noCache: refresh,
        signal: refresh ? signal : undefined,
      });
      if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
      const boards = parseHotBoardsDom(body);
      cacheSet(key, boards, 30_000);
      if (boards.length > 0) swrWrite(SWR_HOT_BOARDS_KEY, boards);
      return boards;
    })();
    if (!refresh) {
      const tracked = req.finally(() => {
        if (inflightHotBoards === tracked) inflightHotBoards = null;
      });
      inflightHotBoards = tracked;
      return raceWithSignal(tracked, signal);
    }
    return raceWithSignal(req, signal);
  }

  const qs = refresh ? `?refresh=1&_t=${Date.now()}` : '';
  const data = await fetchJson<{ boards: BoardInfo[] }>(`/api/boards/hot${qs}`, refresh, signal);
  if (data.boards.length > 0) swrWrite(SWR_HOT_BOARDS_KEY, data.boards);
  return data.boards;
}

export async function fetchBoardPage(params: {
  board: string;
  page?: number | null;
  query?: string | null;
  over18?: boolean;
  refresh?: boolean;
  signal?: AbortSignal;
}): Promise<BoardPageResponse> {
  const { board, page = null, query = null, over18 = true, refresh = false, signal } = params;
  throwIfAborted(signal);

  if (!isNativeApp() && isDemoMode()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    return getDemoBoardPage({ board, page, query });
  }

  if (isNativeApp()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const trimmedQuery = query?.trim() || null;
    let path: string;
    if (trimmedQuery) {
      const qs = new URLSearchParams({ q: trimmedQuery });
      if (page && page > 0) qs.set('page', String(page));
      path = `/bbs/${encodeURIComponent(board)}/search?${qs.toString()}`;
    } else if (page && page > 0) {
      path = `/bbs/${encodeURIComponent(board)}/index${page}.html`;
    } else {
      path = `/bbs/${encodeURIComponent(board)}/index.html`;
    }

    const key = `native:board:${path}:over18=${over18 ? 1 : 0}`;
    if (!refresh) {
      const cached = cacheGet<BoardPageResponse>(key);
      if (cached) return cached;
    }
    const { status, body } = await nativeFetchHtml(path, over18, { noCache: refresh, signal });
    if (status === 404) throw new Error(`找不到看板「${board}」或該頁不存在`);
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
    const data = parseBoardPageDom(body, board, trimmedQuery, page, over18);
    if (!data.requiresOver18) cacheSet(key, data, 10_000);
    return data;
  }

  const qs = new URLSearchParams();
  if (page && page > 0) qs.set('page', String(page));
  if (query && query.trim()) qs.set('q', query.trim());
  qs.set('over18', over18 ? '1' : '0');
  if (refresh) {
    qs.set('refresh', '1');
    qs.set('_t', String(Date.now()));
  }

  return fetchJson<BoardPageResponse>(
    `/api/boards/${encodeURIComponent(board)}/articles?${qs.toString()}`,
    refresh,
    signal,
  );
}

export async function fetchArticleDetail(params: {
  board: string;
  articleId: string;
  over18?: boolean;
  refresh?: boolean;
  expectedPushScore?: number;
  signal?: AbortSignal;
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, refresh = false, expectedPushScore, signal } = params;
  throwIfAborted(signal);

  if (!isNativeApp() && isDemoMode()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const cleanId = articleId.replace(/\.html$/i, '').trim();
    if (!isValidArticleId(cleanId)) throw new Error('無效的文章編號');
    return getDemoArticleDetail({ board, articleId: cleanId });
  }

  if (isNativeApp()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const cleanId = articleId.replace(/\.html$/i, '').trim();
    if (!isValidArticleId(cleanId)) throw new Error('無效的文章編號');

    const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
    const key = `native:article:${path}:over18=${over18 ? 1 : 0}`;
    const sessionKey = getNativePollingKey(board, cleanId);
    if (!refresh) {
      const cached = cacheGet<ArticleDetail>(key);
      if (cached && !isArticleLikelyStale(cached, expectedPushScore)) {
        return cached;
      }
    }
    const { status, body } = await nativeFetchHtml(path, over18, { noCache: refresh, signal });
    if (status === 404) throw new Error('文章不存在或已被刪除');
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);

    const prevSession = getNativePollingSession(sessionKey);
    const preParsed = parseArticleDom(body, board, cleanId, over18);
    if (preParsed.requiresOver18) {
      return preParsed;
    }

    const needsInlineHydration =
      refresh || isArticleLikelyStale(preParsed, expectedPushScore);

    let detail = preParsed;
    let pollUrl: string | null = null;
    let longPollUrl: string | null = null;
    let offset = 0;
    let htmlOffset = 0;
    let lastModified: string | null = null;
    let etag: string | null = null;

    if (needsInlineHydration) {
      const hydrated = await hydrateNativeArticlePushes(body, over18, {
        timeoutMs: 2_500,
        signal,
      });
      detail =
        hydrated.html !== body ? parseArticleDom(hydrated.html, board, cleanId, over18) : preParsed;
      pollUrl = hydrated.pollUrl;
      longPollUrl = hydrated.longPollUrl;
      offset = hydrated.offset;
      htmlOffset = hydrated.htmlOffset;
      lastModified = hydrated.lastModified;
      etag = hydrated.etag;
    } else {
      const meta = extractArticlePollingMeta(body);
      if (meta) {
        pollUrl = meta.pollUrl;
        longPollUrl = meta.longPollUrl;
        offset = meta.offset;
        htmlOffset = meta.offset;
      }
    }

    // Prevent push regression when PTT's static HTML is still 900s-stale and nchan's ~3m buffer expired
    if (
      prevSession &&
      prevSession.hydratedDetail &&
      htmlOffset <= prevSession.offset &&
      offset < prevSession.offset &&
      prevSession.hydratedDetail.pushes.length > detail.pushes.length
    ) {
      const tailSlice = prevSession.hydratedDetail.pushes.slice(
        Math.max(0, detail.pushes.length - 20),
      );
      detail = mergeBbsTailPushes(detail, tailSlice).detail;
      pollUrl = prevSession.pollUrl;
      offset = prevSession.offset;
      lastModified = lastModified ?? prevSession.lastModified;
      etag = etag ?? prevSession.etag;
    }

    if (pollUrl && longPollUrl) {
      setNativePollingSession(sessionKey, {
        pollUrl,
        longPollUrl,
        offset,
        lastModified,
        etag,
        authorId: detail.authorId,
        hydratedDetail: detail,
        updatedAt: Date.now(),
      });
    }

    cacheSet(key, detail, 15_000);
    return detail;
  }

  const qs = new URLSearchParams();
  qs.set('over18', over18 ? '1' : '0');
  if (expectedPushScore !== undefined && Number.isFinite(expectedPushScore) && expectedPushScore !== 0) {
    qs.set('expectedPushScore', String(expectedPushScore));
  }
  if (refresh) {
    qs.set('refresh', '1');
    qs.set('_t', String(Date.now()));
  }

  return fetchJson<ArticleDetail>(
    `/api/boards/${encodeURIComponent(board)}/articles/${encodeURIComponent(articleId)}?${qs.toString()}`,
    refresh,
    signal,
  );
}

export interface PollArticlePushesResult {
  status: 'updated' | 'idle' | 'timeout' | 'refetch' | 'error';
  basePushCount?: number;
  pushes?: PushItem[];
  media?: MediaItem[];
  totalPushes?: number;
}

function isLikelyTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /timeout|timed out|逾時|aborted/i.test(msg);
}

/**
 * Performs a single incremental push-poll cycle using PTT's `#article-polling` protocol
 * (`/v1/longpoll` + `/poll/...`).
 * - `longPoll: false`: fast background check for recent trailing pushes immediately after article open.
 * - `longPoll: true`: true `bbs.js` long-poll using `If-Modified-Since` + `If-None-Match` that wakes
 *   within ~300ms whenever a new push lands on PTT without re-downloading the article HTML.
 */
export async function pollArticlePushesOnce(params: {
  board: string;
  articleId: string;
  over18?: boolean;
  longPoll?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<PollArticlePushesResult> {
  const {
    board,
    articleId,
    over18 = true,
    longPoll = false,
    timeoutMs = longPoll ? 22_000 : 2_500,
    signal,
  } = params;
  throwIfAborted(signal);

  if (!isNativeApp() && isDemoMode()) {
    return { status: 'idle' };
  }

  if (!isValidBoardName(board)) return { status: 'idle' };
  const cleanId = articleId.replace(/\.html$/i, '').trim();
  if (!isValidArticleId(cleanId)) return { status: 'idle' };

  if (isNativeApp()) {
    const sessionKey = getNativePollingKey(board, cleanId);
    const session = getNativePollingSession(sessionKey);
    if (!session) {
      return { status: 'idle' };
    }
    session.updatedAt = Date.now();

    const useCursor = longPoll && Boolean(session.lastModified);
    let lpRes: { status: number; body: string; lastModified: string | null; etag: string | null };
    try {
      lpRes = await nativeFetchHtml(session.longPollUrl, over18, {
        noCache: false,
        cacheBust: false,
        headers: buildLongPollHeaders(
          useCursor ? { lastModified: session.lastModified, etag: session.etag } : undefined,
        ),
        timeoutMs,
        signal,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      return isLikelyTimeoutError(err) ? { status: 'timeout' } : { status: 'error' };
    }

    if (nativePollingSessions.get(sessionKey) !== session) {
      return { status: 'idle' };
    }

    if (lpRes.status === 400 && useCursor) {
      session.lastModified = null;
      session.etag = null;
      return { status: 'idle' };
    }
    if (lpRes.status >= 500) {
      return { status: 'error' };
    }
    if (lpRes.status !== 200) {
      return { status: 'idle' };
    }

    if (lpRes.lastModified) {
      session.lastModified = lpRes.lastModified;
      session.etag = lpRes.etag;
    }

    let lp: LongPollPayload;
    try {
      lp = JSON.parse(lpRes.body) as LongPollPayload;
    } catch {
      return { status: 'idle' };
    }

    const pollStartOffset = session.offset;
    if (typeof lp.size !== 'number') {
      return { status: 'idle' };
    }
    if (shouldReloadArticleOnPollDelta(null, pollStartOffset, lp.size)) {
      if (lp.sig && lp.cacheKey) {
        const refollow = buildRefollowPollUrl(session.pollUrl, lp.size, lp.sig, lp.cacheKey);
        if (refollow) {
          session.pollUrl = refollow;
          session.offset = lp.size;
        }
      }
      return { status: 'refetch' };
    }
    if (lp.size <= pollStartOffset || !lp.sig) {
      return { status: 'idle' };
    }

    let payload: PollDeltaPayload | null;
    try {
      payload = await fetchNativePollingDeltaPayload(
        session.pollUrl,
        lp.size,
        lp.sig,
        over18,
        lp.cacheKey,
        signal,
      );
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      return isLikelyTimeoutError(err) ? { status: 'timeout' } : { status: 'error' };
    }

    // Guard against concurrent pollArticlePushesOnce calls or article reload replacing the session
    if (
      nativePollingSessions.get(sessionKey) !== session ||
      lp.size <= session.offset ||
      session.offset !== pollStartOffset
    ) {
      return { status: 'idle' };
    }

    if (!payload) {
      return { status: 'idle' };
    }
    if (payload.success === false) {
      if (lp.cacheKey) {
        const refollow = buildRefollowPollUrl(session.pollUrl, lp.size, lp.sig, lp.cacheKey);
        if (refollow) {
          session.pollUrl = refollow;
          session.offset = lp.size;
        }
      }
      return { status: 'refetch' };
    }

    if (payload.pollUrl && isSafePttRelativePath(payload.pollUrl)) {
      session.pollUrl = payload.pollUrl;
    }
    session.offset = lp.size;
    session.updatedAt = Date.now();

    const contentHtml = typeof payload.contentHtml === 'string' ? payload.contentHtml : '';
    if (!contentHtml.trim()) {
      return { status: 'idle' };
    }

    const prevDetail = session.hydratedDetail;
    const basePushCount = prevDetail?.pushes.length ?? 0;
    const existingMediaUrls = new Set(prevDetail?.media.map((m) => m.url) ?? []);
    const { pushes, media } = parsePushDeltaDom(
      contentHtml,
      session.authorId,
      basePushCount,
      existingMediaUrls,
      prevDetail?.media.length ?? 0,
    );
    if (pushes.length === 0) {
      return { status: 'idle' };
    }

    let addedPushes = pushes;
    let addedMedia = media;
    let totalPushes = basePushCount + pushes.length;

    if (prevDetail) {
      let updatedDetail: ArticleDetail;
      let updatedInlineReplies = 0;
      if (prevDetail.pushes.length > 0) {
        const merged = mergeBbsTailPushes(prevDetail, pushes);
        updatedDetail = merged.detail;
        updatedInlineReplies = merged.updatedInlineReplies;
        addedPushes = merged.addedCount > 0 ? updatedDetail.pushes.slice(basePushCount) : [];
        addedMedia = updatedDetail.media.slice(prevDetail.media.length);
      } else {
        updatedDetail = appendPushesToArticleDetail(prevDetail, pushes, media);
        addedPushes = updatedDetail.pushes.slice(basePushCount);
        addedMedia = updatedDetail.media.slice(prevDetail.media.length);
      }
      session.hydratedDetail = updatedDetail;
      const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
      cacheSet(`native:article:${path}:over18=${over18 ? 1 : 0}`, updatedDetail, 15_000);
      totalPushes = updatedDetail.pushes.length;
      if (addedPushes.length === 0) {
        return updatedInlineReplies > 0 ? { status: 'refetch' } : { status: 'idle' };
      }
    }

    return {
      status: 'updated',
      basePushCount,
      pushes: addedPushes,
      media: addedMedia,
      totalPushes,
    };
  }

  const qs = new URLSearchParams();
  qs.set('over18', over18 ? '1' : '0');
  if (longPoll) qs.set('long', '1');
  qs.set('waitMs', String(Math.max(1_000, Math.min(timeoutMs, 28_000))));
  try {
    return await fetchJson<PollArticlePushesResult>(
      `/api/boards/${encodeURIComponent(board)}/articles/${encodeURIComponent(cleanId)}/poll?${qs.toString()}`,
      true,
      signal,
    );
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw err;
    return isLikelyTimeoutError(err) ? { status: 'timeout' } : { status: 'error' };
  }
}

/**
 * Bandwidth-saving preview fetch for Hot Articles thumbnails:
 * On native Android/iOS, caps the HTTP response stream to 48 KB (article body always
 * lives in the leading chunk, skipping hundreds of KB of trailing pushes).
 */
export async function fetchArticlePreviewDetail(params: {
  board: string;
  articleId: string;
  over18?: boolean;
  signal?: AbortSignal;
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, signal } = params;
  throwIfAborted(signal);
  if (!isNativeApp() && isDemoMode()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const cleanId = articleId.replace(/\.html$/i, '').trim();
    if (!isValidArticleId(cleanId)) throw new Error('無效的文章編號');
    return getDemoArticlePreviewDetail({ board, articleId: cleanId });
  }
  if (isNativeApp()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const cleanId = articleId.replace(/\.html$/i, '').trim();
    if (!isValidArticleId(cleanId)) throw new Error('無效的文章編號');

    const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
    const fullCached = cacheGet<ArticleDetail>(`native:article:${path}:over18=${over18 ? 1 : 0}`);
    if (fullCached) return fullCached;

    const { status, body } = await nativeFetchHtml(path, over18, { maxBytes: 49_152, signal });
    if (status >= 400) throw new Error(`HTTP ${status}`);
    return parseArticleDom(body, board, cleanId, over18);
  }
  return fetchArticleDetail({ board, articleId, over18, signal });
}
