import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Ban,
  Bookmark,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  EyeOff,
  Flame,
  Layers,
  Loader2,
  Menu,
  Pencil,
  PenSquare,
  Pin,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Star,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  ArticleSummary,
  BoardInfo,
  HotArticleItem,
  HotArticlesMode,
  HotTimeWindow,
} from '../../../shared/types';
import { HOT_ARTICLES_BOARD } from '../../../shared/types';
import { articleIdToAid, isValidArticleId, parseArticleJumpTarget } from '../../../shared/aid';
import { formatRelativeAge } from '../../../shared/hotRank';
import { getThumbCacheKey, hydrateHotThumbnails } from '../../lib/hotThumbnailHydrator';
import { isDemoMode } from '../../lib/demoMode';
import { useBackHandler } from '../../lib/backButton';
import { useAppStore, type FontSizeScale, type HotFeedLayout } from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { pttBbsSession } from '../../bbs/session';
import { shareArticleNative } from '../../native/pttNative';
import { usePullToRefresh } from '../../hooks/useMobileGestures';
import { useHorizontalSwipe, useTabSlideAnimation } from '../../hooks/useHorizontalSwipe';
import { useSheetSwipeDismiss } from '../../hooks/useSheetSwipeDismiss';
import {
  PullToRefreshIndicator,
  SwipeBackEdgeBadge,
} from '../Layout/PullToRefreshIndicator';

export const LONG_PRESS_DELAY_MS = 450;
export const LONG_PRESS_MOVE_THRESHOLD_PX = 10;
const HOT_GROUP_INITIAL_LIMIT = 4;

export function resolveDeletableArticleAid(
  article: Pick<ArticleSummary, 'id' | 'aid' | 'author' | 'isDeleted'>,
  isAuthenticated: boolean,
  username: string | null,
): string | null {
  if (article.isDeleted || !isAuthenticated || !username) return null;
  const userLower = username.trim().toLowerCase();
  const authorLower = article.author.trim().toLowerCase();
  if (!userLower || !authorLower || authorLower !== userLower) return null;
  const aid = article.aid?.trim() || articleIdToAid(article.id);
  return aid || null;
}

export interface HotFeedMeta {
  scannedCount: number;
  scannedBoards?: string[];
  skippedOver18Boards: string[];
  updatedAt: number;
}

interface HotBoardOption {
  name: string;
  count: number;
  isFavorite: boolean;
  maxHotScore: number;
  title?: string;
}

interface BoardFilterSheetProps {
  open: boolean;
  favoriteBoards: HotBoardOption[];
  otherHotBoards: HotBoardOption[];
  inactiveFavoriteBoards: Array<{ name: string; title?: string }>;
  selectedBoard: string;
  timeWindowLabel: string;
  totalArticlesCount: number;
  onSelectBoard: (board: string) => void;
  onClose: () => void;
}

