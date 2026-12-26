import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  Flame,
  Menu,
  Pin,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import type { ArticleSummary } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';

interface ArticleListProps {
  board: string;
  boardTitle?: string;
  articles: ArticleSummary[];
  pinnedArticles: ArticleSummary[];
  selectedArticleId: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  requiresOver18: boolean;
  activeQuery: string;
  hasMore: boolean;
  showMenuButton?: boolean;
  onOpenBoardsDrawer?: () => void;
  onSelectArticle: (article: ArticleSummary) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSearch: (q: string) => void;
  onConfirmOver18: () => void;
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

export function ArticleList({
  board,
  boardTitle,
  articles,
  pinnedArticles,
  selectedArticleId,
  loading,
  loadingMore,
  error,
  requiresOver18,
  activeQuery,
  hasMore,
  showMenuButton,
  onOpenBoardsDrawer,
  onSelectArticle,
  onRefresh,
  onLoadMore,
  onSearch,
  onConfirmOver18,
}: ArticleListProps) {
  const [searchOpen, setSearchOpen] = useState(Boolean(activeQuery));
  const [searchInput, setSearchInput] = useState(activeQuery);
  const [selectedCategory, setSelectedCategory] = useState<string>('__all__');
  const [showPinned, setShowPinned] = useState(false);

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

  // Reset category filter when switching board
  React.useEffect(() => {
    setSelectedCategory('__all__');
  }, [board]);

  // Extract top categories present in loaded articles (JPTT+ instant category pills!)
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

  const { visibleArticles, hiddenCount } = useMemo(() => {
    let hidden = 0;
    const blockedAuthorSet = new Set(blockedAuthors.map((a) => a.toLowerCase()));
    const lowerKeywords = blockedKeywords.map((k) => k.toLowerCase());

    const list = articles.filter((a) => {
      if (blockedAuthorSet.has(a.author.toLowerCase())) {
        hidden++;
        return false;
      }
      if (lowerKeywords.some((kw) => a.title.toLowerCase().includes(kw))) {
        hidden++;
        return false;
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
  }, [articles, blockedAuthors, blockedKeywords, selectedCategory]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    onSearch('');
    setSearchOpen(false);
  };

  const fav = isFavorite(board);

  return (
    <div className="flex h-full flex-col bg-[var(--bg-app)]">
      {/* Sticky Top Header */}
      <div className="pt-safe border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {showMenuButton && (
              <button
                type="button"
                onClick={onOpenBoardsDrawer}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] xl:hidden"
                title="切換看板"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-base font-bold tracking-tight text-[var(--text-primary)]">
                  {board}
                </h1>
                {activeQuery && (
                  <span className="max-w-[140px] truncate rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-strong)]">
                    搜: {activeQuery}
                  </span>
                )}
              </div>
              {boardTitle && (
                <p className="truncate text-[11px] text-[var(--text-muted)]">{boardTitle}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => toggleFavorite(board)}
              title={fav ? '從最愛移除' : '加入最愛'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)] ${
                fav ? 'text-amber-400' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Star className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="搜尋看板文章"
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)] ${
                searchOpen || activeQuery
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
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Collapsible Native PTT Search Bar */}
        {searchOpen && (
          <form onSubmit={handleSubmitSearch} className="border-t border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="搜尋標題、author:ID、recommend:50..."
                  autoFocus
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-1.5 pr-7 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:brightness-110"
              >
                搜尋
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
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
          </form>
        )}

        {/* Instant Category & Popularity Filter Chips */}
        {!requiresOver18 && articles.length > 0 && (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-2 text-[11px]">
            <button
              type="button"
              onClick={() => setSelectedCategory('__all__')}
              className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                selectedCategory === '__all__'
                  ? 'bg-[var(--accent)] text-slate-950'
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
                  ? 'bg-amber-500 text-slate-950'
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

      {/* Main Scrollable Feed */}
      <div className="flex-1 overflow-y-auto">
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
                className="mt-5 w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110"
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
                    key={art.id}
                    type="button"
                    disabled={art.isDeleted}
                    onClick={() => onSelectArticle(art)}
                    className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition hover:bg-[var(--bg-hover)] ${
                      selectedArticleId === art.id ? 'bg-[var(--bg-active)]' : ''
                    }`}
                  >
                    <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
                      置底
                    </span>
                    <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {art.title}
                    </span>
                    <span className="ml-auto shrink-0 text-[11px] text-[var(--text-muted)]">
                      {art.author}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Hidden Blacklist Notice */}
        {hiddenCount > 0 && (
          <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)]">
            <EyeOff className="h-3 w-3" />
            已依黑名單隱藏 {hiddenCount} 篇文章
          </div>
        )}

        {/* Article Rows (JPTT dense clarity + BePTT polish) */}
        {!requiresOver18 && visibleArticles.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {visibleArticles.map((art) => {
              const selected = selectedArticleId === art.id;
              const read = isRead(art.board, art.id);
              const titleWithoutCat = art.category
                ? art.title.replace(/^(?:(?:Re|Fw|R):\s*)?\[[^\]]+\]\s*/i, '')
                : art.title;

              return (
                <button
                  key={art.id}
                  type="button"
                  disabled={art.isDeleted}
                  onClick={() => onSelectArticle(art)}
                  className={`group flex w-full items-start gap-2.5 px-3 text-left transition ${
                    settings.compactList ? 'py-2' : 'py-2.5'
                  } ${
                    art.isDeleted
                      ? 'cursor-default opacity-45'
                      : selected
                        ? 'bg-[var(--bg-active)]'
                        : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {/* Push Count Pill */}
                  <div className="mt-0.5 flex w-10 shrink-0 justify-center">
                    <span
                      className={`font-mono-num inline-flex min-w-[34px] items-center justify-center rounded-md px-1 py-0.5 text-[11px] leading-tight ${getPushBadgeStyle(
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
                        settings.compactList ? 'text-[13.5px]' : 'text-[14.5px]'
                      } ${
                        read && !selected
                          ? 'font-normal text-[var(--text-secondary)]'
                          : 'font-medium text-[var(--text-primary)]'
                      }`}
                    >
                      {art.isReply && (
                        <span className="mr-1 inline-block rounded bg-[var(--bg-elevated)] px-1 py-0.5 align-middle text-[10px] font-semibold text-[var(--text-muted)]">
                          Re
                        </span>
                      )}
                      {art.category && (
                        <span className="mr-1.5 inline-block rounded bg-[var(--accent-soft)] px-1.5 py-0.5 align-middle text-[11px] font-semibold text-[var(--accent-strong)]">
                          {art.category}
                        </span>
                      )}
                      <span className="align-middle break-words">{titleWithoutCat}</span>
                    </div>

                    <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span className="truncate font-medium text-[var(--text-secondary)]">
                        {art.author}
                      </span>
                      <span className="font-mono-num shrink-0">{art.date}</span>
                      {art.aid && (
                        <span className="font-mono-num ml-auto hidden opacity-60 group-hover:inline sm:inline">
                          {art.aid}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Empty Filter Result */}
        {!requiresOver18 && !loading && articles.length > 0 && visibleArticles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            目前篩選條件下沒有文章，試著切回「全部」或載入更多舊文。
          </div>
        )}

        {!requiresOver18 && !loading && !error && articles.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-[var(--text-muted)]">
            {activeQuery ? `找不到符合「${activeQuery}」的文章` : '目前沒有可顯示的文章'}
          </div>
        )}

        {/* Load Older Pagination Button */}
        {!requiresOver18 && hasMore && articles.length > 0 && (
          <div className="p-4 text-center">
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className="w-full max-w-xs rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-elevated)] disabled:opacity-50"
            >
              {loadingMore ? '正在載入更早文章...' : '載入更早的文章'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
