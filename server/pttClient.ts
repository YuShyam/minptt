import { isValidArticleId, isValidBoardName } from '../shared/aid.js';
import { LruTtlCache } from '../shared/ttlCache.js';
import {
  getBoardHotSearchQuery,
  prioritizeFavoriteBoards,
  rankHotArticles,
  selectHotScanBoards,
  type HotScanMode,
} from '../shared/hotRank.js';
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
} from '../shared/polling.js';
import { mergeBbsTailPushes } from '../shared/bbsTailPushes.js';
import type {
  ArticleDetail,
  ArticleSummary,
  BoardInfo,
  BoardPageResponse,
  HotArticlesMode,
  HotArticlesResponse,
  MediaItem,
  PushItem,
} from '../shared/types.js';
import { parseArticle, parseBoardPage, parseHotBoards, parsePushDelta } from './pttParser.js';

const PTT_BASE = 'https://www.ptt.cc';
const MAX_HTTP_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export function isAllowedPttUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'www.ptt.cc' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port
    );
  } catch {
    return false;
  }
}

const cache = new LruTtlCache<string, unknown>({ maxEntries: 200 });

function cacheGet<T>(key: string): T | null {
  const value = cache.get(key);
  return value === undefined ? null : (value as T);
}

async function readBoundedResponseText(
  res: Response,
  controller: AbortController,
  maxBytes = MAX_HTTP_BYTES,
): Promise<string> {
  const contentLength = Number(res.headers.get('content-length') || '');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    controller.abort();
    throw new Error('PTT 回應超過安全大小限制');
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('PTT 回應超過安全大小限制');
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        throw new Error('PTT 回應超過安全大小限制');
      }
      chunks.push(value);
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
  return new TextDecoder('utf-8').decode(merged);
}

interface ServerArticlePollingSession {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  lastModified: string | null;
  etag: string | null;
  authorId: string;
  hydratedDetail: ArticleDetail | null;
  updatedAt: number;
}

const serverPollingSessions = new Map<string, ServerArticlePollingSession>();
const MAX_SERVER_POLLING_SESSIONS = 200;
const SERVER_POLLING_SESSION_IDLE_TTL_MS = 20 * 60_000;

function getPollingSessionKey(board: string, articleId: string): string {
  return `${board.toLowerCase()}:${articleId}`;
}

function pruneServerPollingSessions(now = Date.now()): void {
  for (const [key, session] of serverPollingSessions) {
    if (now - session.updatedAt > SERVER_POLLING_SESSION_IDLE_TTL_MS) {
      serverPollingSessions.delete(key);
    }
  }
}

function getServerPollingSession(key: string): ServerArticlePollingSession | undefined {
  const session = serverPollingSessions.get(key);
  if (!session) return undefined;
  const now = Date.now();
  if (now - session.updatedAt > SERVER_POLLING_SESSION_IDLE_TTL_MS) {
    serverPollingSessions.delete(key);
    return undefined;
  }
  return session;
}

function setServerPollingSession(key: string, session: ServerArticlePollingSession): void {
  const now = Date.now();
  pruneServerPollingSessions(now);
  serverPollingSessions.delete(key);
  serverPollingSessions.set(key, session);
  while (serverPollingSessions.size > MAX_SERVER_POLLING_SESSIONS) {
    const oldest = serverPollingSessions.keys().next().value;
    if (!oldest) break;
    serverPollingSessions.delete(oldest);
  }
}

