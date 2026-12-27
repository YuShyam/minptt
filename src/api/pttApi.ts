import type {
  ArticleDetail,
  BoardInfo,
  BoardPageResponse,
} from '../../shared/types';
import { isValidArticleId, isValidBoardName } from '../../shared/aid';
import {
  appendCacheBuster,
  buildPollingDeltaPath,
  extractArticlePollingMeta,
  splicePollingContentHtml,
} from '../../shared/polling';
import { isNativeApp, PttNative } from '../native/pttNative';
import { isDemoMode } from '../lib/demoMode';
import {
  getDemoArticleDetail,
  getDemoArticlePreviewDetail,
  getDemoBoardPage,
  getDemoHotBoards,
} from '../lib/demoSnapshot';
import { parseArticleDom, parseBoardPageDom, parseHotBoardsDom } from '../lib/pttHtmlParser';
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

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const nativeCache = new Map<string, CacheEntry<unknown>>();

export function clearPttApiCacheForTests(): void {
  nativeCache.clear();
  inflightHotBoards = null;
}

function cacheGet<T>(key: string): T | null {
  const entry = nativeCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    nativeCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  if (nativeCache.size >= 120) {
    const oldest = nativeCache.keys().next().value;
    if (oldest) nativeCache.delete(oldest);
  }
  nativeCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function nativeFetchHtml(
  path: string,
  over18: boolean,
  opts: { maxBytes?: number; noCache?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ status: number; body: string }> {
  const { maxBytes, noCache = false, timeoutMs = 12_000, signal } = opts;
  throwIfAborted(signal);
  const headers: Record<string, string> = {
    'User-Agent': NATIVE_UA,
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  };
  if (over18) {
    headers.Cookie = 'over18=1';
  }
  if (noCache) {
    headers['Cache-Control'] = 'no-cache';
    headers.Pragma = 'no-cache';
  }
  const targetPath = noCache ? appendCacheBuster(path) : path;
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
  return { status: res.status, body: res.body };
}

/**
 * Hydrate trailing real-time pushes via PTT's `#article-polling` endpoints
 * (`/v1/longpoll` + `/poll/...`) so refreshed articles bypass www.ptt.cc's 900s static HTML cache.
 */
async function hydrateNativeArticlePushes(
  html: string,
  over18: boolean,
  signal?: AbortSignal,
): Promise<string> {
  const meta = extractArticlePollingMeta(html);
  if (!meta) return html;

  try {
    const lpRes = await nativeFetchHtml(meta.longPollUrl, over18, {
      noCache: true,
      timeoutMs: 1_500,
      signal,
    });
    if (lpRes.status !== 200) return html;
    const lp = JSON.parse(lpRes.body) as { size?: number; sig?: string };
    if (typeof lp.size !== 'number' || lp.size <= meta.offset || !lp.sig) {
      return html;
    }

    const deltaPath = buildPollingDeltaPath(meta.pollUrl, lp.size, lp.sig);
    const pollRes = await nativeFetchHtml(deltaPath, over18, {
      noCache: false,
      timeoutMs: 4_000,
      signal,
    });
    if (pollRes.status !== 200) return html;
    const payload = JSON.parse(pollRes.body) as { success?: boolean; contentHtml?: string };
    if (payload.success && typeof payload.contentHtml === 'string' && payload.contentHtml.trim()) {
      return splicePollingContentHtml(html, meta.tagStart, payload.contentHtml);
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    // Graceful fallback: return static HTML if longpoll is dormant or times out
  }
  return html;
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
  signal?: AbortSignal;
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, refresh = false, signal } = params;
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
    if (!refresh) {
      const cached = cacheGet<ArticleDetail>(key);
      if (cached) return cached;
    }
    const { status, body } = await nativeFetchHtml(path, over18, { noCache: refresh, signal });
    if (status === 404) throw new Error('文章不存在或已被刪除');
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
    const hydratedBody = refresh ? await hydrateNativeArticlePushes(body, over18, signal) : body;
    const detail = parseArticleDom(hydratedBody, board, cleanId, over18);
    if (!detail.requiresOver18) cacheSet(key, detail, 15_000);
    return detail;
  }

  const qs = new URLSearchParams();
  qs.set('over18', over18 ? '1' : '0');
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
