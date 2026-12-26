import type {
  ArticleDetail,
  ArticleSummary,
  BoardInfo,
  BoardPageResponse,
  HotArticlesMode,
  HotArticlesResponse,
} from '../../shared/types';
import { isValidArticleId, isValidBoardName } from '../../shared/aid';
import { getHotSearchQuery, rankHotArticles, selectHotScanBoards } from '../../shared/hotRank';
import { isNativeApp, PttNative } from '../native/pttNative';
import { parseArticleDom, parseBoardPageDom, parseHotBoardsDom } from '../lib/pttHtmlParser';

const PTT_BASE = 'https://www.ptt.cc';
const NATIVE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MinPtt';
const SWR_HOT_BOARDS_KEY = 'minptt_swr_hotboards_v1';
const SWR_HOT_ARTICLES_PREFIX = 'minptt_swr_hotarticles_v1:';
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
  return swrRead<BoardInfo[]>(SWR_HOT_BOARDS_KEY) ?? [];
}

export function getStaleHotArticles(
  mode: HotArticlesMode,
  over18: boolean,
): HotArticlesResponse | null {
  return swrRead<HotArticlesResponse>(
    `${SWR_HOT_ARTICLES_PREFIX}${mode}:over18=${over18 ? 1 : 0}`,
  );
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const nativeCache = new Map<string, CacheEntry<unknown>>();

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

function appendCacheBuster(path: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_t=${Date.now()}`;
}

interface ArticlePollingMeta {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  tagStart: number;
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
    !pollUrl.startsWith('/') ||
    pollUrl.startsWith('//') ||
    !longPollUrl.startsWith('/') ||
    longPollUrl.startsWith('//') ||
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
  const closeMainIdx = html.lastIndexOf('</div>', tagStart);
  if (closeMainIdx < 0) return html;
  return `${html.slice(0, closeMainIdx)}${contentHtml}${html.slice(closeMainIdx)}`;
}

async function nativeFetchHtml(
  path: string,
  over18: boolean,
  opts: { maxBytes?: number; noCache?: boolean; timeoutMs?: number } = {},
): Promise<{ status: number; body: string }> {
  const { maxBytes, noCache = false, timeoutMs = 12_000 } = opts;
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
  const res = await PttNative.httpGet({
    url: `${PTT_BASE}${targetPath}`,
    headers,
    timeoutMs,
    ...(maxBytes ? { maxBytes } : {}),
  });
  return { status: res.status, body: res.body };
}

/**
 * Hydrate trailing real-time pushes via PTT's `#article-polling` endpoints
 * (`/v1/longpoll` + `/poll/...`) so refreshed articles bypass www.ptt.cc's 900s static HTML cache.
 */
async function hydrateNativeArticlePushes(html: string, over18: boolean): Promise<string> {
  const meta = extractArticlePollingMeta(html);
  if (!meta) return html;

  try {
    const lpRes = await nativeFetchHtml(meta.longPollUrl, over18, {
      noCache: true,
      timeoutMs: 1_500,
    });
    if (lpRes.status !== 200) return html;
    const lp = JSON.parse(lpRes.body) as { size?: number; sig?: string };
    if (typeof lp.size !== 'number' || lp.size <= meta.offset || !lp.sig) {
      return html;
    }

    const deltaPath =
      `${meta.pollUrl}&size=${encodeURIComponent(String(lp.size))}` +
      `&size-sig=${encodeURIComponent(lp.sig)}`;
    const pollRes = await nativeFetchHtml(deltaPath, over18, {
      noCache: false,
      timeoutMs: 4_000,
    });
    if (pollRes.status !== 200) return html;
    const payload = JSON.parse(pollRes.body) as { success?: boolean; contentHtml?: string };
    if (payload.success && typeof payload.contentHtml === 'string' && payload.contentHtml.trim()) {
      return splicePollingContentHtml(html, meta.tagStart, payload.contentHtml);
    }
  } catch {
    // Graceful fallback: return static HTML if longpoll is dormant or times out
  }
  return html;
}

async function fetchJson<T>(url: string, noCache = false): Promise<T> {
  const res = await fetch(
    url,
    noCache
      ? {
          cache: 'no-store',
          headers: {
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        }
      : undefined,
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `請求失敗 (${res.status})`);
  }
  return data as T;
}

let inflightHotBoards: Promise<BoardInfo[]> | null = null;

export async function fetchHotBoards(refresh = false): Promise<BoardInfo[]> {
  if (isNativeApp()) {
    const key = 'native:hotboards';
    if (!refresh) {
      const cached = cacheGet<BoardInfo[]>(key);
      if (cached) return cached;
      if (inflightHotBoards) return inflightHotBoards;
    }
    const req = (async () => {
      const { status, body } = await nativeFetchHtml('/bbs/hotboards.html', true, {
        noCache: refresh,
      });
      if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
      const boards = parseHotBoardsDom(body);
      cacheSet(key, boards, 30_000);
      if (boards.length > 0) swrWrite(SWR_HOT_BOARDS_KEY, boards);
      return boards;
    })();
    if (!refresh) {
      inflightHotBoards = req;
      req.finally(() => {
        if (inflightHotBoards === req) inflightHotBoards = null;
      });
    }
    return req;
  }

  const qs = refresh ? `?refresh=1&_t=${Date.now()}` : '';
  const data = await fetchJson<{ boards: BoardInfo[] }>(`/api/boards/hot${qs}`, refresh);
  if (data.boards.length > 0) swrWrite(SWR_HOT_BOARDS_KEY, data.boards);
  return data.boards;
}

export async function fetchBoardPage(params: {
  board: string;
  page?: number | null;
  query?: string | null;
  over18?: boolean;
  refresh?: boolean;
}): Promise<BoardPageResponse> {
  const { board, page = null, query = null, over18 = true, refresh = false } = params;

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
    const { status, body } = await nativeFetchHtml(path, over18, { noCache: refresh });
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
  );
}

export async function fetchArticleDetail(params: {
  board: string;
  articleId: string;
  over18?: boolean;
  refresh?: boolean;
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, refresh = false } = params;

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
    const { status, body } = await nativeFetchHtml(path, over18, { noCache: refresh });
    if (status === 404) throw new Error('文章不存在或已被刪除');
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
    const hydratedBody = refresh ? await hydrateNativeArticlePushes(body, over18) : body;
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
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true } = params;
  if (isNativeApp()) {
    if (!isValidBoardName(board)) throw new Error('無效的看板名稱');
    const cleanId = articleId.replace(/\.html$/i, '').trim();
    if (!isValidArticleId(cleanId)) throw new Error('無效的文章編號');

    const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
    const fullCached = cacheGet<ArticleDetail>(`native:article:${path}:over18=${over18 ? 1 : 0}`);
    if (fullCached) return fullCached;

    const { status, body } = await nativeFetchHtml(path, over18, { maxBytes: 49_152 });
    if (status >= 400) throw new Error(`HTTP ${status}`);
    return parseArticleDom(body, board, cleanId, over18);
  }
  return fetchArticleDetail({ board, articleId, over18 });
}

