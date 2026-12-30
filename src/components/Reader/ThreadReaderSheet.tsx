import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { ArticleDetail, ArticleSummary } from '../../../shared/types';
import { fetchBoardPage } from '../../api/pttApi';
import { isAbortError } from '../../api/http';
import { useSheetSwipeDismiss } from '../../hooks/useSheetSwipeDismiss';
import { BottomSheet } from '../UI/BottomSheet';

export type ThreadCurrentArticle = Pick<
  ArticleDetail,
  'id' | 'board' | 'title' | 'cleanTitle' | 'category' | 'author' | 'authorId' | 'date' | 'url' | 'aid'
>;

export interface ThreadReaderSheetProps {
  open: boolean;
  board: string;
  currentArticle: ThreadCurrentArticle;
  over18Confirmed: boolean;
  onClose: () => void;
  onSelectArticle: (article: ArticleSummary) => void;
  onSearchInBoard?: (query: string, board?: string) => void;
}

/**
 * Derive the PTT `thread:<title>` query keyword for an article.
 * Prefers pre-parsed `cleanTitle`; otherwise strips leading `Re:/Fw:/R:` and `[分類]` prefixes.
 */
export function extractThreadQueryTitle(title: string, cleanTitle?: string | null): string {
  const cleaned = cleanTitle?.trim();
  if (cleaned) return cleaned;
  const stripped = title
    .trim()
    .replace(/^(?:(?:Re|Fw|R):\s*)+/i, '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .trim();
  return stripped || title.trim();
}

/**
 * Extract the Unix epoch timestamp embedded in a PTT article ID (`M.<ts>.A.<hex>`).
 */
export function parseArticleTimestamp(articleId: string): number {
  const match = /^M\.(\d+)\./i.exec(articleId.trim());
  return match ? Number(match[1]) : 0;
}

/**
 * Deduplicate fetched thread articles by ID (case-insensitive), ensure the currently
 * open article is always present, and sort chronologically (oldest -> newest).
 */
export function mergeAndSortThreadArticles(
  fetched: ArticleSummary[],
  current: ThreadCurrentArticle,
): ArticleSummary[] {
  const map = new Map<string, ArticleSummary>();
  for (const item of fetched) {
    const key = item.id.trim().toLowerCase();
    if (!key) continue;
    map.set(key, item);
  }
  const currentKey = current.id.trim().toLowerCase();
  if (currentKey && !map.has(currentKey)) {
    const queryTitle = extractThreadQueryTitle(current.title, current.cleanTitle);
    map.set(currentKey, {
      id: current.id,
      board: current.board,
      title: current.title,
      category: current.category ?? null,
      cleanTitle: queryTitle,
      isReply: /^(?:Re|R):/i.test(current.title.trim()),
      author: (current.authorId || current.author || '').trim(),
      date: current.date,
      pushRaw: '',
      pushScore: 0,
      url: current.url,
      aid: current.aid ?? '',
      isPinned: false,
      isDeleted: false,
    });
  }
  return Array.from(map.values()).sort((a, b) => {
    const diff = parseArticleTimestamp(a.id) - parseArticleTimestamp(b.id);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

function getThreadPushBadgeClass(pushRaw: string, pushScore: number): string {
  if (pushRaw === '爆' || pushScore >= 100) {
    return 'text-rose-400 font-bold';
  }
  if (pushScore >= 50) {
    return 'text-amber-400 font-bold';
  }
  if (pushScore >= 10) {
    return 'text-amber-300 font-semibold';
  }
  if (pushScore > 0) {
    return 'text-emerald-400 font-semibold';
  }
  if (pushRaw.startsWith('X') || pushScore < 0) {
    return 'text-slate-400 font-bold';
  }
  return 'text-[var(--text-muted)] opacity-60 font-medium';
}

export function ThreadReaderSheet({
  open,
  board,
  currentArticle,
  over18Confirmed,
  onClose,
  onSelectArticle,
  onSearchInBoard,
}: ThreadReaderSheetProps) {
  const swipe = useSheetSwipeDismiss({ enabled: open, onClose });
  const threadTitle = useMemo(
    () => extractThreadQueryTitle(currentArticle.title, currentArticle.cleanTitle),
    [currentArticle.title, currentArticle.cleanTitle],
  );
  const threadQuery = threadTitle ? `thread:${threadTitle}` : '';

  const [fetchedItems, setFetchedItems] = useState<ArticleSummary[]>([]);
  const [prevPage, setPrevPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const currentArticleRef = useRef(currentArticle);
  currentArticleRef.current = currentArticle;

  const loadThread = useCallback(
    async (refresh = false) => {
      abortRef.current?.abort();
      if (!threadQuery) {
        setFetchedItems([]);
        setPrevPage(null);
        setError(null);
        setLoading(false);
        setHasLoaded(true);
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchBoardPage({
          board,
          query: threadQuery,
          over18: over18Confirmed,
          refresh,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setFetchedItems(res.articles);
        setPrevPage(res.prevPage ?? null);
        setHasLoaded(true);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : '無法載入同主題討論串');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [board, threadQuery, over18Confirmed],
  );

  const handleLoadOlder = useCallback(async () => {
    if (!prevPage || !threadQuery || loadingMore) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await fetchBoardPage({
        board,
        page: prevPage,
        query: threadQuery,
        over18: over18Confirmed,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setFetchedItems((prev) => [...prev, ...res.articles]);
      setPrevPage(res.prevPage ?? null);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : '載入更早文章失敗');
    } finally {
      if (!controller.signal.aborted) {
        setLoadingMore(false);
      }
    }
  }, [board, prevPage, threadQuery, over18Confirmed, loadingMore]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setFetchedItems([]);
    setPrevPage(null);
    setError(null);
    setHasLoaded(false);
    void loadThread(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [open, board, threadQuery, loadThread]);

  const items = useMemo(
    () => mergeAndSortThreadArticles(fetchedItems, currentArticle),
    [fetchedItems, currentArticle],
  );

  const currentIndex = useMemo(() => {
    const key = currentArticle.id.trim().toLowerCase();
    return items.findIndex((item) => item.id.trim().toLowerCase() === key);
  }, [items, currentArticle.id]);

  const prevArticle = currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextArticle =
    currentIndex >= 0 && currentIndex < items.length - 1 ? items[currentIndex + 1] : null;

  useEffect(() => {
    if (!open || !hasLoaded) return;
    const el = listRef.current?.querySelector<HTMLElement>('[data-current-thread-article="true"]');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, hasLoaded, items.length, currentArticle.id]);

  if (!open) return null;

  const handlePickArticle = (art: ArticleSummary) => {
    if (art.id.trim().toLowerCase() === currentArticleRef.current.id.trim().toLowerCase()) {
      onClose();
      return;
    }
    onSelectArticle(art);
    onClose();
  };

  return (
    <BottomSheet
      ariaLabel="主題式閱讀"
      testId="thread-reader-sheet"
      onClose={onClose}
      swipe={swipe}
      maxWidthClass="max-w-lg"
    >
      {/* Header */}
      <div
        {...swipe.handleProps}
        className="flex shrink-0 cursor-grab items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3 select-none active:cursor-grabbing"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" />
            <h2 className="m-0 text-base font-bold text-[var(--text-primary)]">主題式閱讀</h2>
            {hasLoaded && items.length > 0 && currentIndex >= 0 && (
              <span
                data-testid="thread-position-badge"
                className="font-mono-num shrink-0 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--accent-strong)]"
              >
                第 {currentIndex + 1} / {items.length} 篇
              </span>
            )}
          </div>
          {threadTitle && (
            <p className="mt-1 truncate text-xs text-[var(--text-muted)]" title={threadTitle}>
              {threadTitle}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadThread(true)}
            aria-label="重新整理同主題"
            title="重新整理同主題"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95 disabled:opacity-45"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉主題式閱讀"
            title="關閉主題式閱讀"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Thread List */}
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
      >
        {loading && !hasLoaded ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-strong)]" />
            <span>正在搜尋同標題討論串…</span>
          </div>
        ) : error && !hasLoaded ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-8 text-center">
            <p className="text-xs text-rose-400">{error}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void loadThread(true)}
                className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-110 active:scale-95"
              >
                重試
              </button>
              {onSearchInBoard && threadQuery && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSearchInBoard(threadQuery, board);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] active:scale-95"
                >
                  <Search className="h-3.5 w-3.5" />
                  改在看板搜尋
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            {items.map((art, index) => {
              const isCurrent =
                art.id.trim().toLowerCase() === currentArticle.id.trim().toLowerCase();
              const pushLabel = art.pushRaw?.trim() || '—';
              return (
                <button
                  key={art.id}
                  type="button"
                  data-current-thread-article={isCurrent ? 'true' : undefined}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => handlePickArticle(art)}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-[background-color] active:bg-[var(--bg-active)] ${
                    isCurrent
                      ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent-strong)]/35'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span
                    className={`font-mono-num w-8 shrink-0 pt-0.5 text-center text-xs ${getThreadPushBadgeClass(
                      art.pushRaw,
                      art.pushScore,
                    )}`}
                  >
                    {pushLabel}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1.5">
                      <span
                        className={`line-clamp-2 flex-1 text-sm leading-snug ${
                          isCurrent
                            ? 'font-bold text-[var(--accent-strong)]'
                            : 'font-medium text-[var(--text-primary)]'
                        }`}
                      >
                        {art.title}
                      </span>
                      {isCurrent && (
                        <span className="shrink-0 rounded bg-[var(--accent)] px-1.5 py-0.5 text-[0.625rem] font-bold text-[var(--accent-fg)]">
                          目前
                        </span>
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[0.6875rem] text-[var(--text-muted)]">
                      <span className="font-mono-num">#{index + 1}</span>
                      {art.author && (
                        <>
                          <span>·</span>
                          <span className="truncate">{art.author}</span>
                        </>
                      )}
                      {art.date && (
                        <>
                          <span>·</span>
                          <span className="font-mono-num">{art.date}</span>
                        </>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}

            {error && hasLoaded && (
              <p className="px-3 py-2 text-center text-xs text-rose-400">{error}</p>
            )}

            {prevPage !== null && (
              <div className="pt-2 pb-1 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadOlder()}
                  className="inline-flex min-h-[2.25rem] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95 disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>載入更早的同串文章</span>
                </button>
              </div>
            )}

            {hasLoaded && !loading && items.length <= 1 && prevPage === null && (
              <p className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                此主題目前沒有其他同標題回文
              </p>
            )}
          </div>
        )}
      </div>

      {/* Fixed Bottom Prev / Next Bar */}
      <div className="mt-2 grid shrink-0 grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          data-testid="thread-prev-btn"
          disabled={!prevArticle}
          onClick={() => {
            if (!prevArticle) return;
            onSelectArticle(prevArticle);
            onClose();
          }}
          className="flex min-h-[2.75rem] items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4 shrink-0" />
          <span className="truncate">{prevArticle ? '上一篇' : '已是首篇'}</span>
        </button>
        <button
          type="button"
          data-testid="thread-next-btn"
          disabled={!nextArticle}
          onClick={() => {
            if (!nextArticle) return;
            onSelectArticle(nextArticle);
            onClose();
          }}
          className="flex min-h-[2.75rem] items-center justify-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent-fg)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)] disabled:opacity-45"
        >
          <span className="truncate">{nextArticle ? '下一篇' : '已是最新'}</span>
          <ChevronRight className="h-4 w-4 shrink-0" />
        </button>
      </div>
    </BottomSheet>
  );
}