async function fetchPttHtml(
  path: string,
  over18: boolean,
  opts: {
    noCache?: boolean;
    noStore?: boolean;
    cacheBust?: boolean;
    timeoutMs?: number;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
): Promise<{ status: number; html: string; lastModified: string | null; etag: string | null }> {
  const {
    noCache = false,
    noStore = noCache,
    cacheBust = noCache,
    timeoutMs = 12_000,
    headers: extraHeaders,
    signal: externalSignal,
  } = opts;
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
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
  let currentUrl = `${PTT_BASE}${targetPath}`;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetch(currentUrl, {
      headers,
      redirect: 'manual',
      signal: controller.signal,
      ...(noStore ? { cache: 'no-store' as const } : {}),
    });

    let redirects = 0;
    while (isRedirectStatus(res.status)) {
      const location = res.headers.get('location');
      if (!location) break;
      if (++redirects > MAX_REDIRECTS) {
        await res.body?.cancel().catch(() => {});
        throw new Error('PTT 重新導向次數過多');
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        await res.body?.cancel().catch(() => {});
        throw new Error('PTT 重新導向網址無效');
      }
      if (!isAllowedPttUrl(nextUrl)) {
        await res.body?.cancel().catch(() => {});
        throw new Error('已封鎖導向至非 PTT 網域的重新導向');
      }
      await res.body?.cancel().catch(() => {});
      currentUrl = nextUrl;
      res = await fetch(currentUrl, {
        headers,
        redirect: 'manual',
        signal: controller.signal,
        ...(noStore ? { cache: 'no-store' as const } : {}),
      });
    }

    const html = await readBoundedResponseText(res, controller);
    return {
      status: res.status,
      html,
      lastModified: res.headers.get('last-modified'),
      etag: res.headers.get('etag'),
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchPollingDeltaPayload(
  pollUrl: string,
  size: number,
  sig: string,
  over18: boolean,
  longPollCacheKey?: string,
  signal?: AbortSignal,
): Promise<PollDeltaPayload | null> {
  const candidates = buildPollingDeltaCandidates(pollUrl, size, sig, longPollCacheKey);
  for (const deltaPath of candidates) {
    const pollRes = await fetchPttHtml(deltaPath, over18, {
      noCache: false,
      noStore: true,
      cacheBust: false,
      headers: { Accept: 'application/json, */*' },
      timeoutMs: 4_000,
      signal,
    });
    if (pollRes.status !== 200) continue;
    try {
      const parsed = JSON.parse(pollRes.html) as PollDeltaPayload;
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
 * www.ptt.cc serves article HTML with `Cache-Control: max-age=900s, public` and delivers
 * newly arrived pushes via `#article-polling` (`/v1/longpoll` + `/poll/...`).
 * Hydrating the delta ensures opened & refreshed articles reflect live pushes immediately.
 */
async function hydrateLiveArticlePushes(
  html: string,
  over18: boolean,
  timeoutMs = 2_500,
): Promise<{
  html: string;
  pollUrl: string | null;
  longPollUrl: string | null;
  offset: number;
  htmlOffset: number;
  lastModified: string | null;
  etag: string | null;
}> {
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
    const lpRes = await fetchPttHtml(meta.longPollUrl, over18, {
      noCache: false,
      noStore: true,
      cacheBust: false,
      headers: buildLongPollHeaders(),
      timeoutMs,
    });
    if (lpRes.status === 200) {
      lastModified = lpRes.lastModified;
      etag = lpRes.etag;
      const lp = JSON.parse(lpRes.html) as LongPollPayload;
      if (typeof lp.size === 'number' && lp.size > meta.offset && lp.sig) {
        const payload = await fetchPollingDeltaPayload(
          meta.pollUrl,
          lp.size,
          lp.sig,
          over18,
          lp.cacheKey,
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
  } catch {
    // Graceful fallback: keep static HTML snapshot when longpoll is dormant or times out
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

export async function getHotBoards(refresh = false): Promise<BoardInfo[]> {
  const cacheKey = 'hotboards';
  if (!refresh) {
    const cached = cacheGet<BoardInfo[]>(cacheKey);
    if (cached) return cached;
  }
  const { status, html } = await fetchPttHtml('/bbs/hotboards.html', true, { noCache: refresh });
  if (status >= 400) {
    throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
  }
  const boards = parseHotBoards(html);
  cache.set(cacheKey, boards, 30_000);
  return boards;
}

export async function getBoardArticles(options: {
  board: string;
  page?: number | null;
  query?: string | null;
  over18?: boolean;
  refresh?: boolean;
}): Promise<BoardPageResponse> {
  const { board, page = null, query = null, over18 = true, refresh = false } = options;
  if (!isValidBoardName(board)) {
    throw new Error('無效的看板名稱');
  }

  const trimmedQuery = query?.trim() || null;
  let path: string;
  if (trimmedQuery) {
    const params = new URLSearchParams({ q: trimmedQuery });
    if (page && page > 0) params.set('page', String(page));
    path = `/bbs/${encodeURIComponent(board)}/search?${params.toString()}`;
  } else if (page && page > 0) {
    path = `/bbs/${encodeURIComponent(board)}/index${page}.html`;
  } else {
    path = `/bbs/${encodeURIComponent(board)}/index.html`;
  }

  const cacheKey = `board:${path}:over18=${over18 ? 1 : 0}`;
  if (!refresh) {
    const cached = cacheGet<BoardPageResponse>(cacheKey);
    if (cached) return cached;
  }

  const { status, html } = await fetchPttHtml(path, over18, { noCache: refresh });
  if (status === 404) {
    throw new Error(`找不到看板「${board}」或該頁不存在`);
  }
  if (status >= 400) {
    throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
  }

  const data = parseBoardPage(html, board, trimmedQuery, page, over18);
  if (!data.requiresOver18) {
    cache.set(cacheKey, data, 10_000);
  }
  return data;
}

export async function getArticleDetail(options: {
  board: string;
  articleId: string;
  over18?: boolean;
  refresh?: boolean;
  expectedPushScore?: number;
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, refresh = false, expectedPushScore } = options;
  if (!isValidBoardName(board)) {
    throw new Error('無效的看板名稱');
  }
  const cleanId = articleId.replace(/\.html$/i, '').trim();
  if (!isValidArticleId(cleanId)) {
    throw new Error('無效的文章編號');
  }

  const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
  const cacheKey = `article:${path}:over18=${over18 ? 1 : 0}`;
  const sessionKey = getPollingSessionKey(board, cleanId);

  if (!refresh) {
    const cached = cacheGet<ArticleDetail>(cacheKey);
    if (cached && !isArticleLikelyStale(cached, expectedPushScore)) {
      return cached;
    }
  }

  const { status, html } = await fetchPttHtml(path, over18, { noCache: refresh });
  if (status === 404) {
    throw new Error('文章不存在或已被刪除');
  }
  if (status >= 400) {
    throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
  }

  const prevSession = getServerPollingSession(sessionKey);
  const preParsed = parseArticle(html, board, cleanId, over18);
  const needsInlineHydration =
    refresh || isArticleLikelyStale(preParsed, expectedPushScore);

  let detail = preParsed;
  if (!preParsed.requiresOver18) {
    let effectivePollUrl: string | null = null;
    let effectiveLongPollUrl: string | null = null;
    let effectiveOffset = 0;
    let htmlOffset = 0;
    let effectiveLastModified: string | null = null;
    let effectiveEtag: string | null = null;

    if (needsInlineHydration) {
      const hydrated = await hydrateLiveArticlePushes(html, over18, 2_500);
      detail =
        hydrated.html !== html ? parseArticle(hydrated.html, board, cleanId, over18) : preParsed;
      effectivePollUrl = hydrated.pollUrl;
      effectiveLongPollUrl = hydrated.longPollUrl;
      effectiveOffset = hydrated.offset;
      htmlOffset = hydrated.htmlOffset;
      effectiveLastModified = hydrated.lastModified;
      effectiveEtag = hydrated.etag;
    } else {
      const meta = extractArticlePollingMeta(html);
      if (meta) {
        effectivePollUrl = meta.pollUrl;
        effectiveLongPollUrl = meta.longPollUrl;
        effectiveOffset = meta.offset;
        htmlOffset = meta.offset;
      }
    }

    // Prevent push regression when PTT's static HTML is still 900s-stale and nchan's ~3m buffer expired
    if (
      prevSession &&
      prevSession.hydratedDetail &&
      htmlOffset <= prevSession.offset &&
      effectiveOffset < prevSession.offset &&
      prevSession.hydratedDetail.pushes.length > detail.pushes.length
    ) {
      const tailSlice = prevSession.hydratedDetail.pushes.slice(
        Math.max(0, detail.pushes.length - 20),
      );
      detail = mergeBbsTailPushes(detail, tailSlice).detail;
      effectivePollUrl = prevSession.pollUrl;
      effectiveOffset = prevSession.offset;
      effectiveLastModified = effectiveLastModified ?? prevSession.lastModified;
      effectiveEtag = effectiveEtag ?? prevSession.etag;
    }

    if (effectivePollUrl && effectiveLongPollUrl) {
      setServerPollingSession(sessionKey, {
        pollUrl: effectivePollUrl,
        longPollUrl: effectiveLongPollUrl,
        offset: effectiveOffset,
        lastModified: effectiveLastModified,
        etag: effectiveEtag,
        authorId: detail.authorId,
        hydratedDetail: detail,
        updatedAt: Date.now(),
      });
    }
    cache.set(cacheKey, detail, 15_000);
  }
  return detail;
}

export interface ServerPollArticleResult {
  status: 'updated' | 'idle' | 'timeout' | 'refetch';
  basePushCount?: number;
  pushes?: PushItem[];
  media?: MediaItem[];
  totalPushes?: number;
}

export async function pollArticlePushes(options: {
  board: string;
  articleId: string;
  over18?: boolean;
  longPoll?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ServerPollArticleResult> {
  const {
    board,
    articleId,
    over18 = true,
    longPoll = false,
    timeoutMs = longPoll ? 22_000 : 2_500,
    signal,
  } = options;
  if (!isValidBoardName(board)) {
    throw new Error('無效的看板名稱');
  }
  const cleanId = articleId.replace(/\.html$/i, '').trim();
  if (!isValidArticleId(cleanId)) {
    throw new Error('無效的文章編號');
  }

  const sessionKey = getPollingSessionKey(board, cleanId);
  let session = getServerPollingSession(sessionKey);
  if (!session) {
    await getArticleDetail({ board, articleId: cleanId, over18, refresh: false });
    session = getServerPollingSession(sessionKey);
    if (!session) {
      return { status: 'idle' };
    }
  }
  session.updatedAt = Date.now();

  const clampedTimeout = Math.max(1_000, Math.min(timeoutMs, 28_000));
  const useCursor = longPoll && Boolean(session.lastModified);
  let lpRes: { status: number; html: string; lastModified: string | null; etag: string | null };
  try {
    lpRes = await fetchPttHtml(session.longPollUrl, over18, {
      noCache: false,
      noStore: true,
      cacheBust: false,
      headers: buildLongPollHeaders(
        useCursor ? { lastModified: session.lastModified, etag: session.etag } : undefined,
      ),
      timeoutMs: clampedTimeout,
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    return { status: 'timeout' };
  }

  if (serverPollingSessions.get(sessionKey) !== session) {
    return { status: 'idle' };
  }

  if (lpRes.status === 400 && useCursor) {
    session.lastModified = null;
    session.etag = null;
    return { status: 'idle' };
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
    lp = JSON.parse(lpRes.html) as LongPollPayload;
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

  const payload = await fetchPollingDeltaPayload(
    session.pollUrl,
    lp.size,
    lp.sig,
    over18,
    lp.cacheKey,
    signal,
  );
  // Guard against concurrent pollArticlePushes calls (e.g. multiple tabs) or session replacement
  if (
    serverPollingSessions.get(sessionKey) !== session ||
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
  const { pushes, media } = parsePushDelta(
    contentHtml,
    session.authorId,
    basePushCount,
    existingMediaUrls,
    prevDetail?.media.length ?? 0,
  );
  if (pushes.length === 0) {
    return { status: 'idle' };
  }

  if (prevDetail) {
    const updatedDetail = appendPushesToArticleDetail(prevDetail, pushes, media);
    session.hydratedDetail = updatedDetail;
    const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
    cache.set(`article:${path}:over18=${over18 ? 1 : 0}`, updatedDetail, 15_000);
  }

  return {
    status: 'updated',
    basePushCount,
    pushes,
    media,
    totalPushes: basePushCount + pushes.length,
  };
}

const HOT_ARTICLES_TTL_MS = 180_000;
const HOT_CONCURRENCY = 6;

export async function getHotArticles(options: {
  mode: HotScanMode;
  favorites?: string[];
  over18?: boolean;
  refresh?: boolean;
}): Promise<HotArticlesResponse> {
  const { mode, favorites = [], over18 = true, refresh = false } = options;
  const responseMode: HotArticlesMode = mode === 'favorites' ? 'favorites' : 'all';

  let hotBoards: BoardInfo[] = [];
  try {
    hotBoards = await getHotBoards(false);
  } catch {
    hotBoards = [];
  }

  const cleanFavs = prioritizeFavoriteBoards(favorites, hotBoards).slice(0, 20);
  const favKey =
    mode === 'favorites' || mode === 'unified'
      ? cleanFavs.map((f) => f.toLowerCase()).sort().join(',')
      : '';
  const cacheKey = `hot-articles:${mode}:over18=${over18 ? 1 : 0}:fav=${favKey}`;

  if (!refresh) {
    const cached = cacheGet<HotArticlesResponse>(cacheKey);
    if (cached) return cached;
  }

  const targetBoards = selectHotScanBoards({ mode, hotBoards, favorites: cleanFavs });
  if (targetBoards.length === 0) {
    return {
      mode: responseMode,
      articles: [],
      scannedBoards: [],
      skippedOver18Boards: [],
      failedBoards: [],
      updatedAt: Date.now(),
    };
  }

  const boardNuserMap = new Map<string, number>();
  for (const b of hotBoards) {
    boardNuserMap.set(b.name.toLowerCase(), b.nuser);
  }
  const favoriteSet = new Set(cleanFavs.map((f) => f.toLowerCase()));

  const collected: ArticleSummary[] = [];
  const scannedBoards: string[] = [];
  const skippedOver18Boards: string[] = [];
  const failedBoards: string[] = [];

  for (let i = 0; i < targetBoards.length; i += HOT_CONCURRENCY) {
    const batch = targetBoards.slice(i, i + HOT_CONCURRENCY);
    await Promise.all(
      batch.map(async (board) => {
        try {
          const isFav = favoriteSet.has(board.toLowerCase());
          const query = getBoardHotSearchQuery(board, boardNuserMap, isFav);
          const page = await getBoardArticles({
            board,
            query,
            over18,
            refresh,
          });
          if (page.requiresOver18) {
            skippedOver18Boards.push(board);
            return;
          }
          scannedBoards.push(board);
          collected.push(...page.articles);
        } catch {
          failedBoards.push(board);
        }
      }),
    );
  }

  if (scannedBoards.length === 0 && skippedOver18Boards.length === 0 && failedBoards.length > 0) {
    throw new Error('無法連線至 PTT 彙整熱門文章，請稍後重試');
  }

  const result: HotArticlesResponse = {
    mode: responseMode,
    articles: rankHotArticles(collected, {
      mode,
      boardNuserMap,
      favoriteBoards: cleanFavs,
    }),
    scannedBoards,
    skippedOver18Boards,
    failedBoards,
    updatedAt: Date.now(),
  };

  cache.set(cacheKey, result, HOT_ARTICLES_TTL_MS);
  return result;
}
