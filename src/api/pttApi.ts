import type { ArticleDetail, BoardInfo, BoardPageResponse } from '../../shared/types';
import { isValidArticleId, isValidBoardName } from '../../shared/aid';
import { isNativeApp, PttNative } from '../native/pttNative';
import { parseArticleDom, parseBoardPageDom, parseHotBoardsDom } from '../lib/pttHtmlParser';

const PTT_BASE = 'https://www.ptt.cc';
const NATIVE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MinPtt';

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

async function nativeFetchHtml(path: string, over18: boolean): Promise<{ status: number; body: string }> {
  const headers: Record<string, string> = {
    'User-Agent': NATIVE_UA,
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  };
  if (over18) {
    headers.Cookie = 'over18=1';
  }
  const res = await PttNative.httpGet({
    url: `${PTT_BASE}${path}`,
    headers,
    timeoutMs: 12_000,
  });
  return { status: res.status, body: res.body };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `請求失敗 (${res.status})`);
  }
  return data as T;
}

export async function fetchHotBoards(refresh = false): Promise<BoardInfo[]> {
  if (isNativeApp()) {
    const key = 'native:hotboards';
    if (!refresh) {
      const cached = cacheGet<BoardInfo[]>(key);
      if (cached) return cached;
    }
    const { status, body } = await nativeFetchHtml('/bbs/hotboards.html', true);
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
    const boards = parseHotBoardsDom(body);
    cacheSet(key, boards, 30_000);
    return boards;
  }

  const qs = refresh ? '?refresh=1' : '';
  const data = await fetchJson<{ boards: BoardInfo[] }>(`/api/boards/hot${qs}`);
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
    const { status, body } = await nativeFetchHtml(path, over18);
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
  if (refresh) qs.set('refresh', '1');

  return fetchJson<BoardPageResponse>(
    `/api/boards/${encodeURIComponent(board)}/articles?${qs.toString()}`,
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
    const { status, body } = await nativeFetchHtml(path, over18);
    if (status === 404) throw new Error('文章不存在或已被刪除');
    if (status >= 400) throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
    const detail = parseArticleDom(body, board, cleanId, over18);
    if (!detail.requiresOver18) cacheSet(key, detail, 15_000);
    return detail;
  }

  const qs = new URLSearchParams();
  qs.set('over18', over18 ? '1' : '0');
  if (refresh) qs.set('refresh', '1');

  return fetchJson<ArticleDetail>(
    `/api/boards/${encodeURIComponent(board)}/articles/${encodeURIComponent(articleId)}?${qs.toString()}`,
  );
}
