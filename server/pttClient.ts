import { isValidArticleId, isValidBoardName } from '../shared/aid.js';
import type { ArticleDetail, BoardInfo, BoardPageResponse } from '../shared/types.js';
import { parseArticle, parseBoardPage, parseHotBoards } from './pttParser.js';

const PTT_BASE = 'https://www.ptt.cc';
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

async function fetchPttHtml(path: string, over18: boolean): Promise<{ status: number; html: string }> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  };
  if (over18) {
    headers.Cookie = 'over18=1';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${PTT_BASE}${path}`, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    const html = await res.text();
    return { status: res.status, html };
  } finally {
    clearTimeout(timer);
  }
}

export async function getHotBoards(refresh = false): Promise<BoardInfo[]> {
  const cacheKey = 'hotboards';
  if (!refresh) {
    const cached = cache.get<BoardInfo[]>(cacheKey);
    if (cached) return cached;
  }
  const { status, html } = await fetchPttHtml('/bbs/hotboards.html', true);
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

  const { status, html } = await fetchPttHtml(path, over18);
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

  const { status, html } = await fetchPttHtml(path, over18);
  if (status === 404) {
    throw new Error('文章不存在或已被刪除');
  }
  if (status >= 400) {
    throw new Error(`PTT 回傳錯誤狀態碼 (${status})`);
  }

  const detail = parseArticle(html, board, cleanId, over18);
  if (!detail.requiresOver18) {
    cache.set(cacheKey, detail, 15_000);
  }
  return detail;
}
