import type { ArticleDetail, BoardInfo, BoardPageResponse } from '../../shared/types';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `請求失敗 (${res.status})`);
  }
  return data as T;
}

export async function fetchHotBoards(refresh = false): Promise<BoardInfo[]> {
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
  const qs = new URLSearchParams();
  if (params.page && params.page > 0) qs.set('page', String(params.page));
  if (params.query && params.query.trim()) qs.set('q', params.query.trim());
  qs.set('over18', params.over18 ? '1' : '0');
  if (params.refresh) qs.set('refresh', '1');

  return fetchJson<BoardPageResponse>(
    `/api/boards/${encodeURIComponent(params.board)}/articles?${qs.toString()}`,
  );
}

export async function fetchArticleDetail(params: {
  board: string;
  articleId: string;
  over18?: boolean;
  refresh?: boolean;
}): Promise<ArticleDetail> {
  const qs = new URLSearchParams();
  qs.set('over18', params.over18 ? '1' : '0');
  if (params.refresh) qs.set('refresh', '1');

  return fetchJson<ArticleDetail>(
    `/api/boards/${encodeURIComponent(params.board)}/articles/${encodeURIComponent(params.articleId)}?${qs.toString()}`,
  );
}