function BoardFilterSheet({
  open,
  favoriteBoards,
  otherHotBoards,
  inactiveFavoriteBoards,
  selectedBoard,
  timeWindowLabel,
  totalArticlesCount,
  onSelectBoard,
  onClose,
}: BoardFilterSheetProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sheetSwipe = useSheetSwipeDismiss({
    enabled: open,
    onClose,
  });

  useEffect(() => {
    if (!open) {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const trimmed = query.trim().toLowerCase();

  const filteredFavorites = useMemo(() => {
    if (!trimmed) return favoriteBoards;
    return favoriteBoards.filter(
      (b) =>
        b.name.toLowerCase().includes(trimmed) ||
        (b.title ? b.title.toLowerCase().includes(trimmed) : false),
    );
  }, [favoriteBoards, trimmed]);

  const filteredOther = useMemo(() => {
    if (!trimmed) return otherHotBoards;
    return otherHotBoards.filter(
      (b) =>
        b.name.toLowerCase().includes(trimmed) ||
        (b.title ? b.title.toLowerCase().includes(trimmed) : false),
    );
  }, [otherHotBoards, trimmed]);

  const filteredInactiveFavs = useMemo(() => {
    if (!trimmed) return [];
    return inactiveFavoriteBoards.filter(
      (b) =>
        b.name.toLowerCase().includes(trimmed) ||
        (b.title ? b.title.toLowerCase().includes(trimmed) : false),
    );
  }, [inactiveFavoriteBoards, trimmed]);

  if (!open) return null;

  const totalBoardCount = favoriteBoards.length + otherHotBoards.length;
  const hasAnyMatches =
    filteredFavorites.length > 0 ||
    filteredOther.length > 0 ||
    filteredInactiveFavs.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="依看板篩選"
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        aria-hidden="true"
        style={sheetSwipe.backdropStyle}
        className="minptt-fade-in pointer-events-none absolute inset-0 bg-black/60 backdrop-blur-xs"
      />
      <div
        ref={sheetSwipe.sheetRef}
        style={sheetSwipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className="minptt-sheet-up pb-sheet-safe relative z-10 flex max-h-[84dvh] w-full max-w-lg flex-col rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl md:max-h-[75dvh] md:rounded-2xl md:border md:pb-0"
      >
        <div
          {...sheetSwipe.handleProps}
          data-sheet-grabber="true"
          className="flex w-full shrink-0 cursor-grab items-center justify-center py-3 touch-none active:cursor-grabbing md:hidden"
        >
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Header */}
        <div
          {...sheetSwipe.handleProps}
          className="flex cursor-grab items-center justify-between gap-2 px-4 pt-0.5 pb-2.5 select-none active:cursor-grabbing md:pt-3.5"
        >
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">依看板篩選</h2>
            <p className="text-[0.75rem] text-[var(--text-muted)]">
              近 {timeWindowLabel} 共 {totalBoardCount} 個看板 · {totalArticlesCount} 篇熱文
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉看板篩選"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Instant Search Input */}
        <div className="border-b border-[var(--border-subtle)] px-4 pb-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="篩選看板..."
              aria-label="篩選看板"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2 pr-9 pl-8.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="清除看板篩選關鍵字"
                className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {selectedBoard !== '__all__' && !trimmed && (
            <button
              type="button"
              onClick={() => {
                onSelectBoard('__all__');
                onClose();
              }}
              className="mt-2.5 flex min-h-[2.5rem] w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition active:scale-[0.99] hover:border-[var(--border-strong)]"
            >
              <span>顯示全部看板（取消目前篩選）</span>
              <span className="font-mono-num text-[0.75rem] text-[var(--text-muted)]">
                {totalArticlesCount}
              </span>
            </button>
          )}
        </div>

        {/* Grouped Board Grid */}
        <div
          ref={sheetSwipe.scrollRef}
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3"
        >
          {(filteredFavorites.length > 0 || filteredInactiveFavs.length > 0) && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                  <Star className="h-3.5 w-3.5 fill-current text-amber-400" />
                  <span>我的最愛看板</span>
                </h3>
                <span className="font-mono-num text-[0.6875rem] text-[var(--text-muted)]">
                  {filteredFavorites.length} 個有熱文
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {filteredFavorites.map((b) => {
                  const active = selectedBoard.toLowerCase() === b.name.toLowerCase();
                  return (
                    <button
                      key={b.name}
                      type="button"
                      onClick={() => {
                        onSelectBoard(b.name);
                        onClose();
                      }}
                      className={`flex min-h-[2.75rem] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition active:scale-[0.98] ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className="min-w-0 truncate text-xs font-semibold">{b.name}</span>
                      <span
                        className={`font-mono-num shrink-0 rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                          active
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {b.count}
                      </span>
                    </button>
                  );
                })}
                {filteredInactiveFavs.map((b) => (
                  <button
                    key={`inactive:${b.name}`}
                    type="button"
                    onClick={() => {
                      onSelectBoard(b.name);
                      onClose();
                    }}
                    className="flex min-h-[2.75rem] items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-left text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]"
                  >
                    <span className="min-w-0 truncate text-xs font-medium">{b.name}</span>
                    <span className="font-mono-num shrink-0 rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.6875rem]">
                      0
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {filteredOther.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                  <Flame className="h-3.5 w-3.5 text-rose-400" />
                  <span>其他熱門看板</span>
                </h3>
                <span className="font-mono-num text-[0.6875rem] text-[var(--text-muted)]">
                  {filteredOther.length} 個看板
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {filteredOther.map((b) => {
                  const active = selectedBoard.toLowerCase() === b.name.toLowerCase();
                  return (
                    <button
                      key={b.name}
                      type="button"
                      onClick={() => {
                        onSelectBoard(b.name);
                        onClose();
                      }}
                      className={`flex min-h-[2.75rem] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition active:scale-[0.98] ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className="min-w-0 truncate text-xs font-semibold">{b.name}</span>
                      <span
                        className={`font-mono-num shrink-0 rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                          active
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {b.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {!hasAnyMatches && (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {trimmed
                ? `找不到符合「${query.trim()}」的看板`
                : `近 ${timeWindowLabel} 內尚無可篩選的看板`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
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
  showBackButton?: boolean;
  showMenuButton?: boolean;
  isHotFeed?: boolean;
  hotMode?: HotArticlesMode;
  hotMeta?: HotFeedMeta | null;
  hotBoards?: BoardInfo[];
  hasPendingHotUpdate?: boolean;
  isVisible?: boolean;
  canSwipeBackToBoards?: boolean;
  scrollToTopSignal?: number;
  onHotModeChange?: (mode: HotArticlesMode) => void;
  onApplyPendingHotUpdate?: () => void;
  onScrollTopChange?: (scrollTop: number) => void;
  onOpenHotFeed?: () => void;
  onOpenBoard?: (board: string) => void;
  onOpenBoardsDrawer?: () => void;
  onSelectArticle: (article: ArticleSummary) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSearch: (q: string, targetBoard?: string) => void;
  onConfirmOver18: () => void;
  onComposePost?: (board: string) => void;
  onEditArticle?: (article: ArticleSummary) => void;
  onJumpToArticle?: (board: string, articleId: string) => void;
  onArticleDeleted?: (board: string, articleId: string) => void;
  onNotify?: (kind: 'ok' | 'err', message: string) => void;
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

function useRowLongPress(
  article: ArticleSummary,
  onSelect: (article: ArticleSummary) => void,
  onOpenActions: (article: ArticleSummary, source: 'touch' | 'contextmenu') => void,
  onLongPressTouchEnd: () => void,
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (article.isDeleted || e.touches.length !== 1) {
        clearTimer();
        startPosRef.current = null;
        return;
      }
      const touch = e.touches[0];
      startPosRef.current = { x: touch.clientX, y: touch.clientY };
      longPressFiredRef.current = false;
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        longPressFiredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 700;
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } catch {
          // ignore unsupported haptics
        }
        onOpenActions(article, 'touch');
      }, LONG_PRESS_DELAY_MS);
    },
    [article, clearTimer, onOpenActions],
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!timerRef.current || !startPosRef.current) return;
      if (e.touches.length !== 1) {
        clearTimer();
        startPosRef.current = null;
        return;
      }
      const dx = e.touches[0].clientX - startPosRef.current.x;
      const dy = e.touches[0].clientY - startPosRef.current.y;
      if (dx * dx + dy * dy > LONG_PRESS_MOVE_THRESHOLD_PX * LONG_PRESS_MOVE_THRESHOLD_PX) {
        clearTimer();
        startPosRef.current = null;
      }
    },
    [clearTimer],
  );

  const onTouchEndOrCancel = useCallback(
    (e: React.TouchEvent) => {
      clearTimer();
      startPosRef.current = null;
      if (longPressFiredRef.current) {
        if (e.cancelable) {
          e.preventDefault();
        }
        suppressClickUntilRef.current = Date.now() + 500;
        longPressFiredRef.current = false;
        onLongPressTouchEnd();
      }
    },
    [clearTimer, onLongPressTouchEnd],
  );

  const onClick = useCallback(
    (e: React.MouseEvent) => {
      if (longPressFiredRef.current || Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
        longPressFiredRef.current = false;
        suppressClickUntilRef.current = 0;
        return;
      }
      onSelect(article);
    },
    [article, onSelect],
  );

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (article.isDeleted) return;
      e.preventDefault();
      clearTimer();
      startPosRef.current = null;
      onOpenActions(article, 'contextmenu');
    },
    [article, clearTimer, onOpenActions],
  );

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: onTouchEndOrCancel,
    onTouchCancel: onTouchEndOrCancel,
    onClick,
    onContextMenu,
  };
}

interface ArticleRowProps {
  article: ArticleSummary;
  selected: boolean;
  read: boolean;
  bookmarked?: boolean;
  isHotFeed: boolean;
  showBoardBadge?: boolean;
  compactList: boolean;
  fontSize: FontSizeScale;
  thumbKey: string;
  thumbUrl?: string;
  onSelect: (article: ArticleSummary) => void;
  onOpenActions: (article: ArticleSummary, source: 'touch' | 'contextmenu') => void;
  onLongPressTouchEnd: () => void;
  onThumbError: (thumbKey: string) => void;
}

const ArticleRow = React.memo(function ArticleRow({
  article: art,
  selected,
  read,
  bookmarked = false,
  isHotFeed,
  showBoardBadge = true,
  compactList,
  fontSize,
  thumbKey,
  thumbUrl,
  onSelect,
  onOpenActions,
  onLongPressTouchEnd,
  onThumbError,
}: ArticleRowProps) {
  const titleWithoutCat = art.category
    ? art.title.replace(/^(?:(?:Re|Fw|R):\s*)?\[[^\]]+\]\s*/i, '')
    : art.title;
  const hotItem = isHotFeed ? (art as HotArticleItem) : null;
  const pressHandlers = useRowLongPress(art, onSelect, onOpenActions, onLongPressTouchEnd);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const thumbImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setThumbLoaded(false);
  }, [thumbUrl]);

  useEffect(() => {
    if (thumbUrl && thumbImgRef.current?.complete && thumbImgRef.current.naturalWidth > 0) {
      setThumbLoaded(true);
    }
  }, [thumbUrl]);

  return (
    <button
      type="button"
      disabled={art.isDeleted}
      {...pressHandlers}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: isHotFeed ? 'auto 78px' : compactList ? 'auto 58px' : 'auto 74px',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      }}
      className={`group flex w-full select-none items-start gap-2.5 px-3 text-left transition ${
        isHotFeed ? 'min-h-[4.875rem] py-2' : compactList ? 'py-2' : 'py-3'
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
          className={`leading-snug ${isHotFeed ? 'line-clamp-2' : ''} ${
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
          {isHotFeed && showBoardBadge && (
            <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.65625rem] font-semibold text-[var(--accent-strong)]">
              {art.board}
            </span>
          )}
          <span className="truncate font-medium text-[var(--text-secondary)]">{art.author}</span>
          <span className="font-mono-num shrink-0">
            {hotItem?.createdAt ? formatRelativeAge(hotItem.createdAt) : art.date}
          </span>
          {bookmarked && (
            <Bookmark
              aria-label="已收藏"
              className="h-3 w-3 shrink-0 fill-current text-amber-400"
            />
          )}
          {art.aid && !thumbUrl && (
            <span className="font-mono-num ml-auto hidden text-[var(--text-muted)] group-hover:inline sm:inline">
              {art.aid}
            </span>
          )}
        </div>
      </div>

      {/* Right-side thumbnail preview for Hot Articles */}
      {thumbUrl && (
        <div
          className={`mt-0.5 h-[3.75rem] w-[4.75rem] shrink-0 overflow-hidden rounded-lg transition-opacity duration-200 ${
            thumbLoaded
              ? 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-100'
              : 'opacity-0'
          }`}
        >
          <img
            ref={thumbImgRef}
            src={thumbUrl}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setThumbLoaded(true)}
            onError={() => onThumbError(thumbKey)}
            className="h-full w-full object-cover"
          />
        </div>
      )}
    </button>
  );
});

const PinnedArticleRow = React.memo(function PinnedArticleRow({
  article: art,
  selected,
  onSelect,
  onOpenActions,
  onLongPressTouchEnd,
}: {
  article: ArticleSummary;
  selected: boolean;
  onSelect: (article: ArticleSummary) => void;
  onOpenActions: (article: ArticleSummary, source: 'touch' | 'contextmenu') => void;
  onLongPressTouchEnd: () => void;
}) {
  const pressHandlers = useRowLongPress(art, onSelect, onOpenActions, onLongPressTouchEnd);

  return (
    <button
      type="button"
      disabled={art.isDeleted}
      {...pressHandlers}
      style={{
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      }}
      className={`flex w-full select-none items-center gap-2.5 px-3.5 py-2 text-left transition hover:bg-[var(--bg-hover)] ${
        selected ? 'bg-[var(--bg-active)]' : ''
      }`}
    >
      <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.625rem] font-bold text-amber-400">
        置底
      </span>
      <span className="truncate text-xs font-medium text-[var(--text-primary)]">{art.title}</span>
      <span className="ml-auto shrink-0 text-[0.6875rem] text-[var(--text-muted)]">{art.author}</span>
    </button>
  );
});

interface ArticleActionSheetProps {
  article: ArticleSummary;
  isHotFeed: boolean;
  isVisible: boolean;
  bookmarked: boolean;
  isBlockedAuthor: (author: string) => boolean;
  onToggleBookmark: (item: {
    id: string;
    board: string;
    title: string;
    author: string;
    date: string;
  }) => void;
  onAddBlockedAuthor: (author: string) => void;
  onRemoveBlockedAuthor: (author: string) => void;
  onSearch: (query: string, board?: string) => void;
  onEditArticle?: (article: ArticleSummary) => void;
  onArticleDeleted?: (board: string, articleId: string) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onClose: () => void;
}

function ArticleActionSheet({
  article: art,
  isHotFeed,
  isVisible,
  bookmarked,
  isBlockedAuthor,
  onToggleBookmark,
  onAddBlockedAuthor,
  onRemoveBlockedAuthor,
  onSearch,
  onEditArticle,
  onArticleDeleted,
  onNotify,
  onClose,
}: ArticleActionSheetProps) {
  const bbs = useBbsSession();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingArticle, setDeletingArticle] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const safeClose = useCallback(() => {
    if (deletingArticle) return;
    setConfirmDelete(false);
    setDeleteError(null);
    onClose();
  }, [deletingArticle, onClose]);

  const articleActionSwipe = useSheetSwipeDismiss({
    enabled: isVisible && !deletingArticle,
    onClose: safeClose,
  });

  // LIFO priority: Android back dismisses Article Action Bottom Sheet before other overlays
  useBackHandler(isVisible, () => {
    if (deletingArticle) return;
    if (confirmDelete) {
      setConfirmDelete(false);
      setDeleteError(null);
    } else {
      onClose();
    }
  });

  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingArticle) {
        safeClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVisible, deletingArticle, safeClose]);

  const authorClean = art.author.trim();
  const accountState = bbs.isAuthenticated
    ? 'connected'
    : (bbs.accountState ??
      (bbs.hasSavedCredentials
        ? bbs.status === 'connecting' || bbs.status === 'logging_in'
          ? 'reconnecting'
          : 'offline_ready'
        : 'logged_out'));
  const effectiveUser = bbs.effectiveUsername || bbs.username || null;
  const isSignedIn = accountState !== 'logged_out';
  const currentUserLower =
    isSignedIn && effectiveUser ? effectiveUser.trim().toLowerCase() : '';
  const isSelfAuthor = Boolean(
    currentUserLower && authorClean && authorClean.toLowerCase() === currentUserLower,
  );
  const canBlockAuthor = Boolean(authorClean && authorClean !== '-' && !isSelfAuthor);
  const authorBlocked = canBlockAuthor && isBlockedAuthor(authorClean);
  const resolvedAid = art.aid?.trim() || articleIdToAid(art.id);
  const deletableAid = resolveDeletableArticleAid(art, isSignedIn, effectiveUser);
  const canManageOwnArticle = Boolean(deletableAid && !isDemoMode());
  const shareUrl =
    art.url ||
    (isValidArticleId(art.id)
      ? `https://www.ptt.cc/bbs/${encodeURIComponent(art.board)}/${encodeURIComponent(art.id)}.html`
      : '');

  const handleConfirmDelete = async () => {
    if (!deletableAid || deletingArticle) return;
    setDeletingArticle(true);
    setDeleteError(null);
    try {
      await pttBbsSession.deleteArticle(art.board, deletableAid);
      setConfirmDelete(false);
      setDeleteError(null);
      onClose();
      if (onArticleDeleted) {
        onArticleDeleted(art.board, art.id);
      } else {
        onNotify('ok', '已刪除文章');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '刪除文章失敗，請稍後重試';
      setDeleteError(msg);
      onNotify('err', msg);
    } finally {
      setDeletingArticle(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="文章快捷選單"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      onClick={safeClose}
    >
      <div
        aria-hidden="true"
        style={articleActionSwipe.backdropStyle}
        className="minptt-fade-in pointer-events-none absolute inset-0 bg-black/60 backdrop-blur-xs"
      />
      <div
        ref={articleActionSwipe.sheetRef}
        style={articleActionSwipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className="minptt-sheet-up pb-sheet-safe relative z-10 flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 shadow-2xl sm:rounded-2xl sm:border sm:pt-3.5 sm:pb-4"
      >
        <div
          {...articleActionSwipe.handleProps}
          data-sheet-grabber="true"
          className="-mx-4 flex shrink-0 cursor-grab items-center justify-center py-3 touch-none active:cursor-grabbing sm:hidden"
        >
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        <div
          {...articleActionSwipe.handleProps}
          className="flex shrink-0 cursor-grab items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3 select-none active:cursor-grabbing"
        >
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-sm font-bold leading-snug text-[var(--text-primary)]">
              {art.title}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.75rem] text-[var(--text-muted)]">
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--accent-strong)]">
                {art.board}
              </span>
              {authorClean && (
                <span className="truncate font-medium text-[var(--text-secondary)]">
                  {authorClean}
                </span>
              )}
              {art.date && <span className="font-mono-num shrink-0">{art.date}</span>}
              {resolvedAid && (
                <span className="font-mono-num shrink-0 text-[var(--text-muted)]">{resolvedAid}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={deletingArticle}
            onClick={safeClose}
            aria-label="關閉文章選單"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          ref={articleActionSwipe.scrollRef}
          className="mt-2.5 flex-1 space-y-1 overflow-y-auto overscroll-contain pb-3 sm:pb-0"
        >
          {!art.id.startsWith('optimistic-') && (
            <button
              type="button"
              disabled={deletingArticle}
              onClick={() => {
                onToggleBookmark({
                  id: art.id,
                  board: art.board,
                  title: art.title,
                  author: art.author,
                  date: art.date,
                });
                safeClose();
                onNotify('ok', bookmarked ? '已取消收藏' : '已收藏文章');
              }}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Bookmark
                className={`h-4 w-4 shrink-0 ${
                  bookmarked ? 'fill-current text-amber-400' : 'text-amber-400'
                }`}
              />
              {bookmarked ? '取消收藏' : '收藏文章'}
            </button>
          )}

          {art.cleanTitle && (
            <button
              type="button"
              disabled={deletingArticle}
              onClick={() => {
                safeClose();
                onSearch(`thread:${art.cleanTitle}`, isHotFeed ? art.board : undefined);
              }}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Layers className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" />
              {isHotFeed ? `在 ${art.board} 搜尋同標題討論串` : '搜尋同標題討論串'}
            </button>
          )}

          {authorClean && authorClean !== '-' && (
            <button
              type="button"
              disabled={deletingArticle}
              onClick={() => {
                safeClose();
                onSearch(`author:${authorClean}`, isHotFeed ? art.board : undefined);
              }}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <User className="h-4 w-4 shrink-0 text-sky-400" />
              {isHotFeed
                ? `在 ${art.board} 搜尋 ${authorClean} 的文章`
                : `搜尋作者文章 (${authorClean})`}
            </button>
          )}

          {shareUrl && (
            <button
              type="button"
              disabled={deletingArticle}
              onClick={async () => {
                safeClose();
                const res = await shareArticleNative({
                  title: `${art.title} - ${art.board} | PTT`,
                  text: `[${art.board}] ${art.title}${resolvedAid ? ` (${resolvedAid})` : ''}`,
                  url: shareUrl,
                });
                if (res === 'copied') {
                  onNotify('ok', '已複製文章連結');
                }
              }}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Share2 className="h-4 w-4 shrink-0 text-emerald-400" />
              分享／複製文章網址
            </button>
          )}

          {canBlockAuthor && (
            <button
              type="button"
              disabled={deletingArticle}
              onClick={() => {
                if (authorBlocked) {
                  onRemoveBlockedAuthor(authorClean);
                  onNotify('ok', `已將 ${authorClean} 移出黑名單`);
                } else {
                  onAddBlockedAuthor(authorClean);
                  onNotify('ok', `已封鎖作者 ${authorClean}`);
                }
                safeClose();
              }}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-rose-400 transition active:bg-rose-500/15 hover:bg-rose-500/10 disabled:opacity-45"
            >
              <Ban className="h-4 w-4 shrink-0" />
              {authorBlocked
                ? `將 ${authorClean} 移出黑名單`
                : `封鎖作者 (${authorClean})`}
            </button>
          )}

          {canManageOwnArticle && (
            <div className="mt-1.5 space-y-1 border-t border-[var(--border-subtle)] pt-1.5">
              {!confirmDelete && (
                <button
                  type="button"
                  disabled={deletingArticle}
                  onClick={() => {
                    safeClose();
                    onEditArticle?.(art);
                  }}
                  className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                >
                  <Pencil className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" />
                  編輯文章
                </button>
              )}
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteError(null);
                  }}
                  className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-400 transition active:bg-rose-500/15 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  刪除文章
                </button>
              ) : (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3">
                  <p className="text-sm font-semibold text-rose-300">
                    確定要永久刪除這篇文章？
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    刪除後無法復原（{art.board} · {deletableAid}）
                  </p>
                  {deleteError && (
                    <p className="mt-2 rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-300">
                      {deleteError}
                    </p>
                  )}
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingArticle}
                      onClick={() => {
                        setConfirmDelete(false);
                        setDeleteError(null);
                      }}
                      className="flex h-10 flex-1 items-center justify-center rounded-xl bg-[var(--bg-elevated)] px-3 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={deletingArticle}
                      onClick={() => void handleConfirmDelete()}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-500 px-3 text-sm font-bold text-white transition active:scale-[0.98] hover:brightness-110 disabled:opacity-60"
                    >
                      {deletingArticle ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {!bbs.isAuthenticated ? '等待自動重連…' : '刪除文章中…'}
                        </>
                      ) : (
                        '確認刪除'
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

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
  showBackButton,
  showMenuButton,
  isHotFeed = false,
  hotMode = 'favorites',
  hotMeta = null,
  hotBoards = [],
  hasPendingHotUpdate = false,
  isVisible = true,
  canSwipeBackToBoards,
  scrollToTopSignal = 0,
  onHotModeChange,
  onApplyPendingHotUpdate,
  onScrollTopChange,
  onOpenHotFeed,
  onOpenBoard,
  onOpenBoardsDrawer,
  onSelectArticle,
  onRefresh,
  onLoadMore,
  onSearch,
  onConfirmOver18,
  onComposePost,
  onEditArticle,
  onJumpToArticle,
  onArticleDeleted,
  onNotify,
}: ArticleListProps) {
  const {
    favorites,
    isFavorite,
    toggleFavorite,
    isBookmarked,
    toggleBookmark,
    isRead,
    blockedAuthors,
    blockedKeywords,
    addBlockedAuthor,
    removeBlockedAuthor,
    isBlockedAuthor,
    settings,
    updateSettings,
  } = useAppStore();
  const [searchOpen, setSearchOpen] = useState(Boolean(activeQuery));
  const [searchInput, setSearchInput] = useState(activeQuery);
  const [localHotFilter, setLocalHotFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('__all__');
  const [selectedHotBoard, setSelectedHotBoard] = useState<string>('__all__');
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [hotTimeWindow, setHotTimeWindow] = useState<HotTimeWindow>('24h');
  const [expandedHotGroups, setExpandedHotGroups] = useState<Record<string, boolean>>({});
  const [showPinned, setShowPinned] = useState(false);
  const [hotThumbs, setHotThumbs] = useState<Record<string, string>>({});
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, true>>({});
  const [actionSheetArticle, setActionSheetArticle] = useState<ArticleSummary | null>(null);
  const [localToast, setLocalToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [ptrRefreshing, setPtrRefreshing] = useState(false);

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [feedScrollEl, setFeedScrollEl] = useState<HTMLDivElement | null>(null);
  const feedScrollElRef = useRef<HTMLDivElement | null>(null);
  feedScrollElRef.current = feedScrollEl;
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollPosMapRef = useRef<Map<string, number>>(new Map());
  const localToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionSheetArticleRef = useRef<ArticleSummary | null>(null);
  actionSheetArticleRef.current = actionSheetArticle;
  const ghostClickCleanupRef = useRef<(() => void) | null>(null);
  const hasFavorites = favorites.length > 0;
  const effectiveHotMode: HotArticlesMode = hasFavorites ? hotMode : 'all';
  const feedKey = `${board}:${effectiveHotMode}:${activeQuery}`;
  const feedKeyRef = useRef(feedKey);
  feedKeyRef.current = feedKey;
  const activeQueryRef = useRef(activeQuery);
  activeQueryRef.current = activeQuery;
  const onSelectArticleRef = useRef(onSelectArticle);
  onSelectArticleRef.current = onSelectArticle;

  const disarmGhostClickGuard = useCallback(() => {
    if (ghostClickCleanupRef.current) {
      ghostClickCleanupRef.current();
      ghostClickCleanupRef.current = null;
    }
  }, []);

  /**
   * Capture-phase window click suppressor for touch long-press release:
   * prevents the synthetic `click` synthesized on `touchend` from hitting the newly mounted
   * bottom-sheet backdrop (immediately dismissing the sheet) or accidentally clicking a sheet
   * action button under the user's finger. Disarms immediately after swallowing that single
   * ghost click, upon a new `touchstart` (user's deliberate tap in the sheet), or on timeout.
   */
  const armGhostClickGuard = useCallback(
    (windowMs: number) => {
      disarmGhostClickGuard();
      const expiresAt = Date.now() + windowMs;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        window.removeEventListener('click', onCaptureClick, true);
        window.removeEventListener('touchstart', onNextTouchStart, true);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (ghostClickCleanupRef.current === cleanup) {
          ghostClickCleanupRef.current = null;
        }
      };

      const onCaptureClick = (ev: MouseEvent) => {
        if (Date.now() <= expiresAt) {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
        }
        cleanup();
      };

      const onNextTouchStart = () => {
        cleanup();
      };

      window.addEventListener('click', onCaptureClick, true);
      window.addEventListener('touchstart', onNextTouchStart, true);
      timer = setTimeout(cleanup, windowMs);
      ghostClickCleanupRef.current = cleanup;
    },
    [disarmGhostClickGuard],
  );

  useEffect(() => {
    return () => {
      if (localToastTimerRef.current) clearTimeout(localToastTimerRef.current);
      disarmGhostClickGuard();
    };
  }, [disarmGhostClickGuard]);

  const notify = useCallback(
    (kind: 'ok' | 'err', text: string) => {
      if (onNotify) {
        onNotify(kind, text);
        return;
      }
      setLocalToast({ kind, text });
      if (localToastTimerRef.current) clearTimeout(localToastTimerRef.current);
      localToastTimerRef.current = setTimeout(() => {
        setLocalToast((cur) => (cur?.text === text ? null : cur));
      }, 3000);
    },
    [onNotify],
  );

  const handleSelectRow = useCallback((art: ArticleSummary) => {
    if (feedScrollElRef.current) {
      scrollPosMapRef.current.set(feedKeyRef.current, feedScrollElRef.current.scrollTop);
    }
    onSelectArticleRef.current(art);
  }, []);

  const handleOpenActions = useCallback(
    (art: ArticleSummary, source: 'touch' | 'contextmenu') => {
      if (art.isDeleted) return;
      if (source === 'touch') {
        armGhostClickGuard(2_000);
      }
      const cur = actionSheetArticleRef.current;
      if (cur && cur.board === art.board && cur.id === art.id) return;
      setActionSheetArticle(art);
    },
    [armGhostClickGuard],
  );

  const handleLongPressTouchEnd = useCallback(() => {
    armGhostClickGuard(500);
  }, [armGhostClickGuard]);

  const closeActionSheet = useCallback(() => {
    setActionSheetArticle(null);
  }, []);

  const handleThumbError = useCallback((thumbKey: string) => {
    setBrokenThumbs((prev) => (prev[thumbKey] ? prev : { ...prev, [thumbKey]: true }));
  }, []);

  const handlePtrRefresh = useCallback(() => {
    setPtrRefreshing(true);
    onRefresh();
  }, [onRefresh]);

  useEffect(() => {
    if (!ptrRefreshing) return;
    if (!loading) {
      const t = setTimeout(() => setPtrRefreshing(false), 120);
      return () => clearTimeout(t);
    }
  }, [ptrRefreshing, loading]);

  const ptr = usePullToRefresh({
    target: feedScrollEl,
    onRefresh: handlePtrRefresh,
    refreshing: ptrRefreshing && loading,
    enabled: isVisible && !requiresOver18 && actionSheetArticle === null && !boardPickerOpen,
  });

  // Tab order: [0] 我的最愛 | [1] 全站
  const hotModeIndex = effectiveHotMode === 'favorites' ? 0 : 1;

  const handleSwipeHotLeft = useCallback(() => {
    if (effectiveHotMode === 'favorites') {
      setSelectedHotBoard('__all__');
      onHotModeChange?.('all');
    }
  }, [effectiveHotMode, onHotModeChange]);

  const handleSwipeHotRight = useCallback(() => {
    if (effectiveHotMode === 'all' && hasFavorites) {
      setSelectedHotBoard('__all__');
      onHotModeChange?.('favorites');
    }
  }, [effectiveHotMode, hasFavorites, onHotModeChange]);

  const hotSwipe = useHorizontalSwipe({
    target: feedScrollEl,
    onSwipeLeft: handleSwipeHotLeft,
    onSwipeRight: handleSwipeHotRight,
    canSwipeLeft: effectiveHotMode === 'favorites',
    canSwipeRight: effectiveHotMode === 'all' && hasFavorites,
    enabled:
      isVisible &&
      isHotFeed &&
      Boolean(onHotModeChange) &&
      !requiresOver18 &&
      actionSheetArticle === null &&
      !boardPickerOpen,
  });

  const isMobileViewportDefault =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? !window.matchMedia('(min-width: 768px)').matches
      : true;
  const effectiveCanSwipeBackToBoards = canSwipeBackToBoards ?? isMobileViewportDefault;
  const boardBackSwipeEnabled =
    isVisible &&
    !isHotFeed &&
    Boolean(onOpenBoardsDrawer) &&
    effectiveCanSwipeBackToBoards &&
    actionSheetArticle === null &&
    !boardPickerOpen;

  const handleBoardBackSwipeRight = useCallback(() => {
    onOpenBoardsDrawer?.();
  }, [onOpenBoardsDrawer]);

  const boardBackSwipe = useHorizontalSwipe({
    target: rootEl,
    onSwipeRight: handleBoardBackSwipeRight,
    canSwipeRight: true,
    canSwipeLeft: false,
    edgeExclusionPx: 0,
    enabled: boardBackSwipeEnabled,
  });

  const hotTabSlide = useTabSlideAnimation(hotModeIndex, isHotFeed);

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

  // LIFO priority: Android back dismisses Board Filter Sheet before search bar
  useBackHandler(isVisible && boardPickerOpen, () => {
    setBoardPickerOpen(false);
  });

  // Release hidden search input focus when navigating away from the list on mobile
  useEffect(() => {
    if (!isVisible) {
      searchInputRef.current?.blur();
    }
  }, [isVisible]);

  // Restore saved scroll position when returning from Reader on mobile
  useLayoutEffect(() => {
    if (!isVisible || !feedScrollEl) return;
    const saved = scrollPosMapRef.current.get(feedKey);
    if (saved !== undefined) {
      feedScrollEl.scrollTop = saved;
    }
  }, [isVisible, feedKey, feedScrollEl]);

  // Smooth scroll to top when tapping active mobile nav tab or after publishing a post
  useEffect(() => {
    if (scrollToTopSignal > 0) {
      scrollPosMapRef.current.set(feedKeyRef.current, 0);
      onScrollTopChange?.(0);
      feedScrollEl?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [scrollToTopSignal, feedScrollEl, onScrollTopChange]);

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

  // Keep local input synced if external search (like "同標題串") triggered
  React.useEffect(() => {
    setSearchInput(activeQuery);
    if (activeQuery) setSearchOpen(true);
  }, [activeQuery]);

  // Reset filters & transient UI state when switching board or hot scope
  React.useEffect(() => {
    setSelectedCategory('__all__');
    setSelectedHotBoard('__all__');
    setBoardPickerOpen(false);
    setLocalHotFilter('');
    setExpandedHotGroups({});
    setShowPinned(false);
    setActionSheetArticle(null);
    if (board === HOT_ARTICLES_BOARD || !activeQueryRef.current) {
      setSearchOpen(false);
      setSearchInput('');
    }
  }, [board, hotMode]);

  const favoriteBoardSet = useMemo(
    () => new Set(favorites.map((b) => b.trim().toLowerCase()).filter(Boolean)),
    [favorites],
  );

  const boardTitleLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of hotBoards) {
      if (b.name && b.title) {
        map.set(b.name.toLowerCase(), b.title);
      }
    }
    return map;
  }, [hotBoards]);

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
    return articles.filter((a) => {
      const age = (a as HotArticleItem).ageHours;
      return typeof age === 'number' ? age <= maxHours : true;
    });
  }, [articles, isHotFeed, hotTimeWindow]);

  // Group boards represented in the current time window for compact quick chips (<= 3) and BoardFilterSheet
  const {
    favoriteHotBoardOptions,
    otherHotBoardOptions,
    inactiveFavoriteBoards,
    quickHotBoards,
    favoriteTimeFilteredCount,
    totalHotBoardCount,
    selectedHotBoardCount,
    hasWiderFavoriteArticles,
  } = useMemo(() => {
    if (!isHotFeed) {
      return {
        favoriteHotBoardOptions: [] as HotBoardOption[],
        otherHotBoardOptions: [] as HotBoardOption[],
        inactiveFavoriteBoards: [] as Array<{ name: string; title?: string }>,
        quickHotBoards: [] as HotBoardOption[],
        favoriteTimeFilteredCount: 0,
        totalHotBoardCount: 0,
        selectedHotBoardCount: 0,
        hasWiderFavoriteArticles: false,
      };
    }

    const byKey = new Map<string, HotBoardOption>();
    let favCount = 0;

    for (const a of timeFilteredArticles) {
      const key = a.board.toLowerCase();
      const isFav = favoriteBoardSet.has(key);
      if (isFav) favCount++;
      const score = (a as HotArticleItem).hotScore ?? a.pushScore;
      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
        if (score > existing.maxHotScore) existing.maxHotScore = score;
      } else {
        byKey.set(key, {
          name: a.board,
          count: 1,
          isFavorite: isFav,
          maxHotScore: score,
          title: boardTitleLookup.get(key),
        });
      }
    }

    const sortOptions = (a: HotBoardOption, b: HotBoardOption) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.maxHotScore - a.maxHotScore;
    };

    const allOptions = Array.from(byKey.values()).sort(sortOptions);
    const favOptions = allOptions.filter((b) => b.isFavorite);
    const otherOptions = allOptions.filter((b) => !b.isFavorite);

    const inactiveFavs = favorites
      .filter((name) => {
        const key = name.trim().toLowerCase();
        return key && !byKey.has(key);
      })
      .map((name) => ({ name, title: boardTitleLookup.get(name.toLowerCase()) }));

    // Strictly cap quick 1-tap chips to at most 3 hottest boards for the current scope
    const scopedPool = effectiveHotMode === 'favorites' ? favOptions : allOptions;
    const quick = scopedPool.slice(0, 3);

    const selectedCount =
      selectedHotBoard !== '__all__'
        ? (byKey.get(selectedHotBoard.toLowerCase())?.count ?? 0)
        : 0;

    const widerFavs =
      hotTimeWindow !== '72h' &&
      favCount === 0 &&
      articles.some((a) => favoriteBoardSet.has(a.board.toLowerCase()));

    return {
      favoriteHotBoardOptions: favOptions,
      otherHotBoardOptions: otherOptions,
      inactiveFavoriteBoards: inactiveFavs,
      quickHotBoards: quick,
      favoriteTimeFilteredCount: favCount,
      totalHotBoardCount: allOptions.length,
      selectedHotBoardCount: selectedCount,
      hasWiderFavoriteArticles: widerFavs,
    };
  }, [
    isHotFeed,
    timeFilteredArticles,
    favoriteBoardSet,
    boardTitleLookup,
    favorites,
    effectiveHotMode,
    selectedHotBoard,
    hotTimeWindow,
    articles,
  ]);

  const { visibleArticles, hiddenCount } = useMemo(() => {
    let hidden = 0;
    const blockedAuthorSet = new Set(blockedAuthors.map((a) => a.toLowerCase()));
    const lowerKeywords = blockedKeywords.map((k) => k.toLowerCase());
    const hotFilterLower = localHotFilter.trim().toLowerCase();
    const source = isHotFeed ? timeFilteredArticles : articles;
    const selectedHotBoardLower =
      selectedHotBoard !== '__all__' ? selectedHotBoard.toLowerCase() : '';

    const list = source.filter((a) => {
      if (isHotFeed) {
        if (selectedHotBoardLower) {
          if (a.board.toLowerCase() !== selectedHotBoardLower) return false;
        } else if (effectiveHotMode === 'favorites' && !favoriteBoardSet.has(a.board.toLowerCase())) {
          return false;
        }
      }
      if (blockedAuthorSet.has(a.author.toLowerCase())) {
        hidden++;
        return false;
      }
      if (lowerKeywords.some((kw) => a.title.toLowerCase().includes(kw))) {
        hidden++;
        return false;
      }
      if (isHotFeed) {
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
    effectiveHotMode,
    favoriteBoardSet,
    localHotFilter,
  ]);

  const isGroupedHotView =
    isHotFeed && selectedHotBoard === '__all__' && settings.hotFeedLayout === 'by-board';

  const hotBoardGroups = useMemo(() => {
    if (!isGroupedHotView || visibleArticles.length === 0) return [];
    const byKey = new Map<
      string,
      {
        key: string;
        board: string;
        title?: string;
        articles: ArticleSummary[];
        maxHotScore: number;
      }
    >();
    const favoriteOrderMap = new Map<string, number>();
    favorites.forEach((favBoard, idx) => {
      const k = favBoard.trim().toLowerCase();
      if (k && !favoriteOrderMap.has(k)) {
        favoriteOrderMap.set(k, idx);
      }
    });

    for (const art of visibleArticles) {
      const key = art.board.toLowerCase();
      const score = (art as HotArticleItem).hotScore ?? art.pushScore;
      const existing = byKey.get(key);
      if (existing) {
        existing.articles.push(art);
        if (score > existing.maxHotScore) existing.maxHotScore = score;
      } else {
        byKey.set(key, {
          key,
          board: art.board,
          title: boardTitleLookup.get(key),
          articles: [art],
          maxHotScore: score,
        });
      }
    }

    const groups = Array.from(byKey.values());
    groups.sort((a, b) => {
      if (effectiveHotMode === 'favorites') {
        const idxA = favoriteOrderMap.get(a.key);
        const idxB = favoriteOrderMap.get(b.key);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
      }
      if (b.maxHotScore !== a.maxHotScore) return b.maxHotScore - a.maxHotScore;
      return b.articles.length - a.articles.length;
    });

    return groups;
  }, [isGroupedHotView, visibleArticles, favorites, boardTitleLookup, effectiveHotMode]);

  const displayedHotArticles = useMemo(() => {
    if (!isHotFeed) return [] as ArticleSummary[];
    if (!isGroupedHotView) return visibleArticles;
    const out: ArticleSummary[] = [];
    for (const group of hotBoardGroups) {
      const limit = expandedHotGroups[group.key]
        ? group.articles.length
        : HOT_GROUP_INITIAL_LIMIT;
      for (let i = 0; i < Math.min(limit, group.articles.length); i++) {
        out.push(group.articles[i]);
      }
    }
    return out;
  }, [isHotFeed, isGroupedHotView, visibleArticles, hotBoardGroups, expandedHotGroups]);

  const topVisibleHotKey = useMemo(() => {
    if (!isHotFeed) return '';
    return displayedHotArticles
      .slice(0, 14)
      .map((a) => `${a.board}:${a.id}`)
      .join('|');
  }, [isHotFeed, displayedHotArticles]);

  const topVisibleHotArticlesRef = useRef<ArticleSummary[]>([]);
  topVisibleHotArticlesRef.current = isHotFeed ? displayedHotArticles.slice(0, 14) : [];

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
    searchInputRef.current?.blur();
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
  const hotTimeWindowLabel = hotTimeWindow === '6h' ? '6h' : hotTimeWindow === '24h' ? '24h' : '3天';
  const hotSubtitle = useMemo(() => {
    if (!isHotFeed) return boardTitle;
    if (loading && articles.length === 0) return '正在直連 PTT 即時彙整…';
    if (hotMeta && hotMeta.scannedCount > 0) {
      const updated = formatRelativeAge(Math.floor(hotMeta.updatedAt / 1000));
      return `已掃描 ${hotMeta.scannedCount} 看板 · ${updated}更新`;
    }
    return '即時彙整 PTT 熱門看板高推文';
  }, [isHotFeed, boardTitle, loading, articles.length, hotMeta]);

  return (
    <div
      ref={setRootEl}
      className="relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-[var(--bg-app)]"
    >
      <SwipeBackEdgeBadge
        offsetX={boardBackSwipeEnabled && boardBackSwipe.dragOffset > 0 ? boardBackSwipe.dragOffset : 0}
        progress={
          boardBackSwipeEnabled && boardBackSwipe.dragOffset > 0
            ? Math.min(1, boardBackSwipe.dragOffset / 56)
            : 0
        }
        label="看板"
      />
      {/* Sticky Top Header */}
      <div className="pt-safe relative border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {showBackButton ? (
              !isHotFeed && (
                <button
                  type="button"
                  onClick={onOpenBoardsDrawer}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-primary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
                  title="返回看板列表"
                  aria-label="返回看板列表"
                >
                  <ArrowLeft className="h-4.5 w-4.5" />
                </button>
              )
            ) : (
              showMenuButton && (
                <>
                  {!isHotFeed && (
                    <button
                      type="button"
                      onClick={onOpenBoardsDrawer}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-primary)] transition active:scale-95 hover:bg-[var(--bg-hover)] md:hidden"
                      title="返回看板列表"
                      aria-label="返回看板列表"
                    >
                      <ArrowLeft className="h-4.5 w-4.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenBoardsDrawer}
                    className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)] md:flex xl:hidden"
                    title="切換看板"
                    aria-label="切換看板"
                  >
                    <Menu className="h-4.5 w-4.5" />
                  </button>
                </>
              )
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

          <div className="flex shrink-0 items-center gap-1">
            {isHotFeed && (
              <div
                role="group"
                aria-label="時間範圍篩選"
                className="flex shrink-0 items-center rounded-xl bg-[var(--bg-segment-track)] p-0.5 text-[0.6875rem] font-medium"
              >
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
                    onClick={() => setHotTimeWindow(w.id)}
                    className={`min-h-[2rem] min-w-[2.25rem] rounded-lg px-2.5 py-1.5 transition ${
                      hotTimeWindow === w.id
                        ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--accent-strong)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            )}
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

        {/* Row 2: Unified Hot Feed Smart Filter Strip (★ 我的最愛 / 全站 / 依看板 Picker + <= 3 quick chips) */}
        {isHotFeed && (
          <div
            data-testid="hot-filter-strip"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border-subtle)]/60 px-3 py-2 text-xs"
          >
            {hasFavorites && (
              <button
                type="button"
                aria-pressed={effectiveHotMode === 'favorites' && selectedHotBoard === '__all__'}
                onClick={() => {
                  setSelectedHotBoard('__all__');
                  onHotModeChange?.('favorites');
                }}
                className={`inline-flex min-h-[2.125rem] shrink-0 items-center gap-1 rounded-full px-3 py-1.5 transition active:scale-95 ${
                  effectiveHotMode === 'favorites' && selectedHotBoard === '__all__'
                    ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)] shadow-xs'
                    : 'bg-[var(--bg-elevated)] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Star
                  className={`h-3 w-3 shrink-0 ${
                    effectiveHotMode === 'favorites' && selectedHotBoard === '__all__'
                      ? 'fill-current'
                      : 'text-amber-400'
                  }`}
                />
                <span>我的最愛</span>
                {favoriteTimeFilteredCount > 0 && (
                  <span className="font-mono-num text-[0.6875rem]">
                    ({favoriteTimeFilteredCount})
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              aria-pressed={effectiveHotMode === 'all' && selectedHotBoard === '__all__'}
              onClick={() => {
                setSelectedHotBoard('__all__');
                onHotModeChange?.('all');
              }}
              className={`inline-flex min-h-[2.125rem] shrink-0 items-center rounded-full px-3 py-1.5 transition active:scale-95 ${
                effectiveHotMode === 'all' && selectedHotBoard === '__all__'
                  ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)] shadow-xs'
                  : 'bg-[var(--bg-elevated)] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              全站
            </button>

            <span
              aria-hidden="true"
              className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]"
            />

            {selectedHotBoard === '__all__' && (
              <div
                role="group"
                aria-label="熱門文章排版"
                data-testid="hot-layout-toggle"
                className="inline-flex shrink-0 items-center rounded-full bg-[var(--bg-segment-track)] p-0.5 text-[0.75rem] font-medium"
              >
                {(
                  [
                    { id: 'mixed', label: '混搭' },
                    { id: 'by-board', label: '分區' },
                  ] as Array<{ id: HotFeedLayout; label: string }>
                ).map((opt) => {
                  const active = settings.hotFeedLayout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateSettings({ hotFeedLayout: opt.id })}
                      className={`min-h-[1.875rem] rounded-full px-2.5 py-1 transition ${
                        active
                          ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--accent-strong)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {selectedHotBoard !== '__all__' ? (
              <>
                <div className="inline-flex min-h-[2.125rem] shrink-0 items-center overflow-hidden rounded-full bg-[var(--text-primary)] text-[var(--bg-app)] shadow-xs">
                  <button
                    type="button"
                    onClick={() => setBoardPickerOpen(true)}
                    title="切換看板"
                    className="inline-flex min-h-[2.125rem] items-center gap-1 py-1.5 pr-1.5 pl-3 font-semibold transition hover:opacity-85"
                  >
                    <span>{selectedHotBoard}</span>
                    {selectedHotBoardCount > 0 && (
                      <span className="font-mono-num text-[0.6875rem]">
                        {selectedHotBoardCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedHotBoard('__all__')}
                    aria-label={`清除 ${selectedHotBoard} 看板篩選`}
                    title="清除看板篩選"
                    className="flex min-h-[2.125rem] min-w-[1.875rem] items-center justify-center py-1.5 pr-2.5 pl-1 transition hover:opacity-75"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {totalHotBoardCount > 1 && (
                  <button
                    type="button"
                    onClick={() => setBoardPickerOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={boardPickerOpen}
                    className="inline-flex min-h-[2.125rem] shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--text-secondary)] transition active:scale-95 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <span>依看板</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </button>
                )}
              </>
            ) : (
              <>
                {totalHotBoardCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setBoardPickerOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={boardPickerOpen}
                    className="inline-flex min-h-[2.125rem] shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--text-secondary)] transition active:scale-95 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <span>依看板</span>
                    <span className="font-mono-num text-[0.6875rem]">
                      ({totalHotBoardCount})
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </button>
                )}

                {quickHotBoards.map((b) => (
                  <button
                    key={b.name}
                    type="button"
                    data-quick-hot-board={b.name}
                    onClick={() => setSelectedHotBoard(b.name)}
                    className="inline-flex min-h-[2.125rem] shrink-0 items-center rounded-full bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)]"
                  >
                    {b.name}
                  </button>
                ))}
              </>
            )}
          </div>
        )}

        {/* Collapsible Native PTT Search Bar (or Instant Local Filter in Hot Feed) */}
        {searchOpen && (
          <form onSubmit={handleSubmitSearch} className="border-t border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  ref={searchInputRef}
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
                  autoFocus={isVisible && !activeQuery}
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
                    className="min-h-[2rem] rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1 text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}

        {/* Instant Category & Popularity Filter Chips (Regular Board) */}
        {!isHotFeed && !requiresOver18 && articles.length > 0 && (
          <div
            data-testid="board-category-strip"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-2 text-[0.6875rem]"
          >
            <button
              type="button"
              onClick={() => setSelectedCategory('__all__')}
              className={`inline-flex min-h-[2.125rem] shrink-0 items-center rounded-full px-3 py-1.5 font-medium transition ${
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
              className={`inline-flex min-h-[2.125rem] shrink-0 items-center gap-0.5 rounded-full px-3 py-1.5 font-medium transition ${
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
              className={`inline-flex min-h-[2.125rem] shrink-0 items-center rounded-full px-3 py-1.5 font-medium transition ${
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
                className={`inline-flex min-h-[2.125rem] shrink-0 items-center rounded-full px-3 py-1.5 font-medium transition ${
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

        {/* Zero-shift hairline indeterminate progress bar while refreshing existing list in background */}
        {loading && articles.length > 0 && (
          <div
            aria-label="正在更新列表"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-[var(--accent-soft)]"
          >
            <div className="minptt-indeterminate h-full w-2/5 rounded-full bg-[var(--accent)]" />
          </div>
        )}
      </div>

      {/* Main Scrollable Feed (Pull-to-Refresh + Scroll Preservation + Infinite Scroll) */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {isHotFeed && hasPendingHotUpdate && onApplyPendingHotUpdate && (
          <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-center px-3">
            <button
              type="button"
              onClick={onApplyPendingHotUpdate}
              className="minptt-fade-in pointer-events-auto inline-flex min-h-[2.25rem] items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-fg)] shadow-lg transition active:scale-95 hover:brightness-110"
            >
              <ArrowUp className="h-3.5 w-3.5 shrink-0" />
              <span>有最新熱門文章 · 點擊更新</span>
            </button>
          </div>
        )}
        <div
          ref={setFeedScrollEl}
          style={{ overflowAnchor: 'auto' }}
          onScroll={(e) => {
            const st = e.currentTarget.scrollTop;
            if (isVisible) {
              scrollPosMapRef.current.set(feedKey, st);
            }
            onScrollTopChange?.(st);
          }}
          className="flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain"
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

        {/* Swipeable + Directional Slide Feed Content (Hot: 我的最愛 ⇄ 全站; Regular Board: Swipe-right back to Boards) */}
        {!requiresOver18 && (
        <div
          data-swipe-drag-container={isHotFeed || boardBackSwipeEnabled ? 'true' : undefined}
          style={
            isHotFeed
              ? hotSwipe.swipeStyle
              : boardBackSwipeEnabled
                ? boardBackSwipe.swipeStyle
                : undefined
          }
        >
          <div
            key={hotTabSlide.slideKey}
            data-hot-tab-slide={isHotFeed ? hotTabSlide.direction ?? 'none' : undefined}
            className={isHotFeed && hotTabSlide.className ? hotTabSlide.className : undefined}
          >
        {/* Error Box */}
        {error && (
          <div className="m-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-center text-xs text-rose-300">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-2 min-h-[2.25rem] rounded-lg bg-rose-500/20 px-3.5 py-1.5 font-medium text-rose-200 hover:bg-rose-500/30"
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
              className="flex min-h-[2.5rem] w-full items-center justify-between px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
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
                  <PinnedArticleRow
                    key={`${art.board}:${art.id}`}
                    article={art}
                    selected={selectedArticleKey === `${art.board}:${art.id}`}
                    onSelect={handleSelectRow}
                    onOpenActions={handleOpenActions}
                    onLongPressTouchEnd={handleLongPressTouchEnd}
                  />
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

        {/* Article Rows (Mixed Flat List or Grouped-by-Board Sections) */}
        {!requiresOver18 && visibleArticles.length > 0 && (
          isGroupedHotView ? (
            <div className="px-2.5 pt-2.5 pb-3">
              {hotBoardGroups.map((group) => {
                const isExpanded = Boolean(expandedHotGroups[group.key]);
                const shownArticles = isExpanded
                  ? group.articles
                  : group.articles.slice(0, HOT_GROUP_INITIAL_LIMIT);
                const remainingCount = group.articles.length - HOT_GROUP_INITIAL_LIMIT;

                return (
                  <section
                    key={group.key}
                    data-testid={`hot-board-section-${group.board}`}
                    className="mb-3 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 last:mb-0"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)]/80 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h2 className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {group.board}
                          </h2>
                          <span className="font-mono-num shrink-0 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--text-secondary)]">
                            {group.articles.length} 篇
                          </span>
                        </div>
                        {group.title && (
                          <p className="mt-0.5 truncate text-[0.6875rem] text-[var(--text-muted)]">
                            {group.title}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenBoard ? onOpenBoard(group.board) : onSearch('', group.board)
                        }
                        className="inline-flex min-h-[2rem] shrink-0 items-center rounded-lg px-2 py-1 text-xs font-medium text-[var(--accent-strong)] transition active:scale-95 hover:bg-[var(--accent-soft)]"
                      >
                        進入看板 →
                      </button>
                    </div>

                    <div className="divide-y divide-[var(--border-subtle)]">
                      {shownArticles.map((art) => {
                        const rowKey = `${art.board}:${art.id}`;
                        const selected = selectedArticleKey === rowKey;
                        const read = isRead(art.board, art.id);
                        const bookmarked = isBookmarked(art.board, art.id);
                        const thumbKey = getThumbCacheKey(art.board, art.id);
                        const thumbUrl =
                          settings.autoLoadImages && !brokenThumbs[thumbKey]
                            ? hotThumbs[thumbKey]
                            : undefined;

                        return (
                          <ArticleRow
                            key={rowKey}
                            article={art}
                            selected={selected}
                            read={read}
                            bookmarked={bookmarked}
                            isHotFeed={true}
                            showBoardBadge={false}
                            compactList={settings.compactList}
                            fontSize={settings.fontSize}
                            thumbKey={thumbKey}
                            thumbUrl={thumbUrl}
                            onSelect={handleSelectRow}
                            onOpenActions={handleOpenActions}
                            onLongPressTouchEnd={handleLongPressTouchEnd}
                            onThumbError={handleThumbError}
                          />
                        );
                      })}
                    </div>

                    {remainingCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHotGroups((prev) => ({
                            ...prev,
                            [group.key]: !prev[group.key],
                          }))
                        }
                        className="flex min-h-[2.5rem] w-full items-center justify-center gap-1 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <span>
                          {isExpanded ? '收合' : `展開更多（還有 ${remainingCount} 篇）`}
                        </span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {visibleArticles.map((art) => {
                const rowKey = `${art.board}:${art.id}`;
                const selected = selectedArticleKey === rowKey;
                const read = isRead(art.board, art.id);
                const bookmarked = isBookmarked(art.board, art.id);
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
                    bookmarked={bookmarked}
                    isHotFeed={isHotFeed}
                    compactList={settings.compactList}
                    fontSize={settings.fontSize}
                    thumbKey={thumbKey}
                    thumbUrl={thumbUrl}
                    onSelect={handleSelectRow}
                    onOpenActions={handleOpenActions}
                    onLongPressTouchEnd={handleLongPressTouchEnd}
                    onThumbError={handleThumbError}
                  />
                );
              })}
            </div>
          )
        )}

        {/* Empty Filter Result */}
        {!requiresOver18 && !loading && articles.length > 0 && visibleArticles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            {isHotFeed ? (
              <div className="space-y-3">
                <p>
                  {selectedHotBoard !== '__all__'
                    ? `${selectedHotBoard} 在近 ${hotTimeWindowLabel} 內沒有符合的熱門文章。`
                    : effectiveHotMode === 'favorites'
                      ? hasWiderFavoriteArticles
                        ? `近 ${hotTimeWindowLabel} 內最愛看板沒有熱門文章。`
                        : '目前最愛看板在近期沒有符合的熱門文章。'
                      : hotTimeWindow === '6h'
                        ? '近 6 小時內沒有符合的熱門文章，可切換到 24h 或 3天 查看。'
                        : '目前篩選條件下沒有文章，試著清除關鍵字或切換時間範圍。'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {hotTimeWindow !== '72h' && (
                    <button
                      type="button"
                      onClick={() => setHotTimeWindow('72h')}
                      className="rounded-full bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                    >
                      切換到 3天
                    </button>
                  )}
                  {selectedHotBoard !== '__all__' && (
                    <button
                      type="button"
                      onClick={() => setSelectedHotBoard('__all__')}
                      className="rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-110"
                    >
                      清除看板篩選
                    </button>
                  )}
                  {selectedHotBoard === '__all__' && effectiveHotMode === 'favorites' && onHotModeChange && (
                    <button
                      type="button"
                      onClick={() => onHotModeChange('all')}
                      className="rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-110"
                    >
                      改看全站熱門
                    </button>
                  )}
                </div>
              </div>
            ) : (
              '目前篩選條件下沒有文章，試著切回「全部」或清除關鍵字。'
            )}
          </div>
        )}

        {!requiresOver18 && !loading && !error && articles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            {isHotFeed
              ? '目前沒有可顯示的熱門文章，下拉重新整理再試一次。'
              : activeQuery
                ? `找不到符合「${activeQuery}」的文章`
                : '目前沒有可顯示的文章'}
          </div>
        )}

        {/* Load Older Pagination Button + Infinite Scroll Sentinel */}
        {hasMore && articles.length > 0 && (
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
        )}
        </div>
      </div>

      {/* Standalone Toast Feedback Banner (used when parent does not provide onNotify) */}
      {localToast && (
        <div
          role="status"
          className={`minptt-fade-in pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border bg-[var(--bg-surface)]/95 px-4 py-2 text-xs font-semibold shadow-2xl backdrop-blur-md ${
            localToast.kind === 'err'
              ? 'border-rose-500/30 text-rose-300'
              : 'border-emerald-500/35 text-emerald-300'
          }`}
        >
          {localToast.text}
        </div>
      )}

      {/* Mobile Bottom Sheet / Desktop Dialog Board Picker for Hot Feed */}
      {isHotFeed && (
        <BoardFilterSheet
          open={boardPickerOpen}
          favoriteBoards={favoriteHotBoardOptions}
          otherHotBoards={otherHotBoardOptions}
          inactiveFavoriteBoards={inactiveFavoriteBoards}
          selectedBoard={selectedHotBoard}
          timeWindowLabel={hotTimeWindowLabel}
          totalArticlesCount={timeFilteredArticles.length}
          onSelectBoard={(nextBoard) => setSelectedHotBoard(nextBoard)}
          onClose={() => setBoardPickerOpen(false)}
        />
      )}

      {/* Long-Press / Right-Click Article Action Bottom Sheet (isolated useBbsSession) */}
      {actionSheetArticle && (
        <ArticleActionSheet
          key={`${actionSheetArticle.board}:${actionSheetArticle.id}`}
          article={actionSheetArticle}
          isHotFeed={isHotFeed}
          isVisible={isVisible}
          bookmarked={isBookmarked(actionSheetArticle.board, actionSheetArticle.id)}
          isBlockedAuthor={isBlockedAuthor}
          onToggleBookmark={toggleBookmark}
          onAddBlockedAuthor={addBlockedAuthor}
          onRemoveBlockedAuthor={removeBlockedAuthor}
          onSearch={onSearch}
          onEditArticle={onEditArticle}
          onArticleDeleted={onArticleDeleted}
          onNotify={notify}
          onClose={closeActionSheet}
        />
      )}
    </div>
  );
}
