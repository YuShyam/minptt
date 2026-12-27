import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  CornerDownRight,
  Flame,
  Loader2,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { BoardInfo, BoardPageResponse } from '../../../shared/types';
import { HOT_ARTICLES_BOARD } from '../../../shared/types';
import { isValidBoardName, parseArticleJumpTarget } from '../../../shared/aid';
import { formatRelativeAge } from '../../../shared/hotRank';
import { fetchBoardPage } from '../../api/pttApi';
import { getDirectoryBoard, searchAllBoards } from '../../data/pttBoardDirectory';
import { useAppStore } from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { usePullToRefresh } from '../../hooks/useMobileGestures';
import { useHorizontalSwipe, useTabSlideAnimation } from '../../hooks/useHorizontalSwipe';
import { PullToRefreshIndicator } from '../Layout/PullToRefreshIndicator';

export type BoardTab = 'favorites' | 'hot' | 'bookmarks' | 'history';

const BOARD_TABS: readonly BoardTab[] = ['favorites', 'hot', 'bookmarks', 'history'];

type LiveBoardProbe =
  | { status: 'checking'; query: string }
  | { status: 'found'; query: string; board: string; subtitle: string; className?: string }
  | { status: 'not_found'; query: string }
  | { status: 'error'; query: string };

const LIVE_PROBE_DEBOUNCE_MS = 350;

function extractCanonicalBoardName(res: BoardPageResponse, fallback: string): string {
  const items = [...res.articles, ...res.pinnedArticles];
  for (const item of items) {
    if (!item.url) continue;
    const match = /\/bbs\/([A-Za-z0-9_.-]{1,32})\//i.exec(item.url);
    if (match?.[1]) return match[1];
  }
  return res.board || fallback;
}

function extractLiveBoardSubtitle(res: BoardPageResponse, canonicalBoard: string): {
  subtitle: string;
  className?: string;
} {
  const dirInfo = getDirectoryBoard(canonicalBoard);
  if (dirInfo?.title) {
    return { subtitle: dirInfo.title, className: dirInfo.className || undefined };
  }
  if (res.requiresOver18) {
    return { subtitle: 'PTT 全站驗證看板（18+ 分級看板）' };
  }
  const latest =
    res.articles.find((a) => !a.isDeleted && a.title) ??
    res.pinnedArticles.find((a) => !a.isDeleted && a.title);
  if (latest) {
    return { subtitle: `最新：${latest.cleanTitle || latest.title}` };
  }
  return { subtitle: 'PTT 全站驗證看板' };
}

interface BoardsPanelProps {
  hotBoards: BoardInfo[];
  loadingHot: boolean;
  hotError: string | null;
  syncingFavorites?: boolean;
  selectedBoard: string;
  activeTab?: BoardTab;
  onTabChange?: (tab: BoardTab) => void;
  onSelectBoard: (board: string) => void;
  onSelectBookmark: (board: string, articleId: string) => void;
  onRefreshHot: () => void | Promise<void>;
  onRefreshFavorites?: (opts?: { force?: boolean }) => void | Promise<void>;
}

function getHotnessColor(nuser: number, raw: string): string {
  if (raw === '爆' || nuser >= 5000) return 'text-fuchsia-400 bg-fuchsia-500/15';
  if (nuser >= 1000) return 'text-rose-400 bg-rose-500/15';
  if (nuser >= 300 || raw === 'HOT') return 'text-amber-400 bg-amber-500/15';
  return 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]';
}

