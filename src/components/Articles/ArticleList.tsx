import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  EyeOff,
  Flame,
  Menu,
  PenSquare,
  Pin,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import type {
  ArticleSummary,
  HotArticleItem,
  HotArticlesMode,
  HotTimeWindow,
} from '../../../shared/types';
import { HOT_ARTICLES_BOARD } from '../../../shared/types';
import { parseArticleJumpTarget } from '../../../shared/aid';
import { formatRelativeAge } from '../../../shared/hotRank';
import { getThumbCacheKey, hydrateHotThumbnails } from '../../lib/hotThumbnailHydrator';
import { useBackHandler } from '../../lib/backButton';
import { useAppStore, type FontSizeScale } from '../../store/useAppStore';
import { usePullToRefresh, useSwipeBack } from '../../hooks/useMobileGestures';
import {
  PullToRefreshIndicator,
  SwipeBackEdgeBadge,
} from '../Layout/PullToRefreshIndicator';

export interface HotFeedMeta {
  scannedCount: number;
  skippedOver18Boards: string[];
  updatedAt: number;
}

interface ArticleListProps {
  board: string;
  boardTitle?: string;
  articles: ArticleSummary[];
  pinnedArticles: ArticleSummary[];
  selectedArticleKey: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  requiresOver18: boolean;
  activeQuery: string;
  hasMore: boolean;
  showMenuButton?: boolean;
  isHotFeed?: boolean;
  hotMode?: HotArticlesMode;
  hotMeta?: HotFeedMeta | null;
  isVisible?: boolean;
  scrollToTopSignal?: number;
  onHotModeChange?: (mode: HotArticlesMode) => void;
  onOpenHotFeed?: () => void;
  onOpenBoardsDrawer?: () => void;
  onSelectArticle: (article: ArticleSummary) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSearch: (q: string) => void;
  onConfirmOver18: () => void;
  onComposePost?: (board: string) => void;
  onJumpToArticle?: (board: string, articleId: string) => void;
}

function getPushBadgeStyle(pushRaw: string, score: number): string {
  if (pushRaw === '爆' || score >= 100) {
    return 'bg-rose-500/18 text-rose-400 border border-rose-500/30 font-bold';
  }
  if (score >= 50) {
    return 'bg-amber-500/16 text-amber-400 border border-amber-500/25 font-bold';
  }
  if (score >= 10) {
    return 'bg-amber-500/10 text-amber-300 font-semibold';
  }
  if (score > 0) {
    return 'bg-emerald-500/10 text-emerald-400 font-medium';
  }
  if (pushRaw.startsWith('X')) {
    return 'bg-slate-500/15 text-slate-400 border border-slate-500/20 font-bold';
  }
  return 'text-[var(--text-muted)]';
}

interface ArticleRowProps {
  article: ArticleSummary;
  selected: boolean;
  read: boolean;
  isHotFeed: boolean;
  compactList: boolean;
  fontSize: FontSizeScale;
  thumbKey: string;
  thumbUrl?: string;
  onSelect: (article: ArticleSummary) => void;
  onThumbError: (thumbKey: string) => void;
}