const HOT_ARTICLES_TTL_MS = 180_000;
const HOT_CONCURRENCY = 5;

export async function fetchHotArticles(params: {
  mode: HotArticlesMode;
  hotBoards?: BoardInfo[];
  favorites?: string[];
  over18?: boolean;
  refresh?: boolean;
  onProgress?: (partial: HotArticlesResponse) => void;
}): Promise<HotArticlesResponse> {
  const {
    mode,
    hotBoards: inputHotBoards = [],
    favorites = [],
    over18 = true,
    refresh = false,
    onProgress,
  } = params;

  const favKey =
    mode === 'favorites'
      ? favorites.map((f) => f.trim().toLowerCase()).filter(Boolean).slice(0, 20).join(',')
      : '';
  const cacheKey = `hot-articles:${isNativeApp() ? 'native' : 'web'}:${mode}:over18=${over18 ? 1 : 0}:fav=${favKey}`;

  if (!refresh) {
    const cached = cacheGet<HotArticlesResponse>(cacheKey);
    if (cached) return cached;
  }

  if (isNativeApp()) {
    let hotBoards = inputHotBoards;
    if (mode !== 'favorites' && hotBoards.length === 0) {
      try {
        hotBoards = await fetchHotBoards(false);
      } catch {
        hotBoards = [];
      }
    }

    const targetBoards = selectHotScanBoards({ mode, hotBoards, favorites });
    if (targetBoards.length === 0) {
      return {
        mode,
        articles: [],
        scannedBoards: [],
        skippedOver18Boards: [],
        failedBoards: [],
        updatedAt: Date.now(),
      };
    }

    const query = getHotSearchQuery(mode);
    const boardNuserMap = new Map<string, number>();
    for (const b of hotBoards) {
      boardNuserMap.set(b.name.toLowerCase(), b.nuser);
    }

    const collected: ArticleSummary[] = [];
    const scannedBoards: string[] = [];
    const skippedOver18Boards: string[] = [];
    const failedBoards: string[] = [];

    for (let i = 0; i < targetBoards.length; i += HOT_CONCURRENCY) {
      const batch = targetBoards.slice(i, i + HOT_CONCURRENCY);
      await Promise.all(
        batch.map(async (board) => {
          try {
            const page = await fetchBoardPage({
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

      if (onProgress && i + HOT_CONCURRENCY < targetBoards.length && collected.length > 0) {
        onProgress({
          mode,
          articles: rankHotArticles(collected, { mode, boardNuserMap }),
          scannedBoards: [...scannedBoards],
          skippedOver18Boards: [...skippedOver18Boards],
          failedBoards: [...failedBoards],
          updatedAt: Date.now(),
        });
      }
    }

    if (scannedBoards.length === 0 && skippedOver18Boards.length === 0 && failedBoards.length > 0) {
      throw new Error('無法連線至 PTT 彙整熱門文章，請稍後重試');
    }

    const result: HotArticlesResponse = {
      mode,
      articles: rankHotArticles(collected, { mode, boardNuserMap }),
      scannedBoards,
      skippedOver18Boards,
      failedBoards,
      updatedAt: Date.now(),
    };
    cacheSet(cacheKey, result, HOT_ARTICLES_TTL_MS);
    if (result.articles.length > 0) {
      swrWrite(`${SWR_HOT_ARTICLES_PREFIX}${mode}:over18=${over18 ? 1 : 0}`, result);
    }
    return result;
  }

  // Web / PWA relay fallback (uses identical ranking engine on the server)
  const qs = new URLSearchParams();
  qs.set('mode', mode);
  qs.set('over18', over18 ? '1' : '0');
  if (refresh) {
    qs.set('refresh', '1');
    qs.set('_t', String(Date.now()));
  }
  if (mode === 'favorites' && favorites.length > 0) {
    qs.set('favorites', favorites.slice(0, 20).join(','));
  }

  const result = await fetchJson<HotArticlesResponse>(
    `/api/articles/hot?${qs.toString()}`,
    refresh,
  );
  cacheSet(cacheKey, result, HOT_ARTICLES_TTL_MS);
  if (result.articles.length > 0) {
    swrWrite(`${SWR_HOT_ARTICLES_PREFIX}${mode}:over18=${over18 ? 1 : 0}`, result);
  }
  return result;
}
