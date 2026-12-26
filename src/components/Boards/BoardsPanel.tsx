import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Clock,
  CornerDownRight,
  Flame,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import type { BoardInfo } from '../../../shared/types';
import { HOT_ARTICLES_BOARD } from '../../../shared/types';
import { isValidBoardName, parseArticleJumpTarget } from '../../../shared/aid';
import { formatRelativeAge } from '../../../shared/hotRank';
import { useAppStore } from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { pttBbsSession } from '../../bbs/session';
import { usePullToRefresh } from '../../hooks/useMobileGestures';
import { PullToRefreshIndicator } from '../Layout/PullToRefreshIndicator';

export type BoardTab = 'favorites' | 'hot' | 'bookmarks' | 'history';

interface BoardsPanelProps {
  hotBoards: BoardInfo[];
  loadingHot: boolean;
  hotError: string | null;
  selectedBoard: string;
  activeTab?: BoardTab;
  onTabChange?: (tab: BoardTab) => void;
  onSelectBoard: (board: string) => void;
  onSelectBookmark: (board: string, articleId: string) => void;
  onRefreshHot: () => void;
  onOpenLogin: () => void;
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
  selectedBoard,
  activeTab: controlledTab,
  onTabChange,
  onSelectBoard,
  onSelectBookmark,
  onRefreshHot,
  onOpenLogin,
}: BoardsPanelProps) {
  const [internalTab, setInternalTab] = useState<BoardTab>('favorites');
  const tab = controlledTab ?? internalTab;
  const setTab = (next: BoardTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [filter, setFilter] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [syncingFavs, setSyncingFavs] = useState(false);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [listScrollEl, setListScrollEl] = useState<HTMLDivElement | null>(null);
  const ptr = usePullToRefresh({
    target: listScrollEl,
    onRefresh: onRefreshHot,
    refreshing: loadingHot,
    enabled: tab === 'favorites' || tab === 'hot',
  });

  const {
    favorites,
    bookmarks,
    history,
    toggleFavorite,
    mergeFavorites,
    moveFavorite,
    isFavorite,
    toggleBookmark,
    removeHistoryItem,
    clearHistory,
  } = useAppStore();
  const bbs = useBbsSession();

  const hotMap = useMemo(() => {
    const m = new Map<string, BoardInfo>();
    for (const b of hotBoards) {
      m.set(b.name.toLowerCase(), b);
    }
    return m;
  }, [hotBoards]);

  const trimmed = filter.trim();
  const lower = trimmed.toLowerCase();

  const filteredHot = useMemo(() => {
    if (!lower) return hotBoards;
    return hotBoards.filter(
      (b) =>
        b.name.toLowerCase().includes(lower) ||
        b.title.toLowerCase().includes(lower) ||
        b.className.toLowerCase().includes(lower),
    );
  }, [hotBoards, lower]);

  const filteredFavs = useMemo(() => {
    if (!lower) return favorites;
    return favorites.filter((name) => {
      const info = hotMap.get(name.toLowerCase());
      return (
        name.toLowerCase().includes(lower) ||
        (info && info.title.toLowerCase().includes(lower))
      );
    });
  }, [favorites, hotMap, lower]);

  const parsedJump = useMemo(
    () => parseArticleJumpTarget(trimmed, selectedBoard),
    [trimmed, selectedBoard],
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
    !parsedJump &&
    trimmed.length >= 2 &&
    isValidBoardName(trimmed) &&
    !hotBoards.some((b) => b.name.toLowerCase() === lower);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    if (parsedJump && parsedJump.board) {
      onSelectBookmark(parsedJump.board, parsedJump.articleId);
      setFilter('');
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

  const handleSyncPttFavorites = async () => {
    if (!bbs.isAuthenticated && !bbs.hasSavedCredentials) {
      onOpenLogin();
      return;
    }
    setSyncingFavs(true);
    setSyncToast(null);
    try {
      const synced = await pttBbsSession.fetchFavorites();
      if (synced.length > 0) {
        mergeFavorites(synced);
        setSyncToast(`已從 PTT 同步 ${synced.length} 個最愛看板`);
      } else {
        setSyncToast('目前 PTT 最愛清單為空');
      }
    } catch (err) {
      setSyncToast(err instanceof Error ? err.message : '同步失敗');
    } finally {
      setSyncingFavs(false);
      setTimeout(() => setSyncToast(null), 4000);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[var(--bg-surface)]">
      {/* Brand + Account Header */}
      <div className="pt-safe flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-sm font-black tracking-tight text-white shadow-sm shadow-emerald-600/25">
            M
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                MinPtt
              </span>
              <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[0.625rem] font-semibold text-[var(--accent-strong)]">
                無廣告
              </span>
            </div>
            <p className="text-[0.6875rem] text-[var(--text-muted)]">
              {bbs.isAuthenticated && bbs.username
                ? `已登入 · ${bbs.username}`
                : '免登入極速閱讀'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefreshHot}
            title="重新整理熱門看板"
            aria-label="重新整理熱門看板"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className={`h-4 w-4 ${loadingHot ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Quick Hot Articles Entry */}
      <div className="px-3 pt-3">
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

      {/* Search / Direct Board & #AID Jump Input */}
      {tab !== 'bookmarks' && (
        <form onSubmit={handleSearchSubmit} className="px-3 pt-2.5 pb-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={
                tab === 'history'
                  ? '篩選瀏覽紀錄或貼上 #AID 網址...'
                  : '看板名稱、#AID 代碼或 PTT 網址...'
              }
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2 pr-3 pl-8 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
            />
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
          {canDirectJump && (
            <button
              type="submit"
              className="mt-2 flex w-full items-center justify-between rounded-xl border border-emerald-500/30 bg-[var(--accent-soft)] px-3 py-2 text-left text-xs font-medium text-[var(--accent-strong)] transition hover:brightness-110"
            >
              <span>直接前往看板「{trimmed}」</span>
              <span className="font-mono-num text-[0.6875rem] opacity-80">Enter ↵</span>
            </button>
          )}
        </form>
      )}

      {/* Favorites toolbar */}
      {tab === 'favorites' && (
        <div className="flex items-center justify-between px-3.5 pb-1.5 text-[0.6875rem]">
          <button
            type="button"
            onClick={handleSyncPttFavorites}
            disabled={syncingFavs}
            className="flex items-center gap-1 text-[var(--accent-strong)] transition hover:underline disabled:opacity-50"
          >
            <Sparkles className={`h-3 w-3 ${syncingFavs ? 'animate-spin' : ''}`} />
            {bbs.isAuthenticated ? '從 PTT 同步最愛' : '登入同步 PTT 最愛'}
          </button>
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {editMode ? '完成排序' : '排序'}
          </button>
        </div>
      )}

      {syncToast && (
        <div className="mx-3 mb-2 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1.5 text-[0.6875rem] text-[var(--accent-strong)]">
          {syncToast}
        </div>
      )}

      {/* List Content */}
      <div ref={setListScrollEl} className="flex-1 overflow-y-auto px-2 pb-4">
        <PullToRefreshIndicator
          pullDistance={ptr.pullDistance}
          state={ptr.state}
          isDragging={ptr.isDragging}
        />
        {tab === 'favorites' && (
          <div className="space-y-0.5">
            {filteredFavs.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-[var(--text-muted)]">
                沒有符合的最愛看板，可以切換到「熱門」點擊星號加入！
              </div>
            ) : (
              filteredFavs.map((name) => {
                const info = hotMap.get(name.toLowerCase());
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

                    <div className="ml-2 flex shrink-0 items-center gap-1">
                      {editMode ? (
                        <>
                          <button
                            type="button"
                            onClick={() => moveFavorite(name, -1)}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                            title="上移"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveFavorite(name, 1)}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                            title="下移"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleFavorite(name)}
                            className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                            title="移除最愛"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

        {tab === 'hot' && (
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
              filteredHot.map((board, idx) => {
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
                        className={`rounded-lg p-1 transition ${
                          fav
                            ? 'text-amber-400 hover:bg-amber-500/10'
                            : 'text-[var(--text-muted)] opacity-60 hover:opacity-100'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${fav ? 'fill-current' : ''}`} />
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
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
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
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
