import { isValidArticleId, isValidBoardName } from '../shared/aid.js';
import {
  getBoardHotSearchQuery,
  prioritizeFavoriteBoards,
  rankHotArticles,
  selectHotScanBoards,
  type HotScanMode,
} from '../shared/hotRank.js';
import type {
  ArticleDetail,
  ArticleSummary,
  BoardInfo,
  BoardPageResponse,
  HotArticlesMode,
  HotArticlesResponse,
} from '../shared/types.js';
import { parseArticle, parseBoardPage, parseHotBoards } from './pttParser.js';

const PTT_BASE = 'https://www.ptt.cc';
const MAX_HTTP_BYTES = 8 * 1024 * 1024;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class SimpleTtlCache {
  private map = new Map<string, CacheEntry<unknown>>();
  private maxEntries = 200;

  get<T>(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
}

const cache = new SimpleTtlCache();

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

function appendCacheBuster(path: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_t=${Date.now()}`;
}

async function fetchPttHtml(
  path: string,
  over18: boolean,
  opts: { noCache?: boolean; timeoutMs?: number } = {},
): Promise<{ status: number; html: string }> {
  const { noCache = false, timeoutMs = 12_000 } = opts;
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${PTT_BASE}${targetPath}`, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
      ...(noCache ? { cache: 'no-store' as const } : {}),
    });
    const html = await readBoundedResponseText(res, controller);
    return { status: res.status, html };
  } finally {
    clearTimeout(timer);
  }
}

interface ArticlePollingMeta {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  tagStart: number;
}

function extractArticlePollingMeta(html: string): ArticlePollingMeta | null {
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

function splicePollingContentHtml(html: string, tagStart: number, contentHtml: string): string {
  if (!contentHtml.trim()) return html;
  const closeMainIdx = html.lastIndexOf('</div>', tagStart);
  if (closeMainIdx < 0) return html;
  return `${html.slice(0, closeMainIdx)}${contentHtml}${html.slice(closeMainIdx)}`;
}

/**
 * www.ptt.cc serves article HTML with `Cache-Control: max-age=900s, public` and delivers
 * newly arrived pushes via `#article-polling` (`/v1/longpoll` + `/poll/...`).
 * Hydrating the delta ensures refreshed articles & post-push reloads reflect live pushes immediately.
 */
async function hydrateLiveArticlePushes(html: string, over18: boolean): Promise<string> {
  const meta = extractArticlePollingMeta(html);
  if (!meta) return html;

  try {
    const lpRes = await fetchPttHtml(meta.longPollUrl, over18, {
      noCache: true,
      timeoutMs: 1_500,
    });
    if (lpRes.status !== 200) return html;
    const lp = JSON.parse(lpRes.html) as { size?: number; sig?: string };
    if (typeof lp.size !== 'number' || lp.size <= meta.offset || !lp.sig) {
      return html;
    }

    const deltaPath =
      `${meta.pollUrl}&size=${encodeURIComponent(String(lp.size))}` +
      `&size-sig=${encodeURIComponent(lp.sig)}`;
    const pollRes = await fetchPttHtml(deltaPath, over18, {
      noCache: false,
      timeoutMs: 4_000,
    });
    if (pollRes.status !== 200) return html;
    const payload = JSON.parse(pollRes.html) as { success?: boolean; contentHtml?: string };
    if (payload.success && typeof payload.contentHtml === 'string' && payload.contentHtml.trim()) {
      return splicePollingContentHtml(html, meta.tagStart, payload.contentHtml);
    }
  } catch {
    // Graceful fallback: keep static HTML snapshot when longpoll is dormant or times out
  }
  return html;
}

export async function getHotBoards(refresh = false): Promise<BoardInfo[]> {
  const cacheKey = 'hotboards';
  if (!refresh) {
    const cached = cache.get<BoardInfo[]>(cacheKey);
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
    const cached = cache.get<BoardPageResponse>(cacheKey);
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
}): Promise<ArticleDetail> {
  const { board, articleId, over18 = true, refresh = false } = options;
  if (!isValidBoardName(board)) {
    throw new Error('無效的看板名稱');
  }
  const cleanId = articleId.replace(/\.html$/i, '').trim();
  if (!isValidArticleId(cleanId)) {
    throw new Error('無效的文章編號');
  }

  const path = `/bbs/${encodeURIComponent(board)}/${encodeURIComponent(cleanId)}.html`;
  const cacheKey = `article:${path}:over18=${over18 ? 1 : 0}`;

  if (!refresh) {
    const cached = cache.get<ArticleDetail>(cacheKey);
    if (cached) return cached;
  }

  const { status, html } = await fetchPttHtml(path, over18, { noCache: refresh });
  if (status === 404) {
    throw new Error('文章不存在或已被刪除');
  }
  if (status >= 400) {
    throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
  }

  const hydratedHtml = refresh ? await hydrateLiveArticlePushes(html, over18) : html;
  const detail = parseArticle(hydratedHtml, board, cleanId, over18);
  if (!detail.requiresOver18) {
    cache.set(cacheKey, detail, 15_000);
  }
  return detail;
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
    const cached = cache.get<HotArticlesResponse>(cacheKey);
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