const ArticleRow = React.memo(function ArticleRow({
  article: art,
  selected,
  read,
  isHotFeed,
  compactList,
  fontSize,
  thumbKey,
  thumbUrl,
  onSelect,
  onThumbError,
}: ArticleRowProps) {
  const titleWithoutCat = art.category
    ? art.title.replace(/^(?:(?:Re|Fw|R):\s*)?\[[^\]]+\]\s*/i, '')
    : art.title;
  const hotItem = isHotFeed ? (art as HotArticleItem) : null;

  return (
    <button
      type="button"
      disabled={art.isDeleted}
      onClick={() => onSelect(art)}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: compactList ? 'auto 58px' : 'auto 74px',
      }}
      className={`group flex w-full items-start gap-2.5 px-3 text-left transition ${
        compactList ? 'py-2' : 'py-3'
      } ${
        art.isDeleted
          ? 'cursor-default opacity-45'
          : selected
            ? 'bg-[var(--bg-active)]'
            : 'active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      {/* Push Count Pill */}
      <div className="mt-0.5 flex w-10 shrink-0 justify-center">
        <span
          className={`font-mono-num inline-flex min-w-[34px] items-center justify-center rounded-md px-1 py-0.5 text-[0.6875rem] leading-tight ${getPushBadgeStyle(
            art.pushRaw,
            art.pushScore,
          )}`}
        >
          {art.pushRaw || '·'}
        </span>
      </div>

      {/* Title + Meta */}
      <div className="min-w-0 flex-1">
        <div
          className={`leading-snug ${
            compactList
              ? fontSize === 'xl'
                ? 'text-[0.96875rem]'
                : fontSize === 'lg'
                  ? 'text-[0.90625rem]'
                  : fontSize === 'sm'
                    ? 'text-[0.8125rem]'
                    : 'text-[0.84375rem]'
              : fontSize === 'xl'
                ? 'text-[1.0625rem]'
                : fontSize === 'lg'
                  ? 'text-[0.96875rem]'
                  : fontSize === 'sm'
                    ? 'text-[0.84375rem]'
                    : 'text-[0.90625rem]'
          } ${
            read && !selected
              ? 'font-normal text-[var(--text-secondary)]'
              : 'font-medium text-[var(--text-primary)]'
          }`}
        >
          {art.isReply && (
            <span className="mr-1 inline-block rounded bg-[var(--bg-elevated)] px-1 py-0.5 align-middle text-[0.625rem] font-semibold text-[var(--text-muted)]">
              Re
            </span>
          )}
          {art.category && (
            <span className="mr-1.5 inline-block rounded bg-[var(--accent-soft)] px-1.5 py-0.5 align-middle text-[0.6875rem] font-semibold text-[var(--accent-strong)]">
              {art.category}
            </span>
          )}
          <span className="align-middle break-words">{titleWithoutCat}</span>
        </div>

        <div className="mt-1 flex items-center gap-2 text-[0.6875rem] text-[var(--text-muted)]">
          {isHotFeed && (
            <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.65625rem] font-semibold text-[var(--accent-strong)]">
              {art.board}
            </span>
          )}
          <span className="truncate font-medium text-[var(--text-secondary)]">{art.author}</span>
          <span className="font-mono-num shrink-0">
            {hotItem?.createdAt ? formatRelativeAge(hotItem.createdAt) : art.date}
          </span>
          {art.aid && !thumbUrl && (
            <span className="font-mono-num ml-auto hidden opacity-60 group-hover:inline sm:inline">
              {art.aid}
            </span>
          )}
        </div>
      </div>

      {/* Right-side thumbnail preview for Hot Articles */}
      {thumbUrl && (
        <div className="mt-0.5 h-[56px] w-[74px] shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => onThumbError(thumbKey)}
            className="h-full w-full object-cover"
          />
        </div>
      )}
    </button>
  );
});

export function ArticleList({
  board,
  boardTitle,
  articles,
  pinnedArticles,
  selectedArticleKey,
  loading,
  loadingMore,
  error,
  requiresOver18,
  activeQuery,
  hasMore,
  showMenuButton,
  isHotFeed = false,
  hotMode = 'all',
  hotMeta = null,
  isVisible = true,
  scrollToTopSignal = 0,
  onHotModeChange,
  onOpenHotFeed,
  onOpenBoardsDrawer,
  onSelectArticle,
  onRefresh,
  onLoadMore,
  onSearch,
  onConfirmOver18,
  onComposePost,
  onJumpToArticle,
}: ArticleListProps) {
  const [searchOpen, setSearchOpen] = useState(Boolean(activeQuery));
  const [searchInput, setSearchInput] = useState(activeQuery);
  const [localHotFilter, setLocalHotFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('__all__');
  const [selectedHotBoard, setSelectedHotBoard] = useState<string>('__all__');
  const [hotTimeWindow, setHotTimeWindow] = useState<HotTimeWindow>('24h');
  const [showPinned, setShowPinned] = useState(false);
  const [hotThumbs, setHotThumbs] = useState<Record<string, string>>({});
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, true>>({});

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [feedScrollEl, setFeedScrollEl] = useState<HTMLDivElement | null>(null);
  const feedScrollElRef = useRef<HTMLDivElement | null>(null);
  feedScrollElRef.current = feedScrollEl;
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollPosMapRef = useRef<Map<string, number>>(new Map());
  const feedKey = `${board}:${hotMode}:${activeQuery}`;
  const feedKeyRef = useRef(feedKey);
  feedKeyRef.current = feedKey;
  const onSelectArticleRef = useRef(onSelectArticle);
  onSelectArticleRef.current = onSelectArticle;

  const handleSelectRow = useCallback((art: ArticleSummary) => {
    if (feedScrollElRef.current) {
      scrollPosMapRef.current.set(feedKeyRef.current, feedScrollElRef.current.scrollTop);
    }
    onSelectArticleRef.current(art);
  }, []);

  const handleThumbError = useCallback((thumbKey: string) => {
    setBrokenThumbs((prev) => (prev[thumbKey] ? prev : { ...prev, [thumbKey]: true }));
  }, []);

  const ptr = usePullToRefresh({
    target: feedScrollEl,
    onRefresh,
    refreshing: loading,
    enabled: !requiresOver18,
  });

  const edgeSwipe = useSwipeBack({
    target: rootEl,
    onBack: () => onOpenBoardsDrawer?.(),
    enabled: Boolean(onOpenBoardsDrawer),
    edgeOnly: true,
  });

  // Android back closes open search bar & clears active search query instead of leaving the board
  useBackHandler(isVisible && searchOpen, () => {
    setSearchOpen(false);
    if (isHotFeed) {
      setLocalHotFilter('');
    } else {
      setSearchInput('');
      if (activeQuery) onSearch('');
    }
  });

  // Restore saved scroll position when returning from Reader on mobile
  useLayoutEffect(() => {
    if (!isVisible || !feedScrollEl) return;
    const saved = scrollPosMapRef.current.get(feedKey);
    if (saved !== undefined && saved > 0) {
      feedScrollEl.scrollTop = saved;
    }
  }, [isVisible, feedKey, feedScrollEl]);

  // Smooth scroll to top when tapping active mobile nav tab
  useEffect(() => {
    if (scrollToTopSignal > 0) {
      feedScrollEl?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [scrollToTopSignal, feedScrollEl]);

  // Infinite scroll: automatically load older pages when approaching bottom
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !feedScrollEl || !hasMore || loadingMore || loading || requiresOver18) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onLoadMore();
        }
      },
      { root: feedScrollEl, rootMargin: '260px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loading, requiresOver18, onLoadMore, articles.length, feedScrollEl]);

  const {
    isFavorite,
    toggleFavorite,
    isRead,
    blockedAuthors,
    blockedKeywords,
    settings,
  } = useAppStore();

  // Keep local input synced if external search (like "同標題串") triggered
  React.useEffect(() => {
    setSearchInput(activeQuery);
    if (activeQuery) setSearchOpen(true);
  }, [activeQuery]);

  // Reset filters when switching board or hot mode
  React.useEffect(() => {
    setSelectedCategory('__all__');
    setSelectedHotBoard('__all__');
    setLocalHotFilter('');
    if (board === HOT_ARTICLES_BOARD) {
      setSearchOpen(false);
    }
  }, [board, hotMode]);

  // Extract top categories present in loaded articles for instant category pills
  const topCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of articles) {
      if (!a.isDeleted && a.category) {
        counts.set(a.category, (counts.get(a.category) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([cat]) => cat);
  }, [articles]);

  // Filter hot articles by selected time window (6h / 24h / 72h) instantaneously with 0 extra fetches
  const timeFilteredArticles = useMemo(() => {
    if (!isHotFeed) return articles;
    const maxHours = hotTimeWindow === '6h' ? 6 : hotTimeWindow === '24h' ? 24 : 72;
    const matched = articles.filter((a) => {
      const age = (a as HotArticleItem).ageHours;
      return typeof age === 'number' ? age <= maxHours : true;
    });
    return matched;
  }, [articles, isHotFeed, hotTimeWindow]);

  // Extract top boards represented in Hot Articles feed for 1-tap board slicing
  const topHotBoards = useMemo(() => {
    if (!isHotFeed) return [];
    const counts = new Map<string, number>();
    for (const a of timeFilteredArticles) {
      counts.set(a.board, (counts.get(a.board) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name]) => name);
  }, [timeFilteredArticles, isHotFeed]);

  const { visibleArticles, hiddenCount } = useMemo(() => {
    let hidden = 0;
    const blockedAuthorSet = new Set(blockedAuthors.map((a) => a.toLowerCase()));
    const lowerKeywords = blockedKeywords.map((k) => k.toLowerCase());
    const hotFilterLower = localHotFilter.trim().toLowerCase();
    const source = isHotFeed ? timeFilteredArticles : articles;

    const list = source.filter((a) => {
      if (blockedAuthorSet.has(a.author.toLowerCase())) {
        hidden++;
        return false;
      }
      if (lowerKeywords.some((kw) => a.title.toLowerCase().includes(kw))) {
        hidden++;
        return false;
      }
      if (isHotFeed) {
        if (selectedHotBoard !== '__all__' && a.board !== selectedHotBoard) {
          return false;
        }
        if (
          hotFilterLower &&
          !a.title.toLowerCase().includes(hotFilterLower) &&
          !a.board.toLowerCase().includes(hotFilterLower) &&
          !a.author.toLowerCase().includes(hotFilterLower)
        ) {
          return false;
        }
        return true;
      }
      if (selectedCategory === '__boom__') {
        return a.pushScore >= 100 || a.pushRaw === '爆';
      }
      if (selectedCategory === '__hot30__') {
        return a.pushScore >= 30;
      }
      if (selectedCategory !== '__all__') {
        return a.category === selectedCategory;
      }
      return true;
    });
    return { visibleArticles: list, hiddenCount: hidden };
  }, [
    articles,
    timeFilteredArticles,
    blockedAuthors,
    blockedKeywords,
    selectedCategory,
    selectedHotBoard,
    isHotFeed,
    localHotFilter,
  ]);

  const topVisibleHotKey = useMemo(() => {
    if (!isHotFeed) return '';
    return visibleArticles
      .slice(0, 14)
      .map((a) => `${a.board}:${a.id}`)
      .join('|');
  }, [isHotFeed, visibleArticles]);

  const topVisibleHotArticlesRef = useRef<ArticleSummary[]>([]);
  topVisibleHotArticlesRef.current = isHotFeed ? visibleArticles.slice(0, 14) : [];

  // Politely hydrate right-side image thumbnails for the currently visible top Hot Articles (48KB capped on native)
  useEffect(() => {
    if (!isHotFeed || !settings.autoLoadImages || !topVisibleHotKey) return;
    return hydrateHotThumbnails({
      articles: topVisibleHotArticlesRef.current,
      over18: settings.over18Confirmed,
      maxArticles: 14,
      concurrency: 3,
      onBatch: (updates) => {
        setHotThumbs((prev) => {
          let changed = false;
          for (const [key, url] of Object.entries(updates)) {
            if (prev[key] !== url) {
              changed = true;
              break;
            }
          }
          return changed ? { ...prev, ...updates } : prev;
        });
      },
    });
  }, [isHotFeed, topVisibleHotKey, settings.autoLoadImages, settings.over18Confirmed]);

  const parsedSearchJump = useMemo(
    () =>
      parseArticleJumpTarget(
        isHotFeed ? localHotFilter : searchInput,
        isHotFeed ? null : board,
      ),
    [isHotFeed, localHotFilter, searchInput, board],
  );

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedSearchJump && parsedSearchJump.board && onJumpToArticle) {
      onJumpToArticle(parsedSearchJump.board, parsedSearchJump.articleId);
      setSearchInput('');
      setLocalHotFilter('');
      setSearchOpen(false);
      return;
    }
    if (isHotFeed) return;
    onSearch(searchInput.trim());
  };

  const handleClearSearch = () => {
    if (isHotFeed) {
      setLocalHotFilter('');
      setSearchOpen(false);
      return;
    }
    setSearchInput('');
    onSearch('');
    setSearchOpen(false);
  };

  const fav = !isHotFeed && isFavorite(board);
  const hotSubtitle = useMemo(() => {
    if (!isHotFeed) return boardTitle;
    if (loading && articles.length === 0) return '正在直連 PTT 即時彙整高推文…';
    if (hotMeta && hotMeta.scannedCount > 0) {
      const updated = formatRelativeAge(Math.floor(hotMeta.updatedAt / 1000));
      return `已掃描 ${hotMeta.scannedCount} 個看板 · ${updated}更新`;
    }
    return hotMode === 'favorites'
      ? '聚合您的最愛看板近期熱議'
      : '即時彙整 PTT 熱門看板高推文';
  }, [isHotFeed, boardTitle, loading, articles.length, hotMeta, hotMode]);

  return (
    <div
      ref={setRootEl}
      className="relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-[var(--bg-app)]"
    >
      <SwipeBackEdgeBadge offsetX={edgeSwipe.offsetX} progress={edgeSwipe.progress} label="看板" />
      {/* Sticky Top Header */}
      <div className="pt-safe border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {showMenuButton && (
              <button
                type="button"
                onClick={onOpenBoardsDrawer}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)] xl:hidden"
                title="切換看板"
                aria-label="切換看板"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => feedScrollEl?.scrollTo({ top: 0, behavior: 'smooth' })}
              className="min-w-0 flex-1 text-left"
              title="點擊回到頂部"
            >
              <div className="flex items-center gap-1.5">
                {isHotFeed && <Flame className="h-4 w-4 shrink-0 text-rose-400" />}
                <h1 className="truncate text-base font-bold tracking-tight text-[var(--text-primary)]">
                  {isHotFeed ? '熱門文章' : board}
                </h1>
                {!isHotFeed && activeQuery && (
                  <span className="max-w-[140px] truncate rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--accent-strong)]">
                    搜: {activeQuery}
                  </span>
                )}
              </div>
              {hotSubtitle && (
                <p className="truncate text-[0.6875rem] text-[var(--text-muted)]">{hotSubtitle}</p>
              )}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {!isHotFeed && onOpenHotFeed && (
              <button
                type="button"
                onClick={onOpenHotFeed}
                title="檢視全站熱門文章"
                aria-label="檢視全站熱門文章"
                className="hidden h-9 w-9 items-center justify-center rounded-xl text-rose-400 transition active:scale-95 hover:bg-rose-500/12 md:flex xl:hidden"
              >
                <Flame className="h-4 w-4" />
              </button>
            )}
            {!isHotFeed && onComposePost && (
              <button
                type="button"
                onClick={() => onComposePost(board)}
                title={`在 ${board} 板發表文章`}
                aria-label="發表文章"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--accent-strong)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
              >
                <PenSquare className="h-4 w-4" />
              </button>
            )}
            {!isHotFeed && (
              <button
                type="button"
                onClick={() => toggleFavorite(board)}
                title={fav ? '從最愛移除' : '加入最愛'}
                aria-label={fav ? '從最愛移除' : '加入最愛'}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition active:scale-95 hover:bg-[var(--bg-hover)] ${
                  fav ? 'text-amber-400' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Star className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title={isHotFeed ? '過濾熱門文章標題或看板' : '搜尋看板文章'}
              aria-label={isHotFeed ? '過濾熱門文章' : '搜尋看板文章'}
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition active:scale-95 hover:bg-[var(--bg-hover)] ${
                searchOpen || activeQuery || localHotFilter
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              title="重新整理文章列表 (r)"
              aria-label="重新整理文章列表"
              className="hidden h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)] sm:flex"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Hot Feed Mode (All / Favorites) + Compact Time Window Filter (6h / 24h / 3天) */}
        {isHotFeed && onHotModeChange && (
          <div className="flex items-center justify-between gap-2 px-3 pb-2">
            <div className="grid flex-1 grid-cols-2 rounded-xl bg-[var(--bg-segment-track)] p-0.5 text-xs font-medium">
              {(
                [
                  { id: 'all', label: '全站熱門' },
                  { id: 'favorites', label: '最愛熱門' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onHotModeChange(m.id)}
                  className={`rounded-lg py-1.5 transition ${
                    hotMode === m.id
                      ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 items-center rounded-xl bg-[var(--bg-segment-track)] p-0.5 text-[0.6875rem] font-medium">
              {(
                [
                  { id: '6h', label: '6h' },
                  { id: '24h', label: '24h' },
                  { id: '72h', label: '3天' },
                ] as const
              ).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    setHotTimeWindow(w.id);
                    setSelectedHotBoard('__all__');
                  }}
                  className={`rounded-lg px-2 py-1.5 transition ${
                    hotTimeWindow === w.id
                      ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--accent-strong)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Collapsible Native PTT Search Bar (or Instant Local Filter in Hot Feed) */}
        {searchOpen && (
          <form onSubmit={handleSubmitSearch} className="border-t border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={isHotFeed ? localHotFilter : searchInput}
                  onChange={(e) =>
                    isHotFeed ? setLocalHotFilter(e.target.value) : setSearchInput(e.target.value)
                  }
                  placeholder={
                    isHotFeed
                      ? '篩選熱門文章，或貼上 #AID (看板) / 網址...'
                      : '搜尋標題、author:ID、#AID 或網址...'
                  }
                  autoFocus
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-1.5 pr-9 pl-8 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
                />
                {(isHotFeed ? localHotFilter : searchInput) && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label="清除搜尋"
                    className="absolute right-0.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {!isHotFeed && (
                <button
                  type="submit"
                  className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-110"
                >
                  搜尋
                </button>
              )}
            </div>
            {parsedSearchJump && parsedSearchJump.board && onJumpToArticle && (
              <button
                type="submit"
                className="mt-2 flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-[var(--accent-soft)] px-3 py-2 text-left text-xs font-semibold text-[var(--accent-strong)] transition active:scale-[0.99] hover:brightness-110"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    直達文章：{parsedSearchJump.board} · {parsedSearchJump.aid}
                  </span>
                </span>
                <span className="font-mono-num shrink-0 text-[0.6875rem] opacity-80">開啟 ↵</span>
              </button>
            )}
            {!isHotFeed && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[0.6875rem]">
                {[
                  { label: '爆文 (100+)', q: 'recommend:100' },
                  { label: '推文 50+', q: 'recommend:50' },
                  { label: '推文 20+', q: 'recommend:20' },
                  { label: '依作者搜', q: 'author:' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setSearchInput(preset.q);
                      if (!preset.q.endsWith(':')) {
                        onSearch(preset.q);
                      }
                    }}
                    className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}

        {/* Instant Board Filter Chips for Hot Feed */}
        {isHotFeed && topHotBoards.length > 1 && (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border-subtle)]/60 px-3 py-2 text-[0.6875rem]">
            <button
              type="button"
              onClick={() => setSelectedHotBoard('__all__')}
              className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                selectedHotBoard === '__all__'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              全部 ({timeFilteredArticles.length})
            </button>
            {topHotBoards.map((bName) => (
              <button
                key={bName}
                type="button"
                onClick={() => setSelectedHotBoard(bName === selectedHotBoard ? '__all__' : bName)}
                className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                  selectedHotBoard === bName
                    ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {bName}
              </button>
            ))}
          </div>
        )}

        {/* Instant Category & Popularity Filter Chips (Regular Board) */}
        {!isHotFeed && !requiresOver18 && articles.length > 0 && (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-2 text-[0.6875rem]">
            <button
              type="button"
              onClick={() => setSelectedCategory('__all__')}
              className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                selectedCategory === '__all__'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setSelectedCategory('__boom__')}
              className={`flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1 font-medium transition ${
                selectedCategory === '__boom__'
                  ? 'bg-rose-500 text-white'
                  : 'bg-[var(--bg-elevated)] text-rose-400 hover:bg-rose-500/15'
              }`}
            >
              <Flame className="h-3 w-3" />
              爆
            </button>
            <button
              type="button"
              onClick={() => setSelectedCategory('__hot30__')}
              className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                selectedCategory === '__hot30__'
                  ? 'bg-amber-500 text-[var(--accent-fg)]'
                  : 'bg-[var(--bg-elevated)] text-amber-400 hover:bg-amber-500/15'
              }`}
            >
              30推+
            </button>
            {topCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat === selectedCategory ? '__all__' : cat)}
                className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                  selectedCategory === cat
                    ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Main Scrollable Feed (Pull-to-Refresh + Scroll Preservation + Infinite Scroll) */}
      <div
        ref={setFeedScrollEl}
        onScroll={(e) => {
          if (isVisible) {
            scrollPosMapRef.current.set(feedKey, e.currentTarget.scrollTop);
          }
        }}
        className="flex-1 overflow-y-auto overscroll-y-contain"
      >
        <PullToRefreshIndicator
          pullDistance={ptr.pullDistance}
          state={ptr.state}
          isDragging={ptr.isDragging}
        />
        {/* 18+ Verification Gate */}
        {requiresOver18 && (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center shadow-xl">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                看板「{board}」包含十八歲以上內容
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                依 PTT 看板分級規定，進入本看板需確認您已年滿十八歲。確認後 MinPtt 會儲存在本機設定中，下次不再重複詢問。
              </p>
              <button
                type="button"
                onClick={onConfirmOver18}
                className="mt-5 w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition hover:brightness-110"
              >
                我已年滿 18 歲，進入看板
              </button>
            </div>
          </div>
        )}

        {/* Error Box */}
        {!requiresOver18 && error && (
          <div className="m-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-center text-xs text-rose-300">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-2 rounded-lg bg-rose-500/20 px-3 py-1 font-medium text-rose-200 hover:bg-rose-500/30"
            >
              重試
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {!requiresOver18 && loading && articles.length === 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-3.5 py-3">
                <div className="h-6 w-10 animate-pulse rounded-md bg-[var(--bg-elevated)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-4/5 animate-pulse rounded bg-[var(--bg-elevated)]" />
                  <div className="h-3 w-1/3 animate-pulse rounded bg-[var(--bg-elevated)]" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Pinned Announcements */}
        {!requiresOver18 && pinnedArticles.length > 0 && !activeQuery && (
          <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60">
            <button
              type="button"
              onClick={() => setShowPinned((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <span className="flex items-center gap-1.5">
                <Pin className="h-3.5 w-3.5 text-amber-400" />
                置底公告（{pinnedArticles.length}）
              </span>
              {showPinned ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {showPinned && (
              <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                {pinnedArticles.map((art) => (
                  <button
                    key={`${art.board}:${art.id}`}
                    type="button"
                    disabled={art.isDeleted}
                    onClick={() => onSelectArticle(art)}
                    className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition hover:bg-[var(--bg-hover)] ${
                      selectedArticleKey === `${art.board}:${art.id}` ? 'bg-[var(--bg-active)]' : ''
                    }`}
                  >
                    <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.625rem] font-bold text-amber-400">
                      置底
                    </span>
                    <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {art.title}
                    </span>
                    <span className="ml-auto shrink-0 text-[0.6875rem] text-[var(--text-muted)]">
                      {art.author}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Skipped 18+ Boards Banner in Hot Feed */}
        {isHotFeed && hotMeta && hotMeta.skippedOver18Boards.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-3.5 py-2 text-[0.6875rem] text-amber-200">
            <span className="min-w-0 truncate">
              已略過 {hotMeta.skippedOver18Boards.slice(0, 2).join('、')}
              {hotMeta.skippedOver18Boards.length > 2
                ? ` 等 ${hotMeta.skippedOver18Boards.length} 個`
                : ''}{' '}
              18+ 看板
            </span>
            <button
              type="button"
              onClick={onConfirmOver18}
              className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-[0.6875rem] font-bold text-[var(--accent-fg)] transition hover:brightness-110"
            >
              滿 18 歲並納入
            </button>
          </div>
        )}

        {/* Hidden Blacklist Notice */}
        {hiddenCount > 0 && (
          <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[0.6875rem] text-[var(--text-muted)]">
            <EyeOff className="h-3 w-3" />
            已依黑名單隱藏 {hiddenCount} 篇文章
          </div>
        )}

        {/* Article Rows */}
        {!requiresOver18 && visibleArticles.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {visibleArticles.map((art) => {
              const rowKey = `${art.board}:${art.id}`;
              const selected = selectedArticleKey === rowKey;
              const read = isRead(art.board, art.id);
              const thumbKey = isHotFeed ? getThumbCacheKey(art.board, art.id) : '';
              const thumbUrl =
                isHotFeed && settings.autoLoadImages && !brokenThumbs[thumbKey]
                  ? hotThumbs[thumbKey]
                  : undefined;

              return (
                <ArticleRow
                  key={rowKey}
                  article={art}
                  selected={selected}
                  read={read}
                  isHotFeed={isHotFeed}
                  compactList={settings.compactList}
                  fontSize={settings.fontSize}
                  thumbKey={thumbKey}
                  thumbUrl={thumbUrl}
                  onSelect={handleSelectRow}
                  onThumbError={handleThumbError}
                />
              );
            })}
          </div>
        )}

        {/* Empty Filter Result */}
        {!requiresOver18 && !loading && articles.length > 0 && visibleArticles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            {isHotFeed && hotTimeWindow === '6h'
              ? '近 6 小時內沒有符合的熱門文章，可切換到 24h 或 3天 查看。'
              : '目前篩選條件下沒有文章，試著切回「全部」或清除關鍵字。'}
          </div>
        )}

        {!requiresOver18 && !loading && !error && articles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            {isHotFeed && hotMode === 'favorites'
              ? '目前最愛看板中沒有近期高推文，請先收藏幾個活躍看板或切到「全站熱門」。'
              : activeQuery
                ? `找不到符合「${activeQuery}」的文章`
                : '目前沒有可顯示的文章'}
          </div>
        )}

        {/* Load Older Pagination Button + Infinite Scroll Sentinel */}
        {!requiresOver18 && hasMore && articles.length > 0 && (
          <div ref={loadMoreSentinelRef} className="p-4 text-center">
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className="w-full max-w-xs rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition active:scale-[0.98] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
            >
              {loadingMore ? '正在載入更早文章...' : '載入更早的文章'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