export function BoardsPanel({
  hotBoards,
  loadingHot,
  hotError,
  syncingFavorites = false,
  selectedBoard,
  activeTab: controlledTab,
  onTabChange,
  onSelectBoard,
  onSelectBookmark,
  onRefreshHot,
  onRefreshFavorites,
}: BoardsPanelProps) {
  const [internalTab, setInternalTab] = useState<BoardTab>('favorites');
  const tab = controlledTab ?? internalTab;
  const setTab = useCallback(
    (next: BoardTab) => {
      setInternalTab(next);
      onTabChange?.(next);
    },
    [onTabChange],
  );
  const tabIndex = Math.max(0, BOARD_TABS.indexOf(tab));

  const [filter, setFilter] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [ptrRefreshing, setPtrRefreshing] = useState(false);
  const [listScrollEl, setListScrollEl] = useState<HTMLDivElement | null>(null);
  const [liveProbe, setLiveProbe] = useState<LiveBoardProbe | null>(null);
  const liveProbeCacheRef = useRef<Map<string, LiveBoardProbe>>(new Map());
  const probeSeqRef = useRef(0);

  const trimmed = filter.trim();
  const lower = trimmed.toLowerCase();

  const {
    favorites,
    isPttFavorites,
    bookmarks,
    history,
    toggleFavorite,
    moveFavorite,
    isFavorite,
    toggleBookmark,
    removeHistoryItem,
    clearHistory,
  } = useAppStore();
  const bbs = useBbsSession();

  const handleCombinedRefresh = useCallback(async () => {
    if (tab === 'favorites') {
      const tasks: Array<Promise<unknown>> = [Promise.resolve(onRefreshHot())];
      if (bbs.isAuthenticated && onRefreshFavorites) {
        tasks.push(Promise.resolve(onRefreshFavorites({ force: true })));
      }
      await Promise.allSettled(tasks);
    } else {
      await Promise.resolve(onRefreshHot());
    }
  }, [tab, onRefreshHot, onRefreshFavorites, bbs.isAuthenticated]);

  const handlePullRefresh = useCallback(async () => {
    setPtrRefreshing(true);
    try {
      await handleCombinedRefresh();
    } finally {
      setPtrRefreshing(false);
    }
  }, [handleCombinedRefresh]);

  const ptr = usePullToRefresh({
    target: listScrollEl,
    onRefresh: handlePullRefresh,
    refreshing: tab === 'favorites' ? ptrRefreshing : ptrRefreshing || loadingHot,
    enabled: (tab === 'favorites' || tab === 'hot') && !trimmed,
  });

  const hotMap = useMemo(() => {
    const m = new Map<string, BoardInfo>();
    for (const b of hotBoards) {
      m.set(b.name.toLowerCase(), b);
    }
    return m;
  }, [hotBoards]);

  const parsedJump = useMemo(
    () => parseArticleJumpTarget(trimmed, selectedBoard),
    [trimmed, selectedBoard],
  );

  const isBoardSearchMode =
    (tab === 'favorites' || tab === 'hot') && trimmed.length > 0 && !parsedJump;

  const handleSwipeLeft = useCallback(() => {
    if (tabIndex < BOARD_TABS.length - 1) {
      setTab(BOARD_TABS[tabIndex + 1]);
    }
  }, [tabIndex, setTab]);

  const handleSwipeRight = useCallback(() => {
    if (tabIndex > 0) {
      setTab(BOARD_TABS[tabIndex - 1]);
    }
  }, [tabIndex, setTab]);

  const swipe = useHorizontalSwipe({
    target: listScrollEl,
    onSwipeLeft: handleSwipeLeft,
    onSwipeRight: handleSwipeRight,
    canSwipeLeft: tabIndex < BOARD_TABS.length - 1,
    canSwipeRight: tabIndex > 0,
    enabled: !isBoardSearchMode && !editMode,
  });
  const tabSlide = useTabSlideAnimation(tabIndex, !isBoardSearchMode);

  const prevTabRef = useRef(tab);
  useEffect(() => {
    if (prevTabRef.current !== tab) {
      prevTabRef.current = tab;
      if (listScrollEl) {
        listScrollEl.scrollTop = 0;
      }
    }
  }, [tab, listScrollEl]);

  const siteSearch = useMemo(
    () => (isBoardSearchMode ? searchAllBoards(trimmed, hotBoards, favorites) : null),
    [isBoardSearchMode, trimmed, hotBoards, favorites],
  );

  const filteredHistory = useMemo(() => {
    if (!lower) return history;
    return history.filter(
      (h) =>
        h.title.toLowerCase().includes(lower) ||
        h.board.toLowerCase().includes(lower) ||
        h.author.toLowerCase().includes(lower),
    );
  }, [history, lower]);

  const canDirectJump =
    isBoardSearchMode &&
    trimmed.length >= 2 &&
    isValidBoardName(trimmed) &&
    !siteSearch?.hasExactMatch;

  // Lightweight 350ms-debounced live PTT verification for valid unlisted board names
  useEffect(() => {
    if (!canDirectJump) {
      setLiveProbe(null);
      return;
    }

    const cached = liveProbeCacheRef.current.get(lower);
    if (cached) {
      setLiveProbe({ ...cached, query: trimmed });
      return;
    }

    let cancelled = false;
    const seq = ++probeSeqRef.current;
    setLiveProbe({ status: 'checking', query: trimmed });

    const timer = window.setTimeout(async () => {
      if (cancelled || seq !== probeSeqRef.current) return;
      try {
        const res = await fetchBoardPage({ board: trimmed, over18: true });
        if (cancelled || seq !== probeSeqRef.current) return;
        const canonicalBoard = extractCanonicalBoardName(res, trimmed);
        const { subtitle, className } = extractLiveBoardSubtitle(res, canonicalBoard);
        const found: LiveBoardProbe = {
          status: 'found',
          query: trimmed,
          board: canonicalBoard,
          subtitle,
          className,
        };
        if (liveProbeCacheRef.current.size >= 40) {
          const oldest = liveProbeCacheRef.current.keys().next().value;
          if (oldest) liveProbeCacheRef.current.delete(oldest);
        }
        liveProbeCacheRef.current.set(lower, found);
        setLiveProbe(found);
      } catch (err) {
        if (cancelled || seq !== probeSeqRef.current) return;
        const msg = err instanceof Error ? err.message : '';
        if (/找不到看板|404/i.test(msg)) {
          const notFound: LiveBoardProbe = { status: 'not_found', query: trimmed };
          if (liveProbeCacheRef.current.size >= 40) {
            const oldest = liveProbeCacheRef.current.keys().next().value;
            if (oldest) liveProbeCacheRef.current.delete(oldest);
          }
          liveProbeCacheRef.current.set(lower, notFound);
          setLiveProbe(notFound);
        } else {
          setLiveProbe({ status: 'error', query: trimmed });
        }
      }
    }, LIVE_PROBE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canDirectJump, lower, trimmed]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    if (parsedJump && parsedJump.board) {
      onSelectBookmark(parsedJump.board, parsedJump.articleId);
      setFilter('');
      return;
    }
    if (siteSearch) {
      const exactMatch =
        siteSearch.matchedFavorites.find((b) => b.name.toLowerCase() === lower) ??
        siteSearch.matchedSiteBoards.find((b) => b.name.toLowerCase() === lower);
      if (exactMatch) {
        onSelectBoard(exactMatch.name);
        return;
      }
      if (liveProbe?.status === 'found') {
        onSelectBoard(liveProbe.board);
        return;
      }
      if (liveProbe?.status === 'not_found') {
        return;
      }
      if (isValidBoardName(trimmed)) {
        onSelectBoard(trimmed);
        return;
      }
      const firstMatch = siteSearch.matchedFavorites[0] ?? siteSearch.matchedSiteBoards[0];
      if (firstMatch) {
        onSelectBoard(firstMatch.name);
      }
      return;
    }
    const exactHot = hotBoards.find((b) => b.name.toLowerCase() === lower);
    if (exactHot) {
      onSelectBoard(exactHot.name);
      return;
    }
    if (isValidBoardName(trimmed)) {
      onSelectBoard(trimmed);
    }
  };

  useEffect(() => {
    if (tab !== 'favorites' || isBoardSearchMode || favorites.length === 0) {
      setEditMode(false);
    }
  }, [tab, isBoardSearchMode, favorites.length]);

  const headerRefreshSpinning = loadingHot || (tab === 'favorites' && syncingFavorites);

  return (
    <div className="flex h-full flex-col bg-[var(--bg-surface)]">
      {/* Desktop / Tablet Sidebar Brand Header (hidden on mobile to maximize board list space) */}
      <div className="pt-safe hidden items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 md:flex">
        <div className="flex items-center gap-2.5">
          <img
            src={`${import.meta.env.BASE_URL}favicon.svg`}
            alt="MinPtt"
            className="h-7 w-7 shrink-0 rounded-lg shadow-xs"
          />
          <span className="text-base font-bold tracking-tight text-[var(--text-primary)]">
            MinPtt
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleCombinedRefresh()}
          title={
            tab === 'favorites' && bbs.isAuthenticated
              ? '重新整理最愛與熱門看板'
              : '重新整理熱門看板'
          }
          aria-label={
            tab === 'favorites' && bbs.isAuthenticated
              ? '重新整理最愛與熱門看板'
              : '重新整理熱門看板'
          }
          className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
        >
          <RefreshCw className={`h-4 w-4 ${headerRefreshSpinning ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Quick Hot Articles Entry (Desktop / Tablet only; mobile has dedicated bottom nav tab) */}
      <div className="hidden px-3 pt-3 md:block">
        <button
          type="button"
          onClick={() => onSelectBoard(HOT_ARTICLES_BOARD)}
          className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
            selectedBoard === HOT_ARTICLES_BOARD
              ? 'border-rose-500/40 bg-gradient-to-r from-rose-500/18 to-amber-500/12 text-[var(--text-primary)] shadow-xs'
              : 'border-[var(--border-subtle)] bg-[var(--bg-app)]/70 text-[var(--text-primary)] hover:border-rose-500/30 hover:bg-[var(--bg-hover)]'
          }`}
        >
          <span className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 to-amber-500 text-white shadow-xs">
              <Flame className="h-3.5 w-3.5" />
            </span>
            <span>
              <span className="block text-xs font-bold leading-tight">熱門文章</span>
              <span className="block text-[0.625rem] text-[var(--text-muted)]">
                即時聚合全站與最愛高推文
              </span>
            </span>
          </span>
          <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[0.625rem] font-bold text-rose-400">
            HOT
          </span>
        </button>
      </div>

      {/* Top Navigation Chrome + Zero-Shift Background Sync Bar */}
      <div className="relative">
        {/* Mobile safe-area spacer above segmented tabs */}
        <div className="pt-safe md:hidden" />

        {/* Segmented Tabs */}
        <div className="px-3 pt-2.5">
          <div className="grid grid-cols-4 rounded-xl bg-[var(--bg-segment-track)] p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTab('favorites')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                tab === 'favorites'
                  ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Star className="h-3.5 w-3.5 shrink-0" />
              最愛
            </button>
            <button
              type="button"
              onClick={() => setTab('hot')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                tab === 'hot'
                  ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Flame className="h-3.5 w-3.5 shrink-0" />
              熱門
            </button>
            <button
              type="button"
              onClick={() => setTab('bookmarks')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                tab === 'bookmarks'
                  ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5 shrink-0" />
              收藏
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                tab === 'history'
                  ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              紀錄
            </button>
          </div>
        </div>

        {/* Search / Direct Board & #AID Jump Input + Inline Sort Toggle */}
        {tab !== 'bookmarks' && (
          <form onSubmit={handleSearchSubmit} className="px-3 pt-2.5 pb-2">
            <div className="flex items-stretch gap-1.5">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={
                    tab === 'history'
                      ? '篩選瀏覽紀錄或貼上 #AID 網址...'
                      : '搜尋全站看板、#AID 代碼或網址...'
                  }
                  className={`w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2 pl-8 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs ${
                    filter ? 'pr-9' : 'pr-3'
                  }`}
                />
                {filter && (
                  <button
                    type="button"
                    onClick={() => setFilter('')}
                    aria-label="清除搜尋"
                    title="清除搜尋"
                    className="absolute right-0.5 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {tab === 'favorites' && !isBoardSearchMode && favorites.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  title={editMode ? '完成排序' : '排序或管理最愛'}
                  aria-label={editMode ? '完成排序' : '排序最愛'}
                  aria-pressed={editMode}
                  className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition active:scale-95 ${
                    editMode
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {editMode ? (
                    <>
                      <Check className="h-3.5 w-3.5 shrink-0" />
                      <span>完成</span>
                    </>
                  ) : (
                    <ArrowUpDown className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>
              )}
            </div>
            {parsedJump && parsedJump.board && (
              <button
                type="submit"
                className="mt-2 flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-[var(--accent-soft)] px-3 py-2 text-left text-xs font-semibold text-[var(--accent-strong)] transition active:scale-[0.99] hover:brightness-110"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    直達文章：{parsedJump.board} · {parsedJump.aid}
                  </span>
                </span>
                <span className="font-mono-num shrink-0 text-[0.6875rem] opacity-80">開啟 ↵</span>
              </button>
            )}
            {parsedJump && !parsedJump.board && (
              <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[0.6875rem] text-amber-200">
                已辨識文章代碼 <span className="font-mono-num font-bold">{parsedJump.aid}</span>
                ，請加上看板名稱（例：<span className="font-mono-num">{parsedJump.aid} Baseball</span>）
              </div>
            )}
          </form>
        )}

        {/* Zero-shift hairline indeterminate progress bar while syncing PTT favorites in background */}
        {tab === 'favorites' && syncingFavorites && (
          <div
            aria-label="正在同步 PTT 我的最愛"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-[var(--accent-soft)]"
          >
            <div className="minptt-indeterminate h-full w-2/5 rounded-full bg-[var(--accent)]" />
          </div>
        )}
      </div>

      {/* List Content */}
      <div ref={setListScrollEl} className="flex-1 overflow-x-hidden overflow-y-auto px-2 pb-4">
        <PullToRefreshIndicator
          pullDistance={ptr.pullDistance}
          state={ptr.state}
          isDragging={ptr.isDragging}
        />
        <div style={swipe.swipeStyle}>
          <div key={tabSlide.slideKey} className={tabSlide.className || undefined}>
        {/* Unified Full-Site Board Search Results (active on both Favorites & Hot tabs) */}
        {isBoardSearchMode && siteSearch && (
          <div className="space-y-3 pt-0.5">
            {/* Direct Jump & Live PTT Verification for Unlisted Board Names */}
            {canDirectJump && (
              <div className="px-0.5">
                {liveProbe?.status === 'found' ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-[var(--accent-soft)] px-2.5 py-2 transition">
                    <button
                      type="button"
                      onClick={() => onSelectBoard(liveProbe.board)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-[var(--accent-strong)]">
                          {liveProbe.board}
                        </span>
                        {liveProbe.className && (
                          <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
                            {liveProbe.className}
                          </span>
                        )}
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[0.625rem] font-semibold text-emerald-400">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          全站看板
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                        {liveProbe.subtitle}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavorite(liveProbe.board)}
                      title={isFavorite(liveProbe.board) ? '取消最愛' : '加入最愛'}
                      aria-label={isFavorite(liveProbe.board) ? '取消最愛' : '加入最愛'}
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition active:scale-95 ${
                        isFavorite(liveProbe.board)
                          ? 'text-amber-400 hover:bg-amber-500/10'
                          : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Star
                        className={`h-4 w-4 ${isFavorite(liveProbe.board) ? 'fill-current' : ''}`}
                      />
                    </button>
                  </div>
                ) : liveProbe?.status === 'not_found' ? (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                    找不到看板「<span className="font-semibold text-[var(--text-primary)]">{trimmed}</span>」，請確認英文看板名稱是否正確
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectBoard(trimmed)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-[var(--accent-soft)] px-3 py-2.5 text-left text-xs font-medium text-[var(--accent-strong)] transition active:scale-[0.99] hover:brightness-110"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">直接前往看板「{trimmed}」</span>
                    </span>
                    <span className="font-mono-num inline-flex shrink-0 items-center gap-1 text-[0.6875rem] opacity-85">
                      {liveProbe?.status === 'checking' ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          查詢全站...
                        </>
                      ) : (
                        'Enter ↵'
                      )}
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Matched Favorites Group */}
            {siteSearch.matchedFavorites.length > 0 && (
              <div>
                <div className="flex items-center justify-between px-2.5 pb-1 text-[0.6875rem] font-semibold text-[var(--text-muted)]">
                  <span>最愛看板</span>
                  <span className="font-mono-num">{siteSearch.matchedFavorites.length}</span>
                </div>
                <div className="space-y-0.5">
                  {siteSearch.matchedFavorites.map((board) => {
                    const active = selectedBoard.toLowerCase() === board.name.toLowerCase();
                    const fav = isFavorite(board.name);
                    return (
                      <div
                        key={`fav-${board.name}`}
                        className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                          active
                            ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                            : 'hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectBoard(board.name)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`truncate text-sm font-semibold ${
                                active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {board.name}
                            </span>
                            {board.className && (
                              <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
                                {board.className}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                            {board.title || '自訂最愛看板'}
                          </p>
                        </button>

                        <div className="ml-2 flex shrink-0 items-center gap-1.5">
                          {board.nuserRaw && (
                            <span
                              className={`font-mono-num rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold ${getHotnessColor(
                                board.nuser,
                                board.nuserRaw,
                              )}`}
                            >
                              {board.nuserRaw}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleFavorite(board.name)}
                            title={fav ? '取消最愛' : '加入最愛'}
                            aria-label={fav ? `取消最愛 ${board.name}` : `加入最愛 ${board.name}`}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg transition active:scale-95 ${
                              fav
                                ? 'text-amber-400 hover:bg-amber-500/10'
                                : 'text-[var(--text-muted)] opacity-60 hover:opacity-100'
                            }`}
                          >
                            <Star className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Matched Site Boards Group (Live HotBoards + Curated Directory) */}
            {siteSearch.matchedSiteBoards.length > 0 && (
              <div>
                <div className="flex items-center justify-between px-2.5 pb-1 text-[0.6875rem] font-semibold text-[var(--text-muted)]">
                  <span>全站看板</span>
                  <span className="font-mono-num">{siteSearch.matchedSiteBoards.length}</span>
                </div>
                <div className="space-y-0.5">
                  {siteSearch.matchedSiteBoards.map((board) => {
                    const active = selectedBoard.toLowerCase() === board.name.toLowerCase();
                    const fav = isFavorite(board.name);
                    return (
                      <div
                        key={`site-${board.name}`}
                        className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                          active
                            ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                            : 'hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectBoard(board.name)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`truncate text-sm font-semibold ${
                                active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {board.name}
                            </span>
                            {board.className && (
                              <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
                                {board.className}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                            {board.title}
                          </p>
                        </button>

                        <div className="ml-2 flex shrink-0 items-center gap-1.5">
                          {board.nuserRaw && (
                            <span
                              className={`font-mono-num rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold ${getHotnessColor(
                                board.nuser,
                                board.nuserRaw,
                              )}`}
                            >
                              {board.nuserRaw}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleFavorite(board.name)}
                            title={fav ? '取消最愛' : '加入最愛'}
                            aria-label={fav ? `取消最愛 ${board.name}` : `加入最愛 ${board.name}`}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg transition active:scale-95 ${
                              fav
                                ? 'text-amber-400 hover:bg-amber-500/10'
                                : 'text-[var(--text-muted)] opacity-60 hover:opacity-100'
                            }`}
                          >
                            <Star className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Empty State when no local matches and query isn't a valid direct-jump board name */}
            {siteSearch.matchedFavorites.length === 0 &&
              siteSearch.matchedSiteBoards.length === 0 &&
              !canDirectJump && (
                <div className="px-4 py-10 text-center">
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    找不到符合「{trimmed}」的看板
                  </p>
                  <p className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                    可輸入完整英文板名（如 NTUcourse）即時查詢 PTT 全站看板
                  </p>
                </div>
              )}
          </div>
        )}

        {tab === 'favorites' && !isBoardSearchMode && (
          <div className="space-y-0.5">
            {favorites.length === 0 ? (
              syncingFavorites && !isPttFavorites ? (
                <div className="space-y-2 p-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-12 animate-pulse rounded-xl bg-[var(--bg-elevated)]"
                    />
                  ))}
                </div>
              ) : (
                <div className="px-4 py-12 text-center">
                  <Star className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)] opacity-40" />
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    {bbs.isAuthenticated || isPttFavorites
                      ? 'PTT 我的最愛目前沒有看板'
                      : '尚未加入最愛看板'}
                  </p>
                  <p className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                    可至熱門看板或搜尋頁點擊 ★ 加入
                  </p>
                </div>
              )
            ) : (
              favorites.map((name) => {
                const info = hotMap.get(name.toLowerCase()) ?? getDirectoryBoard(name);
                const active = selectedBoard.toLowerCase() === name.toLowerCase();
                return (
                  <div
                    key={name}
                    className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBoard(info?.name || name)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`truncate text-sm font-semibold ${
                            active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {info?.name || name}
                        </span>
                        {info?.className && (
                          <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
                            {info.className}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                        {info?.title || '自訂最愛看板'}
                      </p>
                    </button>

                    <div className="ml-2 flex shrink-0 items-center gap-0.5">
                      {editMode ? (
                        <>
                          <button
                            type="button"
                            onClick={() => moveFavorite(name, -1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-elevated)]"
                            title="上移"
                            aria-label={`上移 ${name}`}
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveFavorite(name, 1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-elevated)]"
                            title="下移"
                            aria-label={`下移 ${name}`}
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleFavorite(name)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-rose-400 transition active:scale-95 hover:bg-rose-500/15"
                            title="移除最愛"
                            aria-label={`移除最愛 ${name}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        info?.nuserRaw && (
                          <span
                            className={`font-mono-num rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold ${getHotnessColor(
                              info.nuser,
                              info.nuserRaw,
                            )}`}
                          >
                            {info.nuserRaw}
                          </span>
                        )
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'hot' && !isBoardSearchMode && (
          <div className="space-y-0.5">
            {hotError && (
              <div className="m-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {hotError}
              </div>
            )}
            {loadingHot && hotBoards.length === 0 ? (
              <div className="space-y-2 p-2">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-12 animate-pulse rounded-xl bg-[var(--bg-elevated)]"
                  />
                ))}
              </div>
            ) : (
              hotBoards.map((board, idx) => {
                const active = selectedBoard.toLowerCase() === board.name.toLowerCase();
                const fav = isFavorite(board.name);
                return (
                  <div
                    key={board.name}
                    className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBoard(board.name)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num w-5 shrink-0 text-[0.625rem] text-[var(--text-muted)]">
                          {idx + 1}
                        </span>
                        <span
                          className={`truncate text-sm font-semibold ${
                            active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {board.name}
                        </span>
                        <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
                          {board.className}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate pl-6 text-xs text-[var(--text-secondary)]">
                        {board.title}
                      </p>
                    </button>

                    <div className="ml-2 flex shrink-0 items-center gap-1.5">
                      <span
                        className={`font-mono-num rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold ${getHotnessColor(
                          board.nuser,
                          board.nuserRaw,
                        )}`}
                      >
                        {board.nuserRaw || '-'}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(board.name)}
                        title={fav ? '取消最愛' : '加入最愛'}
                        aria-label={fav ? `取消最愛 ${board.name}` : `加入最愛 ${board.name}`}
                        className={`flex h-8 w-8 items-center justify-center rounded-lg transition active:scale-95 ${
                          fav
                            ? 'text-amber-400 hover:bg-amber-500/10'
                            : 'text-[var(--text-muted)] opacity-60 hover:opacity-100'
                        }`}
                      >
                        <Star className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'bookmarks' && (
          <div className="space-y-1 pt-2">
            {bookmarks.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Bookmark className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)] opacity-40" />
                <p className="text-xs font-medium text-[var(--text-secondary)]">尚未收藏任何文章</p>
                <p className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                  閱讀文章時點選書籤圖示，即可離線保留清單隨時重看
                </p>
              </div>
            ) : (
              bookmarks.map((bm) => (
                <div
                  key={`${bm.board}:${bm.id}`}
                  className="flex items-start justify-between gap-2 rounded-xl px-3 py-2.5 transition hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectBookmark(bm.board, bm.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5 text-[0.6875rem] text-[var(--accent-strong)]">
                      <span className="font-semibold">{bm.board}</span>
                      <span className="text-[var(--text-muted)]">· {bm.author}</span>
                      <span className="text-[var(--text-muted)]">· {bm.date}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs font-medium text-[var(--text-primary)]">
                      {bm.title}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleBookmark(bm)}
                    title="移除收藏"
                    aria-label="移除收藏"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition active:scale-95 hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-1 pt-1">
            {history.length > 0 && (
              <div className="flex items-center justify-between px-2.5 pb-1 text-[0.6875rem] text-[var(--text-muted)]">
                <span>最近閱讀 {history.length} 篇</span>
                <button
                  type="button"
                  onClick={clearHistory}
                  className="text-rose-400 hover:underline"
                >
                  清除紀錄
                </button>
              </div>
            )}
            {filteredHistory.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Clock className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)] opacity-40" />
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  {history.length === 0 ? '尚無瀏覽紀錄' : '找不到符合的瀏覽紀錄'}
                </p>
                {history.length === 0 && (
                  <p className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                    閱讀過的文章會自動保留最近 100 篇，方便隨時回頭查看
                  </p>
                )}
              </div>
            ) : (
              filteredHistory.map((item) => (
                <div
                  key={`${item.board}:${item.id}`}
                  className="flex items-start justify-between gap-2 rounded-xl px-3 py-2.5 transition hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectBookmark(item.board, item.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5 text-[0.6875rem] text-[var(--accent-strong)]">
                      <span className="font-semibold">{item.board}</span>
                      <span className="truncate text-[var(--text-muted)]">· {item.author}</span>
                      <span className="font-mono-num shrink-0 text-[var(--text-muted)]">
                        · {formatRelativeAge(Math.floor(item.visitedAt / 1000))}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs font-medium text-[var(--text-primary)]">
                      {item.title}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeHistoryItem(item.board, item.id)}
                    title="移除此筆紀錄"
                    aria-label="移除此筆紀錄"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition active:scale-95 hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
          </div>
        </div>
      </div>
    </div>
  );
}
