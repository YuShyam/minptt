import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Flame,
  Loader2,
  Mail,
  Settings,
  User,
  X,
} from 'lucide-react';
import type {
  ArticleDetail,
  ArticleSummary,
  BoardInfo,
  HotArticlesMode,
} from '../shared/types';
import { HOT_ARTICLES_BOARD } from '../shared/types';
import {
  aidToArticleId,
  articleIdToAid,
  extractTitleParts,
  isValidArticleId,
} from '../shared/aid';
import { App as CapApp } from '@capacitor/app';
import { isNativeApp } from './native/pttNative';
import { dispatchBackButton, useBackHandler } from './lib/backButton';
import { trackHeartbeat } from './lib/analytics';
import { pttBbsSession } from './bbs/session';
import {
  fetchArticleDetail,
  fetchBoardPage,
  fetchHotArticles,
  fetchHotBoards,
  fetchMissingFavoriteHotBoards,
  getStaleHotArticles,
  getStaleHotBoards,
} from './api/pttApi';
import { AppStoreProvider, useAppStore } from './store/useAppStore';
import { useBbsSession } from './hooks/useBbsSession';
import { BoardsPanel, type BoardTab } from './components/Boards/BoardsPanel';
import { ArticleList, type HotFeedMeta } from './components/Articles/ArticleList';
import { ArticleReader } from './components/Reader/ArticleReader';
import type { MailComposePrefill } from './components/Mail/MailPanel';
import type {
  PostComposerTarget,
  PublishedArticleInfo,
} from './components/Composer/PostComposerModal';
import { PwaInstallPrompt } from './components/Layout/PwaInstallPrompt';
import { DemoBanner } from './components/Layout/DemoBanner';
import { isDemoMode } from './lib/demoMode';
import { useAppUpdate } from './lib/update';
import { UpdateBanner } from './components/Update/UpdateBanner';

const LoginModal = React.lazy(() =>
  import('./components/Terminal/LoginModal').then((m) => ({ default: m.LoginModal })),
);
const MailPanel = React.lazy(() =>
  import('./components/Mail/MailPanel').then((m) => ({ default: m.MailPanel })),
);
const SettingsPanel = React.lazy(() =>
  import('./components/Settings/SettingsPanel').then((m) => ({ default: m.SettingsPanel })),
);
const PostComposerModal = React.lazy(() =>
  import('./components/Composer/PostComposerModal').then((m) => ({
    default: m.PostComposerModal,
  })),
);

function LazyPanelFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg-app)] text-[var(--text-muted)]">
      <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-strong)]" />
    </div>
  );
}

function LazyModalFallback() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-strong)]" />
      </div>
    </div>
  );
}

type MobileScreen = 'boards' | 'articles' | 'reader' | 'mail' | 'settings';

interface SelectedArticleRef {
  board: string;
  id: string;
}

interface ArticleMetaHint {
  title?: string;
  author?: string;
  date?: string;
}

export interface OptimisticPublishedArticle {
  summary: ArticleSummary;
  createdAt: number;
}

const OPTIMISTIC_ARTICLE_TTL_MS = 120_000;
const RECENTLY_DELETED_TTL_MS = 20_000;
export const HOT_UPDATE_SCROLL_DEFER_THRESHOLD = 120;

export function shouldDeferHotFeedUpdate(
  hadExistingArticles: boolean,
  scrollTop: number,
  currentArticles: ArticleSummary[],
  nextArticles: ArticleSummary[],
): boolean {
  if (!hadExistingArticles || scrollTop < HOT_UPDATE_SCROLL_DEFER_THRESHOLD) {
    return false;
  }
  if (nextArticles.length === 0) return false;
  const sig = (list: ArticleSummary[]) =>
    list
      .slice(0, 40)
      .map((a) => `${a.board}:${a.id}:${a.pushRaw}`)
      .join('|');
  return sig(currentArticles) !== sig(nextArticles);
}

export function formatOptimisticArticleDate(now = new Date()): string {
  const month = now.getMonth() + 1;
  const day = String(now.getDate()).padStart(2, '0');
  return `${month}/${day}`;
}

export function createOptimisticArticle(
  info: PublishedArticleInfo,
  now = new Date(),
): ArticleSummary {
  const board = info.board.trim();
  const title = info.title.trim();
  const author = info.author.trim();
  const { category, cleanTitle, isReply } = extractTitleParts(title);

  const rawAid = info.aid?.trim();
  const normalizedAid = rawAid ? (rawAid.startsWith('#') ? rawAid : `#${rawAid}`) : null;
  const rawArticleId = info.articleId?.trim();
  const resolvedArticleId =
    (rawArticleId && isValidArticleId(rawArticleId) ? rawArticleId : null) ||
    (normalizedAid ? aidToArticleId(normalizedAid) : null) ||
    `optimistic-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`;
  const resolvedAid =
    normalizedAid ||
    (isValidArticleId(resolvedArticleId) ? articleIdToAid(resolvedArticleId) : null);
  const url = isValidArticleId(resolvedArticleId)
    ? `https://www.ptt.cc/bbs/${encodeURIComponent(board)}/${encodeURIComponent(resolvedArticleId)}.html`
    : '';

  return {
    id: resolvedArticleId,
    board,
    title,
    category,
    cleanTitle,
    isReply,
    author,
    date: formatOptimisticArticleDate(now),
    pushRaw: '',
    pushScore: 0,
    url,
    aid: resolvedAid,
    isPinned: false,
    isDeleted: false,
  };
}

function normalizeArticleTitleForMatch(title: string): string {
  return title.replace(/\s+/g, '').trim().toLowerCase();
}

/**
 * Reconciles optimistically prepended published posts with refreshed board articles from www.ptt.cc:
 * - Retains pending optimistic rows for the target board until www.ptt.cc returns the real article
 * - Deduplicates immediately once matched by exact articleId, #AID, or author + normalized title
 * - Preserves pending optimistic rows belonging to other boards untouched
 */
export function reconcileOptimisticArticles(
  realArticles: ArticleSummary[],
  optimistic: OptimisticPublishedArticle[],
  board: string,
  nowMs = Date.now(),
): {
  mergedArticles: ArticleSummary[];
  remainingOptimistic: OptimisticPublishedArticle[];
} {
  if (optimistic.length === 0) {
    return { mergedArticles: realArticles, remainingOptimistic: [] };
  }

  const boardLower = board.toLowerCase();
  const usedRealIndices = new Set<number>();
  const remainingOptimistic: OptimisticPublishedArticle[] = [];
  const prependForBoard: ArticleSummary[] = [];

  for (const entry of optimistic) {
    if (nowMs - entry.createdAt > OPTIMISTIC_ARTICLE_TTL_MS) {
      continue;
    }
    if (entry.summary.board.toLowerCase() !== boardLower) {
      remainingOptimistic.push(entry);
      continue;
    }

    const opt = entry.summary;
    const optHasRealId = isValidArticleId(opt.id);
    const optAuthorLower = opt.author.trim().toLowerCase();
    const optTitleNorm = normalizeArticleTitleForMatch(opt.title);

    let matchedIdx = -1;
    for (let i = 0; i < realArticles.length; i++) {
      if (usedRealIndices.has(i)) continue;
      const real = realArticles[i];
      if (real.board.toLowerCase() !== boardLower) continue;

      if (optHasRealId && real.id === opt.id) {
        matchedIdx = i;
        break;
      }
      if (opt.aid && real.aid && real.aid === opt.aid) {
        matchedIdx = i;
        break;
      }
      if (
        !real.isDeleted &&
        optAuthorLower &&
        real.author.trim().toLowerCase() === optAuthorLower &&
        optTitleNorm &&
        normalizeArticleTitleForMatch(real.title) === optTitleNorm
      ) {
        matchedIdx = i;
        break;
      }
    }

    if (matchedIdx >= 0) {
      usedRealIndices.add(matchedIdx);
    } else {
      remainingOptimistic.push(entry);
      prependForBoard.push(opt);
    }
  }

  if (prependForBoard.length === 0) {
    return { mergedArticles: realArticles, remainingOptimistic };
  }

  const prependIds = new Set(prependForBoard.map((a) => `${a.board.toLowerCase()}:${a.id}`));
  const dedupedReal = realArticles.filter(
    (a) => !prependIds.has(`${a.board.toLowerCase()}:${a.id}`),
  );

  return {
    mergedArticles: [...prependForBoard, ...dedupedReal],
    remainingOptimistic,
  };
}

function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseHashRoute(): { board: string; article: SelectedArticleRef | null } {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  if (!hash) return { board: HOT_ARTICLES_BOARD, article: null };
  const parts = hash.split('/').filter(Boolean);
  const first = safeDecodeURIComponent(parts[0] || HOT_ARTICLES_BOARD);
  if (first === '_hot' || first === HOT_ARTICLES_BOARD) {
    const artBoard = parts[1] ? safeDecodeURIComponent(parts[1]) : null;
    const artId = parts[2] ? safeDecodeURIComponent(parts[2]) : null;
    return {
      board: HOT_ARTICLES_BOARD,
      article: artBoard && artId ? { board: artBoard, id: artId } : null,
    };
  }
  const articleId = parts[1] ? safeDecodeURIComponent(parts[1]) : null;
  return {
    board: first,
    article: articleId ? { board: first, id: articleId } : null,
  };
}

function MinPttAppShell() {
  const initialRoute = useMemo(() => parseHashRoute(), []);
  const {
    settings,
    favorites,
    pttFavoritesOwner,
    bookmarks,
    history,
    updateSettings,
    recordArticleVisit,
    syncPttFavorites,
    clearPttFavorites,
    setFavoriteSyncDelegate,
  } = useAppStore();
  const bbs = useBbsSession();
  const appUpdate = useAppUpdate();
  const demoMode = isDemoMode();
  const settingsAppUpdate = useMemo(
    () => ({
      enabled: appUpdate.enabled,
      status: appUpdate.status,
      update: appUpdate.update,
      currentVersion: appUpdate.currentVersion,
      checkNow: appUpdate.checkNow,
      openDownload: appUpdate.openDownload,
    }),
    [
      appUpdate.enabled,
      appUpdate.status,
      appUpdate.update,
      appUpdate.currentVersion,
      appUpdate.checkNow,
      appUpdate.openDownload,
    ],
  );

  // Hot boards (SWR instant hydrate from last session)
  const [hotBoards, setHotBoards] = useState<BoardInfo[]>(() => getStaleHotBoards());
  const [loadingHot, setLoadingHot] = useState(false);
  const [hotError, setHotError] = useState<string | null>(null);
  const [syncingFavorites, setSyncingFavorites] = useState(false);
  const [boardTab, setBoardTab] = useState<BoardTab>('favorites');

  // Active board & articles (SWR instant hydrate when launching into Hot Articles)
  const initialStaleHot = useMemo(
    () =>
      initialRoute.board === HOT_ARTICLES_BOARD
        ? getStaleHotArticles('all', settings.over18Confirmed)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [selectedBoard, setSelectedBoard] = useState<string>(initialRoute.board);
  const [hotMode, setHotMode] = useState<HotArticlesMode>(() =>
    favorites.length > 0 ? 'favorites' : 'all',
  );
  const [hotMeta, setHotMeta] = useState<HotFeedMeta | null>(() =>
    initialStaleHot
      ? {
          scannedCount: initialStaleHot.scannedBoards.length,
          scannedBoards: initialStaleHot.scannedBoards,
          skippedOver18Boards: initialStaleHot.skippedOver18Boards,
          updatedAt: initialStaleHot.updatedAt,
        }
      : null,
  );
  const hotMetaRef = useRef(hotMeta);
  hotMetaRef.current = hotMeta;
  const [activeQuery, setActiveQuery] = useState<string>('');
  const [articles, setArticles] = useState<ArticleSummary[]>(() => initialStaleHot?.articles ?? []);
  const [pinnedArticles, setPinnedArticles] = useState<ArticleSummary[]>([]);
  const [prevPage, setPrevPage] = useState<number | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [requiresOver18, setRequiresOver18] = useState(false);
  const [pendingHotUpdate, setPendingHotUpdate] = useState<{
    articles: ArticleSummary[];
    meta: HotFeedMeta;
  } | null>(null);
  const pendingHotUpdateRef = useRef(pendingHotUpdate);
  pendingHotUpdateRef.current = pendingHotUpdate;

  // Active article reader
  const [selectedArticle, setSelectedArticle] = useState<SelectedArticleRef | null>(
    initialRoute.article,
  );
  const [articleDetail, setArticleDetail] = useState<ArticleDetail | null>(null);
  const [loadingArticle, setLoadingArticle] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);

  // Responsive navigation & modals
  const [mobileScreen, setMobileScreen] = useState<MobileScreen>(
    initialRoute.article ? 'reader' : 'articles',
  );
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [mailModalOpen, setMailModalOpen] = useState(false);
  const [mailPrefill, setMailPrefill] = useState<MailComposePrefill | null>(null);
  const [unreadMailCount, setUnreadMailCount] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [composerTarget, setComposerTarget] = useState<PostComposerTarget | null>(null);
  const [globalToast, setGlobalToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [listScrollTopTick, setListScrollTopTick] = useState(0);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    setIsDesktopViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const globalToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishReloadTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const optimisticArticlesRef = useRef<OptimisticPublishedArticle[]>([]);
  const recentlyDeletedRef = useRef<Map<string, number>>(new Map());
  const skipNextBoardEffectRef = useRef(false);
  const feedScrollTopRef = useRef(0);
  const mobileBoardsContainerRef = useRef<HTMLDivElement | null>(null);

  const handleFeedScrollTopChange = useCallback((scrollTop: number) => {
    feedScrollTopRef.current = scrollTop;
  }, []);

  const clearPublishReloadTimers = useCallback(() => {
    for (const timer of publishReloadTimersRef.current) {
      clearTimeout(timer);
    }
    publishReloadTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      if (globalToastTimerRef.current) clearTimeout(globalToastTimerRef.current);
      clearPublishReloadTimers();
    };
  }, [clearPublishReloadTimers]);

  const showGlobalToast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setGlobalToast({ kind, text: msg });
    if (globalToastTimerRef.current) clearTimeout(globalToastTimerRef.current);
    globalToastTimerRef.current = setTimeout(
      () => setGlobalToast((cur) => (cur?.text === msg ? null : cur)),
      kind === 'err' ? 4200 : 3000,
    );
  }, []);

  const handleNotify = useCallback(
    (kind: 'ok' | 'err', msg: string) => {
      showGlobalToast(msg, kind);
    },
    [showGlobalToast],
  );

  const isHotFeed = selectedBoard === HOT_ARTICLES_BOARD;
  const selectedArticleKey = selectedArticle
    ? `${selectedArticle.board}:${selectedArticle.id}`
    : null;

  const hotBoardsRef = useRef<BoardInfo[]>(hotBoards);
  hotBoardsRef.current = hotBoards;
  const favoritesRef = useRef<string[]>(favorites);
  favoritesRef.current = favorites;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const historyRef = useRef(history);
  historyRef.current = history;
  const articlesRef = useRef<ArticleSummary[]>(articles);
  articlesRef.current = articles;
  const pinnedArticlesRef = useRef<ArticleSummary[]>(pinnedArticles);
  pinnedArticlesRef.current = pinnedArticles;
  const articleDetailRef = useRef<ArticleDetail | null>(articleDetail);
  articleDetailRef.current = articleDetail;
  const selectedBoardRef = useRef(selectedBoard);
  selectedBoardRef.current = selectedBoard;
  const activeQueryRef = useRef(activeQuery);
  activeQueryRef.current = activeQuery;
  const selectedArticleRef = useRef(selectedArticle);
  selectedArticleRef.current = selectedArticle;
  const mobileScreenRef = useRef(mobileScreen);
  mobileScreenRef.current = mobileScreen;
  const articleMetaMapRef = useRef<Map<string, ArticleMetaHint>>(new Map());
  const favoritesKey = useMemo(() => favorites.join(','), [favorites]);

  const rememberArticleMeta = useCallback(
    (board: string, id: string, hint: ArticleMetaHint) => {
      const key = `${board.toLowerCase()}:${id}`;
      const existing = articleMetaMapRef.current.get(key);
      const cleanHintTitle =
        hint.title?.trim() && hint.title.trim() !== '(無標題)' ? hint.title.trim() : undefined;
      const merged: ArticleMetaHint = {
        title: cleanHintTitle || existing?.title,
        author: hint.author?.trim() || existing?.author,
        date: hint.date?.trim() || existing?.date,
      };
      if (!merged.title && !merged.author && !merged.date) return;
      if (articleMetaMapRef.current.size >= 100 && !articleMetaMapRef.current.has(key)) {
        const oldest = articleMetaMapRef.current.keys().next().value;
        if (oldest) articleMetaMapRef.current.delete(oldest);
      }
      articleMetaMapRef.current.set(key, merged);
    },
    [],
  );

  const mergeArticleMetadata = useCallback(
    (detail: ArticleDetail): ArticleDetail => {
      const boardLower = detail.board.toLowerCase();
      const key = `${boardLower}:${detail.id}`;
      const remembered = articleMetaMapRef.current.get(key);
      const currentPrev =
        articleDetailRef.current &&
        articleDetailRef.current.board.toLowerCase() === boardLower &&
        articleDetailRef.current.id === detail.id
          ? articleDetailRef.current
          : null;
      const fromList =
        articlesRef.current.find(
          (a) => a.board.toLowerCase() === boardLower && a.id === detail.id,
        ) ??
        pinnedArticlesRef.current.find(
          (a) => a.board.toLowerCase() === boardLower && a.id === detail.id,
        );
      const fromBookmark = bookmarksRef.current.find(
        (b) => b.board.toLowerCase() === boardLower && b.id === detail.id,
      );
      const fromHistory = historyRef.current.find(
        (h) => h.board.toLowerCase() === boardLower && h.id === detail.id,
      );

      const pick = (...vals: Array<string | null | undefined>): string => {
        for (const v of vals) {
          if (v && v.trim()) return v.trim();
        }
        return '';
      };

      const pickTitle = (...vals: Array<string | null | undefined>): string => {
        for (const v of vals) {
          const trimmed = v?.trim();
          if (trimmed && trimmed !== '(無標題)') return trimmed;
        }
        return '';
      };

      const title = pickTitle(
        detail.title,
        remembered?.title,
        fromList?.title,
        fromBookmark?.title,
        fromHistory?.title,
        currentPrev?.title,
      );
      const author = pick(
        detail.author,
        remembered?.author,
        fromList?.author,
        fromBookmark?.author,
        fromHistory?.author,
        currentPrev?.author,
      );
      const authorId = pick(
        detail.authorId,
        author ? author.split(/\s+/)[0] : '',
        currentPrev?.authorId,
      );
      const date = pick(
        detail.date,
        remembered?.date,
        fromList?.date,
        fromBookmark?.date,
        fromHistory?.date,
        currentPrev?.date,
      );

      const catMatch = title.match(/^(?:(?:Re|Fw|R):\s*)?\[([^\]]+)\]\s*(.*)$/i);
      const category =
        detail.category ?? fromList?.category ?? (catMatch ? catMatch[1].trim() : null);
      const cleanTitle = pick(
        detail.cleanTitle,
        fromList?.cleanTitle,
        catMatch ? catMatch[2].trim() : title,
        title,
      );

      if (title || author || date) {
        rememberArticleMeta(detail.board, detail.id, { title, author, date });
      }

      return {
        ...detail,
        title,
        cleanTitle,
        category,
        author,
        authorId,
        date,
      };
    },
    [rememberArticleMeta],
  );

  // Sync URL hash
  useEffect(() => {
    let nextHash: string;
    if (selectedBoard === HOT_ARTICLES_BOARD) {
      nextHash = selectedArticle
        ? `#/_hot/${encodeURIComponent(selectedArticle.board)}/${encodeURIComponent(selectedArticle.id)}`
        : '#/_hot';
    } else {
      nextHash = selectedArticle
        ? `#/${encodeURIComponent(selectedBoard)}/${encodeURIComponent(selectedArticle.id)}`
        : `#/${encodeURIComponent(selectedBoard)}`;
    }
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [selectedBoard, selectedArticle]);

  const loadHot = useCallback(async (refresh = false) => {
    setLoadingHot(true);
    setHotError(null);
    try {
      const list = await fetchHotBoards(refresh);
      setHotBoards(list);
    } catch (err) {
      setHotError(err instanceof Error ? err.message : '無法載入熱門看板');
    } finally {
      setLoadingHot(false);
    }
  }, []);

  useEffect(() => {
    loadHot(false);
  }, [loadHot]);

  const boardReqSeqRef = useRef(0);
  const articleReqSeqRef = useRef(0);
  const pendingOver18BoardRefreshRef = useRef(false);
  const pendingOver18ArticleRefreshRef = useRef(false);

  const filterRecentlyDeleted = useCallback((items: ArticleSummary[]): ArticleSummary[] => {
    const map = recentlyDeletedRef.current;
    if (map.size === 0) return items;
    const now = Date.now();
    for (const [k, deletedAt] of map.entries()) {
      if (now - deletedAt > RECENTLY_DELETED_TTL_MS) {
        map.delete(k);
      }
    }
    if (map.size === 0) return items;
    return items.filter((a) => !map.has(`${a.board.toLowerCase()}:${a.id}`));
  }, []);

  const loadBoard = useCallback(
    async (
      board: string,
      opts: {
        query?: string;
        refresh?: boolean;
        silent?: boolean;
        over18Override?: boolean;
      } = {},
    ) => {
      const seq = ++boardReqSeqRef.current;
      const query = opts.query ?? '';
      const over18 = opts.over18Override ?? settings.over18Confirmed;
      if (!opts.silent) {
        setLoadingBoard(true);
        setLoadingMore(false);
        setBoardError(null);
        setRequiresOver18(false);
      }
      try {
        if (board === HOT_ARTICLES_BOARD) {
          const hadExistingHot =
            articlesRef.current.length > 0 && selectedBoardRef.current === HOT_ARTICLES_BOARD;
          const res = await fetchHotArticles({
            hotBoards: hotBoardsRef.current,
            favorites: favoritesRef.current,
            over18,
            refresh: Boolean(opts.refresh),
            onProgress: (partial) => {
              if (seq !== boardReqSeqRef.current) return;
              // Only progressively populate rows on a true empty cold start so existing
              // Hot Articles never reshuffle under the user's eyes during background refresh.
              if (!hadExistingHot) {
                setArticles(filterRecentlyDeleted(partial.articles));
                setPinnedArticles([]);
                setPrevPage(null);
              }
              setHotMeta({
                scannedCount: partial.scannedBoards.length,
                scannedBoards: partial.scannedBoards,
                skippedOver18Boards: partial.skippedOver18Boards,
                updatedAt: partial.updatedAt,
              });
            },
          });
          if (seq !== boardReqSeqRef.current) return;
          const nextArticles = filterRecentlyDeleted(res.articles);
          const nextMeta: HotFeedMeta = {
            scannedCount: res.scannedBoards.length,
            scannedBoards: res.scannedBoards,
            skippedOver18Boards: res.skippedOver18Boards,
            updatedAt: res.updatedAt,
          };
          if (
            shouldDeferHotFeedUpdate(
              hadExistingHot,
              feedScrollTopRef.current,
              articlesRef.current,
              nextArticles,
            )
          ) {
            setPendingHotUpdate({ articles: nextArticles, meta: nextMeta });
          } else {
            setPendingHotUpdate(null);
            setArticles(nextArticles);
            setPinnedArticles([]);
            setPrevPage(null);
            setHotMeta(nextMeta);
          }
          return;
        }

        setPendingHotUpdate(null);
        setHotMeta(null);
        const res = await fetchBoardPage({
          board,
          query: query || null,
          over18,
          refresh: Boolean(opts.refresh),
        });
        if (seq !== boardReqSeqRef.current) return;
        if (opts.silent && selectedBoardRef.current.toLowerCase() !== board.toLowerCase()) return;
        if (res.requiresOver18) {
          setRequiresOver18(true);
          setArticles([]);
          setPinnedArticles([]);
          setPrevPage(null);
          return;
        }
        const filteredArticles = filterRecentlyDeleted(res.articles);
        const filteredPinned = filterRecentlyDeleted(res.pinnedArticles);
        if (!query) {
          const { mergedArticles, remainingOptimistic } = reconcileOptimisticArticles(
            filteredArticles,
            optimisticArticlesRef.current,
            board,
          );
          optimisticArticlesRef.current = remainingOptimistic;
          setArticles(mergedArticles);
        } else {
          setArticles(filteredArticles);
        }
        setPinnedArticles(filteredPinned);
        setPrevPage(res.prevPage);
      } catch (err) {
        if (seq !== boardReqSeqRef.current) return;
        if (!opts.silent) {
          setBoardError(err instanceof Error ? err.message : '無法載入文章列表');
        }
      } finally {
        if (seq === boardReqSeqRef.current) {
          setLoadingBoard(false);
          setLoadingMore(false);
        }
      }
    },
    [settings.over18Confirmed, filterRecentlyDeleted],
  );

  useEffect(() => {
    if (skipNextBoardEffectRef.current) {
      skipNextBoardEffectRef.current = false;
      return;
    }
    const refresh = pendingOver18BoardRefreshRef.current;
    pendingOver18BoardRefreshRef.current = false;
    void loadBoard(selectedBoard, { query: activeQuery, refresh });
  }, [selectedBoard, activeQuery, loadBoard]);

  // Fall back to 全站 cleanly if the user's favorites list becomes empty
  useEffect(() => {
    if (favorites.length === 0 && hotMode === 'favorites') {
      setHotMode('all');
    }
  }, [favorites.length, hotMode]);

  // Silently scan newly-synced active favorite boards not yet covered in the unified hot pool
  const prevFavKeyRef = useRef(favoritesKey);
  const pendingFavCoverageCheckRef = useRef(false);
  const favSupplementSeqRef = useRef(0);
  useEffect(() => {
    if (prevFavKeyRef.current !== favoritesKey) {
      prevFavKeyRef.current = favoritesKey;
      pendingFavCoverageCheckRef.current = true;
    }
    if (
      !pendingFavCoverageCheckRef.current ||
      selectedBoard !== HOT_ARTICLES_BOARD ||
      loadingBoard
    ) {
      return;
    }
    pendingFavCoverageCheckRef.current = false;

    const baseReqSeq = boardReqSeqRef.current;
    const suppSeq = ++favSupplementSeqRef.current;
    const baseArticles = pendingHotUpdateRef.current?.articles ?? articlesRef.current;
    const baseMeta = pendingHotUpdateRef.current?.meta ?? hotMetaRef.current;

    void fetchMissingFavoriteHotBoards({
      existingArticles: baseArticles,
      scannedBoards: baseMeta?.scannedBoards ?? [],
      skippedOver18Boards: baseMeta?.skippedOver18Boards ?? [],
      hotBoards: hotBoardsRef.current,
      favorites: favoritesRef.current,
      over18: settings.over18Confirmed,
    })
      .then((merged) => {
        if (
          !merged ||
          suppSeq !== favSupplementSeqRef.current ||
          baseReqSeq !== boardReqSeqRef.current ||
          selectedBoardRef.current !== HOT_ARTICLES_BOARD
        ) {
          return;
        }
        const nextArticles = filterRecentlyDeleted(merged.articles);
        const nextMeta: HotFeedMeta = {
          scannedCount: merged.scannedBoards.length,
          scannedBoards: merged.scannedBoards,
          skippedOver18Boards: merged.skippedOver18Boards,
          updatedAt: merged.updatedAt,
        };
        const hadExistingHot = articlesRef.current.length > 0;
        if (
          shouldDeferHotFeedUpdate(
            hadExistingHot,
            feedScrollTopRef.current,
            articlesRef.current,
            nextArticles,
          )
        ) {
          setPendingHotUpdate({ articles: nextArticles, meta: nextMeta });
        } else {
          setPendingHotUpdate(null);
          setArticles(nextArticles);
          setHotMeta(nextMeta);
        }
      })
      .catch(() => {
        // Non-fatal: keep existing unified pool intact on background supplemental sync failure
      });
  }, [
    favoritesKey,
    selectedBoard,
    loadingBoard,
    settings.over18Confirmed,
    filterRecentlyDeleted,
  ]);

  const loadMoreArticles = useCallback(async () => {
    if (selectedBoard === HOT_ARTICLES_BOARD || !prevPage || loadingMore) return;
    const seq = boardReqSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await fetchBoardPage({
        board: selectedBoard,
        page: prevPage,
        query: activeQuery || null,
        over18: settings.over18Confirmed,
      });
      if (seq !== boardReqSeqRef.current) return;
      setArticles((prev) => {
        const seen = new Set(prev.map((a) => `${a.board}:${a.id}`));
        const next = filterRecentlyDeleted(res.articles).filter(
          (a) => !seen.has(`${a.board}:${a.id}`),
        );
        return [...prev, ...next];
      });
      setPrevPage(res.prevPage);
    } catch {
      // keep existing articles
    } finally {
      if (seq === boardReqSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [prevPage, loadingMore, selectedBoard, activeQuery, settings.over18Confirmed, filterRecentlyDeleted]);

  const loadArticle = useCallback(
    async (
      board: string,
      articleId: string,
      opts: { refresh?: boolean; over18Override?: boolean } = {},
    ) => {
      const seq = ++articleReqSeqRef.current;
      if (!opts.refresh) {
        setArticleDetail((prev) =>
          prev &&
          prev.board.toLowerCase() === board.toLowerCase() &&
          prev.id === articleId
            ? prev
            : null,
        );
      }
      setLoadingArticle(true);
      setArticleError(null);
      try {
        const effectiveOver18 = opts.over18Override ?? settings.over18Confirmed;
        const detail = await fetchArticleDetail({
          board,
          articleId,
          over18: effectiveOver18,
          refresh: Boolean(opts.refresh),
        });
        if (seq !== articleReqSeqRef.current) return;
        if (detail.requiresOver18) {
          setRequiresOver18(true);
          setArticleDetail(null);
          return;
        }
        const merged = mergeArticleMetadata(detail);
        setArticleDetail(merged);
        recordArticleVisit({
          id: merged.id,
          board: merged.board,
          title: merged.title || '(無標題)',
          author: merged.authorId || merged.author,
          date: merged.date,
        });

        // Direct link / off-page-1 metaline-stripped post (e.g. NBA boxscore): recover real
        // title via a single lightweight author search on the board.
        if (!merged.title && merged.authorId) {
          void fetchBoardPage({
            board: merged.board,
            query: `author:${merged.authorId}`,
            over18: effectiveOver18,
          })
            .then((searchRes) => {
              if (seq !== articleReqSeqRef.current) return;
              const match =
                searchRes.articles.find((a) => a.id === merged.id) ??
                searchRes.pinnedArticles.find((a) => a.id === merged.id);
              const recoveredTitle = match?.title?.trim();
              if (!match || !recoveredTitle) return;
              rememberArticleMeta(merged.board, merged.id, {
                title: recoveredTitle,
                author: match.author,
                date: match.date,
              });
              const patched = mergeArticleMetadata({
                ...merged,
                title: recoveredTitle,
                cleanTitle: match.cleanTitle || merged.cleanTitle,
                category: match.category ?? merged.category,
                author: merged.author || match.author,
                date: merged.date || match.date,
              });
              setArticleDetail((cur) => {
                if (
                  !cur ||
                  cur.board.toLowerCase() !== patched.board.toLowerCase() ||
                  cur.id !== patched.id ||
                  cur.title
                ) {
                  return cur;
                }
                return {
                  ...cur,
                  title: patched.title,
                  cleanTitle: patched.cleanTitle,
                  category: patched.category,
                  author: cur.author || patched.author,
                  authorId: cur.authorId || patched.authorId,
                  date: cur.date || patched.date,
                };
              });
              recordArticleVisit({
                id: patched.id,
                board: patched.board,
                title: patched.title,
                author: patched.authorId || patched.author,
                date: patched.date,
              });
            })
            .catch(() => {
              // Non-fatal: keep rendered article intact if author lookup fails
            });
        }
      } catch (err) {
        if (seq !== articleReqSeqRef.current) return;
        setArticleError(err instanceof Error ? err.message : '無法載入文章');
      } finally {
        if (seq === articleReqSeqRef.current) {
          setLoadingArticle(false);
        }
      }
    },
    [settings.over18Confirmed, mergeArticleMetadata, rememberArticleMeta, recordArticleVisit],
  );

  // Re-merge title/metadata when the board page finishes loading right after a direct-link article
  useEffect(() => {
    if (!articleDetail || articleDetail.title) return;
    const boardLower = articleDetail.board.toLowerCase();
    const match =
      articles.find((a) => a.board.toLowerCase() === boardLower && a.id === articleDetail.id) ??
      pinnedArticles.find(
        (a) => a.board.toLowerCase() === boardLower && a.id === articleDetail.id,
      );
    const recoveredTitle = match?.title?.trim();
    if (!match || !recoveredTitle) return;
    rememberArticleMeta(articleDetail.board, articleDetail.id, {
      title: recoveredTitle,
      author: match.author,
      date: match.date,
    });
    const patched = mergeArticleMetadata({
      ...articleDetail,
      title: recoveredTitle,
      cleanTitle: match.cleanTitle || articleDetail.cleanTitle,
      category: match.category ?? articleDetail.category,
      author: articleDetail.author || match.author,
      date: articleDetail.date || match.date,
    });
    setArticleDetail(patched);
    recordArticleVisit({
      id: patched.id,
      board: patched.board,
      title: patched.title,
      author: patched.authorId || patched.author,
      date: patched.date,
    });
  }, [
    articles,
    pinnedArticles,
    articleDetail,
    rememberArticleMeta,
    mergeArticleMetadata,
    recordArticleVisit,
  ]);

  useEffect(() => {
    if (selectedArticle) {
      const refresh = pendingOver18ArticleRefreshRef.current;
      pendingOver18ArticleRefreshRef.current = false;
      void loadArticle(selectedArticle.board, selectedArticle.id, { refresh });
    }
  }, [selectedArticle, loadArticle]);

  const handleSelectBoard = (board: string) => {
    if (board.toLowerCase() !== selectedBoard.toLowerCase()) {
      setPendingHotUpdate(null);
      feedScrollTopRef.current = 0;
      if (board === HOT_ARTICLES_BOARD) {
        const staleHot = getStaleHotArticles('all', settings.over18Confirmed);
        setArticles(staleHot ? filterRecentlyDeleted(staleHot.articles) : []);
        setHotMeta(
          staleHot
            ? {
                scannedCount: staleHot.scannedBoards.length,
                scannedBoards: staleHot.scannedBoards,
                skippedOver18Boards: staleHot.skippedOver18Boards,
                updatedAt: staleHot.updatedAt,
              }
            : null,
        );
      } else {
        setArticles([]);
        setHotMeta(null);
      }
      setPinnedArticles([]);
      setPrevPage(null);
      setRequiresOver18(false);
    }
    articleReqSeqRef.current++;
    setSelectedBoard(board);
    setActiveQuery('');
    setSelectedArticle(null);
    setArticleDetail(null);
    setArticleError(null);
    setLoadingArticle(false);
    setMobileScreen('articles');
    setTabletDrawerOpen(false);
  };

  const handleHotModeChange = (nextMode: HotArticlesMode) => {
    if (nextMode === hotMode) return;
    setHotMode(nextMode);
  };

  const handleApplyPendingHotUpdate = useCallback(() => {
    const pending = pendingHotUpdateRef.current;
    if (!pending) return;
    setArticles(filterRecentlyDeleted(pending.articles));
    setHotMeta(pending.meta);
    setPendingHotUpdate(null);
    setListScrollTopTick((n) => n + 1);
  }, [filterRecentlyDeleted]);

  const handleSelectArticle = (article: ArticleSummary) => {
    if (article.id.startsWith('optimistic-') && !isValidArticleId(article.id)) {
      showGlobalToast('文章剛發表，正在同步文章編號，請稍候再開啟', 'ok');
      void loadBoard(article.board, { query: '', refresh: true, silent: true });
      return;
    }
    rememberArticleMeta(article.board, article.id, {
      title: article.title,
      author: article.author,
      date: article.date,
    });
    setArticleDetail((prev) =>
      prev &&
      prev.board.toLowerCase() === article.board.toLowerCase() &&
      prev.id === article.id
        ? prev
        : null,
    );
    setArticleError(null);
    setSelectedArticle({ board: article.board, id: article.id });
    setMobileScreen('reader');
  };

  const handleArticleDeleted = useCallback(
    (board: string, articleId: string) => {
      const boardLower = board.toLowerCase();
      recentlyDeletedRef.current.set(`${boardLower}:${articleId}`, Date.now());
      optimisticArticlesRef.current = optimisticArticlesRef.current.filter(
        (entry) =>
          !(entry.summary.board.toLowerCase() === boardLower && entry.summary.id === articleId),
      );
      setArticles((prev) =>
        prev.filter((a) => !(a.board.toLowerCase() === boardLower && a.id === articleId)),
      );
      setPinnedArticles((prev) =>
        prev.filter((a) => !(a.board.toLowerCase() === boardLower && a.id === articleId)),
      );
      setPendingHotUpdate((prev) =>
        prev
          ? {
              ...prev,
              articles: prev.articles.filter(
                (a) => !(a.board.toLowerCase() === boardLower && a.id === articleId),
              ),
            }
          : null,
      );

      const curSelected = selectedArticleRef.current;
      if (
        curSelected &&
        curSelected.board.toLowerCase() === boardLower &&
        curSelected.id === articleId
      ) {
        articleReqSeqRef.current++;
        setSelectedArticle(null);
        setArticleDetail(null);
        setArticleError(null);
        setLoadingArticle(false);
        if (mobileScreenRef.current === 'reader' || window.innerWidth < 768) {
          setMobileScreen('articles');
        }
      }

      showGlobalToast('已刪除文章', 'ok');
    },
    [showGlobalToast],
  );

  const handleArticlePublished = useCallback(
    (info: PublishedArticleInfo) => {
      const optimisticSummary = createOptimisticArticle(info);
      if (isValidArticleId(optimisticSummary.id)) {
        rememberArticleMeta(optimisticSummary.board, optimisticSummary.id, {
          title: optimisticSummary.title,
          author: optimisticSummary.author,
          date: optimisticSummary.date,
        });
      }

      optimisticArticlesRef.current = [
        { summary: optimisticSummary, createdAt: Date.now() },
        ...optimisticArticlesRef.current.filter(
          (entry) =>
            !(
              entry.summary.board.toLowerCase() === optimisticSummary.board.toLowerCase() &&
              entry.summary.id === optimisticSummary.id
            ),
        ),
      ].slice(0, 20);

      const isViewingBoard =
        selectedBoardRef.current.toLowerCase() === info.board.toLowerCase();

      if (isViewingBoard) {
        if (activeQueryRef.current) {
          skipNextBoardEffectRef.current = true;
          setActiveQuery('');
          setArticles([optimisticSummary]);
          void loadBoard(info.board, { query: '', refresh: true, silent: true });
        } else {
          setArticles((prev) => {
            const { mergedArticles } = reconcileOptimisticArticles(
              prev,
              optimisticArticlesRef.current,
              selectedBoardRef.current,
            );
            return mergedArticles;
          });
        }
        setListScrollTopTick((n) => n + 1);
      }

      showGlobalToast('文章已發表', 'ok');

      clearPublishReloadTimers();
      for (const delayMs of [500, 2000]) {
        const timer = setTimeout(() => {
          if (
            selectedBoardRef.current.toLowerCase() === info.board.toLowerCase() &&
            !activeQueryRef.current
          ) {
            void loadBoard(info.board, {
              query: '',
              refresh: true,
              silent: true,
            });
          }
        }, delayMs);
        publishReloadTimersRef.current.push(timer);
      }
    },
    [rememberArticleMeta, showGlobalToast, clearPublishReloadTimers, loadBoard],
  );

  const handleSelectBookmark = (board: string, articleId: string) => {
    setArticleDetail((prev) =>
      prev &&
      prev.board.toLowerCase() === board.toLowerCase() &&
      prev.id === articleId
        ? prev
        : null,
    );
    setArticleError(null);
    setSelectedBoard(board);
    setActiveQuery('');
    setSelectedArticle({ board, id: articleId });
    setMobileScreen('reader');
    setTabletDrawerOpen(false);
  };

  const handleConfirmOver18 = () => {
    if (!settings.over18Confirmed) {
      // Flipping over18Confirmed -> true updates loadBoard/loadArticle callbacks and
      // triggers their effects once; flag refresh: true so we don't fire duplicate fetches.
      pendingOver18BoardRefreshRef.current = true;
      if (selectedArticle) {
        pendingOver18ArticleRefreshRef.current = true;
      }
      updateSettings({ over18Confirmed: true });
      return;
    }
    void loadBoard(selectedBoard, { query: activeQuery, over18Override: true, refresh: true });
    if (selectedArticle) {
      void loadArticle(selectedArticle.board, selectedArticle.id, {
        over18Override: true,
        refresh: true,
      });
    }
  };

  const handleSearchInBoard = (query: string, targetBoard?: string) => {
    if (targetBoard && targetBoard.toLowerCase() !== selectedBoard.toLowerCase()) {
      setArticles([]);
      setPinnedArticles([]);
      setPrevPage(null);
      setRequiresOver18(false);
      setHotMeta(null);
      setSelectedBoard(targetBoard);
    }
    setActiveQuery(query);
    setMobileScreen('articles');
  };

  const handleSendMailToUser = useCallback(
    (userId: string, subjectHint?: string) => {
      if (demoMode) {
        setLoginOpen(true);
        return;
      }
      setMailPrefill({ to: userId, subject: subjectHint, nonce: Date.now() });
      if (window.innerWidth < 768) {
        setMobileScreen('mail');
      } else {
        setMailModalOpen(true);
      }
    },
    [demoMode],
  );

  const handleConsumeMailPrefill = useCallback(() => {
    setMailPrefill(null);
  }, []);

  const syncedFavUserRef = useRef<string | null>(null);
  const wasSignedInRef = useRef(false);
  const favSyncInFlightRef = useRef(0);
  const pttFavoritesOwnerRef = useRef(pttFavoritesOwner);
  pttFavoritesOwnerRef.current = pttFavoritesOwner;

  // Wire two-way optimistic PTT favorites sync (add/remove/move) into the app store
  useEffect(() => {
    setFavoriteSyncDelegate({
      getSignedInUser: () => {
        const snap = pttBbsSession.getSnapshot();
        const state = snap.isAuthenticated
          ? 'connected'
          : (snap.accountState ?? (snap.hasSavedCredentials ? 'offline_ready' : 'logged_out'));
        return state !== 'logged_out' ? snap.effectiveUsername || snap.username || null : null;
      },
      getAuthenticatedUser: () => {
        const snap = pttBbsSession.getSnapshot();
        return snap.isAuthenticated && snap.username ? snap.username : null;
      },
      isConnected: () => pttBbsSession.getSnapshot().isAuthenticated,
      subscribeConnection: (listener) => pttBbsSession.subscribe(() => listener()),
      addFavoriteBoard: async (board: string) => {
        await pttBbsSession.addFavoriteBoard(board);
        const cached = pttBbsSession.getCachedFavorites();
        const snap = pttBbsSession.getSnapshot();
        if (cached && snap.isAuthenticated && snap.username) {
          syncPttFavorites(snap.username, cached);
        }
      },
      removeFavoriteBoard: (board: string) => pttBbsSession.removeFavoriteBoard(board),
      moveBoard: (board: string, toIndex: number) =>
        pttBbsSession.moveFavoriteBoard(board, toIndex),
      onError: (message: string) => {
        showGlobalToast(message, 'err');
      },
    });
    return () => {
      setFavoriteSyncDelegate(null);
    };
  }, [setFavoriteSyncDelegate, syncPttFavorites, showGlobalToast]);

  const refreshFavorites = useCallback(
    async (opts: { force?: boolean } = {}) => {
      const snap = pttBbsSession.getSnapshot();
      const snapState = snap.isAuthenticated
        ? 'connected'
        : (snap.accountState ?? (snap.hasSavedCredentials ? 'offline_ready' : 'logged_out'));
      if (snapState === 'logged_out') return;
      const expectedLower = (snap.effectiveUsername || snap.username || '').trim().toLowerCase();

      favSyncInFlightRef.current++;
      setSyncingFavorites(true);
      try {
        if (snapState === 'offline_ready') {
          const ok = await pttBbsSession.reconnectNow();
          if (!ok) return;
        }
        const synced = await pttBbsSession.fetchFavorites({ force: Boolean(opts.force) });
        const afterSnap = pttBbsSession.getSnapshot();
        if (!afterSnap.isAuthenticated || !afterSnap.username) {
          return;
        }
        if (expectedLower && afterSnap.username.trim().toLowerCase() !== expectedLower) {
          return;
        }
        syncPttFavorites(afterSnap.username, synced);
      } catch {
        // Keep previous/cached favorites intact; never flash a jarring red banner on background sync
      } finally {
        favSyncInFlightRef.current = Math.max(0, favSyncInFlightRef.current - 1);
        if (favSyncInFlightRef.current === 0) {
          setSyncingFavorites(false);
        }
      }
    },
    [syncPttFavorites],
  );

  // Auto-sync PTT favorites once per authenticated session (both manual login & silent auto-login),
  // and cleanly reset/fallback strictly on explicit logged_out (NEVER during reconnecting/offline_ready).
  useEffect(() => {
    if (bbs.accountState !== 'logged_out') {
      wasSignedInRef.current = true;
    }

    if (bbs.isAuthenticated && bbs.username) {
      const userLower = bbs.username.trim().toLowerCase();
      const cachedOwner = pttFavoritesOwnerRef.current;
      const switchedAccount = Boolean(
        cachedOwner && cachedOwner.trim().toLowerCase() !== userLower,
      );
      if (switchedAccount) {
        clearPttFavorites();
      }

      const memCached = pttBbsSession.getCachedFavorites();
      if (memCached) {
        syncPttFavorites(bbs.username, memCached);
      }

      if (syncedFavUserRef.current === userLower) {
        return;
      }
      // Mark synchronously before async fetch so React StrictMode double-effects never fire twice
      syncedFavUserRef.current = userLower;
      void refreshFavorites({ force: switchedAccount });
      return;
    }

    syncedFavUserRef.current = null;
    if (bbs.accountState === 'logged_out' && wasSignedInRef.current) {
      wasSignedInRef.current = false;
      clearPttFavorites();
    }
  }, [
    bbs.isAuthenticated,
    bbs.username,
    bbs.accountState,
    clearPttFavorites,
    syncPttFavorites,
    refreshFavorites,
  ]);

  // Auto-login with saved OS Keychain / Keystore credentials on startup & reconnect on foreground resume.
  // Also send coarse anonymous heartbeat telemetry on mount & foreground resume.
  useEffect(() => {
    void trackHeartbeat();
    if (!isNativeApp()) {
      if (pttBbsSession.getSnapshot().accountState === 'logged_out') {
        clearPttFavorites();
      }
      return;
    }
    void pttBbsSession.tryAutoLogin(true).then((ok) => {
      if (!ok) {
        const snap = pttBbsSession.getSnapshot();
        if (snap.accountState === 'logged_out') {
          clearPttFavorites();
        }
      }
    });

    let active = true;
    let stateHandle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void pttBbsSession.handleAppResume();
        void trackHeartbeat();
      }
    })
      .then((h) => {
        if (!active) {
          void h.remove().catch(() => {});
        } else {
          stateHandle = h;
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      stateHandle?.remove().catch(() => {});
    };
  }, [clearPttFavorites]);

  // Register top-level overlays on the shared LIFO back-button stack so nested
  // sub-views (e.g. MailPanel reader/compose) always dismiss before their host modal.
  useBackHandler(tabletDrawerOpen, () => {
    setTabletDrawerOpen(false);
  });
  useBackHandler(settingsOpen, () => {
    setSettingsOpen(false);
  });
  useBackHandler(mailModalOpen, () => {
    setMailModalOpen(false);
  });

  // Dismiss tablet slide-over boards drawer on Escape (yielding to higher modals or nested sheets/drag)
  useEffect(() => {
    if (!tabletDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (loginOpen || mailModalOpen || settingsOpen || composerTarget) return;
      if (
        document.querySelector(
          '[data-dragging="true"], [aria-label="完成排序"], [role="dialog"][aria-label="看板快捷選單"]',
        )
      ) {
        return;
      }
      e.preventDefault();
      setTabletDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tabletDrawerOpen, loginOpen, mailModalOpen, settingsOpen, composerTarget]);

  // Android hardware / gesture back button handling in Capacitor native shell.
  // Registered ONCE on mount via a ref so rapid back presses never hit an
  // unregister/re-register gap, and never exits the app when reaching the root feed.
  const backHandlerRef = useRef<() => void>(() => {});
  backHandlerRef.current = () => {
    if (loginOpen) {
      setLoginOpen(false);
      return;
    }
    if (dispatchBackButton()) {
      return;
    }
    if (mobileScreen === 'reader') {
      articleReqSeqRef.current++;
      setMobileScreen('articles');
      setSelectedArticle(null);
      setArticleDetail(null);
      setArticleError(null);
      setLoadingArticle(false);
    } else if (mobileScreen === 'articles') {
      if (activeQuery) {
        setActiveQuery('');
      } else if (selectedBoard !== HOT_ARTICLES_BOARD) {
        setMobileScreen('boards');
      } else {
        // Already at root Hot Articles feed: scroll back to top, never exit the app
        setListScrollTopTick((n) => n + 1);
      }
    } else if (
      mobileScreen === 'settings' ||
      mobileScreen === 'boards' ||
      mobileScreen === 'mail'
    ) {
      if (selectedBoard !== HOT_ARTICLES_BOARD) {
        handleSelectBoard(HOT_ARTICLES_BOARD);
      } else {
        setActiveQuery('');
        setMobileScreen('articles');
      }
    }
  };

  useEffect(() => {
    if (!isNativeApp()) return;
    let active = true;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      backHandlerRef.current();
    })
      .then((h) => {
        if (!active) {
          void h.remove().catch(() => {});
        } else {
          handle = h;
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      handle?.remove().catch(() => {});
    };
  }, []);

  // Global desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (loginOpen || mailModalOpen || settingsOpen || composerTarget) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'j' || e.key === 'k') {
        const readable = articles.filter((a) => !a.isDeleted);
        if (readable.length === 0) return;
        const curIdx = readable.findIndex(
          (a) => `${a.board}:${a.id}` === selectedArticleKey,
        );
        const nextIdx =
          e.key === 'j'
            ? curIdx < 0
              ? 0
              : Math.min(readable.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        const next = readable[nextIdx];
        rememberArticleMeta(next.board, next.id, {
          title: next.title,
          author: next.author,
          date: next.date,
        });
        setSelectedArticle({ board: next.board, id: next.id });
      } else if (e.key === 'r') {
        if (selectedArticle) {
          loadArticle(selectedArticle.board, selectedArticle.id, { refresh: true });
        } else {
          loadBoard(selectedBoard, { query: activeQuery, refresh: true });
        }
      } else if (e.key === 'g') {
        document.getElementById('minptt-pushes')?.scrollIntoView({ behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    articles,
    selectedArticle,
    selectedArticleKey,
    selectedBoard,
    activeQuery,
    loginOpen,
    mailModalOpen,
    settingsOpen,
    composerTarget,
    loadArticle,
    loadBoard,
    rememberArticleMeta,
  ]);

  const activeBoardInfo = useMemo(
    () => hotBoards.find((b) => b.name.toLowerCase() === selectedBoard.toLowerCase()),
    [hotBoards, selectedBoard],
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)]">
      <DemoBanner />
      <PwaInstallPrompt />

      {/* Main Responsive Workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Column 1: Desktop Boards Sidebar (>= xl 1280px) */}
        <aside className="hidden w-[275px] shrink-0 flex-col border-r border-[var(--border-subtle)] xl:flex">
          <div className="min-h-0 flex-1">
            <BoardsPanel
              hotBoards={hotBoards}
              loadingHot={loadingHot}
              hotError={hotError}
              syncingFavorites={syncingFavorites}
              selectedBoard={selectedBoard}
              activeTab={boardTab}
              onTabChange={setBoardTab}
              onSelectBoard={handleSelectBoard}
              onSelectBookmark={handleSelectBookmark}
              onRefreshHot={() => loadHot(true)}
              onRefreshFavorites={refreshFavorites}
            />
          </div>

          {/* Desktop Sidebar Bottom Account, Mail & Settings Dock */}
          <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5">
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
            >
              {!demoMode && bbs.accountState === 'reconnecting' ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-strong)]" />
              ) : (
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    demoMode
                      ? 'bg-slate-500'
                      : bbs.accountState === 'connected'
                        ? 'bg-emerald-400'
                        : bbs.accountState === 'offline_ready'
                          ? 'bg-amber-400'
                          : 'bg-slate-500'
                  }`}
                />
              )}
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {demoMode
                  ? '試用版 · 下載 App'
                  : bbs.accountState === 'connected'
                    ? bbs.effectiveUsername || 'PTT 帳號'
                    : bbs.accountState === 'reconnecting'
                      ? '自動重連中…'
                      : bbs.accountState === 'offline_ready'
                        ? `${bbs.effectiveUsername || 'PTT'} · 待機`
                        : '登入 PTT 帳號'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMailModalOpen(true)}
              title="PTT 站內信箱"
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Mail className="h-4 w-4" />
              {unreadMailCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="個人化設定"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </aside>

        {/* Tablet Slide-Over Boards Drawer (md..xl) */}
        {tabletDrawerOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="看板側欄"
            className="fixed inset-0 z-40 hidden bg-black/60 backdrop-blur-xs md:flex xl:hidden"
          >
            <div className="relative flex h-full w-80 flex-col border-r border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
              <div className="min-h-0 flex-1">
                <BoardsPanel
                  hotBoards={hotBoards}
                  loadingHot={loadingHot}
                  hotError={hotError}
                  syncingFavorites={syncingFavorites}
                  selectedBoard={selectedBoard}
                  activeTab={boardTab}
                  onTabChange={setBoardTab}
                  onSelectBoard={handleSelectBoard}
                  onSelectBookmark={handleSelectBookmark}
                  onRefreshHot={() => loadHot(true)}
                  onRefreshFavorites={refreshFavorites}
                />
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setLoginOpen(true);
                  }}
                  className="flex min-h-[2.5rem] min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold"
                >
                  {!demoMode && bbs.accountState === 'reconnecting' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-strong)]" />
                  ) : !demoMode && bbs.accountState === 'connected' ? (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                  ) : !demoMode && bbs.accountState === 'offline_ready' ? (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                  ) : (
                    <User className="h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" />
                  )}
                  <span className="truncate">
                    {demoMode
                      ? '試用版 · 下載 App'
                      : bbs.accountState === 'connected'
                        ? bbs.effectiveUsername || 'PTT 帳號'
                        : bbs.accountState === 'reconnecting'
                          ? '自動重連中…'
                          : bbs.accountState === 'offline_ready'
                            ? `${bbs.effectiveUsername || 'PTT'} · 待機`
                            : '登入 PTT 帳號'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setMailModalOpen(true);
                  }}
                  title="PTT 站內信箱"
                  aria-label="PTT 站內信箱"
                  className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Mail className="h-4 w-4" />
                  {unreadMailCount > 0 && (
                    <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-rose-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setSettingsOpen(true);
                  }}
                  title="個人化設定"
                  aria-label="個人化設定"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Settings className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setTabletDrawerOpen(false)}
                  title="關閉側欄"
                  aria-label="關閉側欄"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <button
              type="button"
              aria-label="關閉側欄"
              onClick={() => setTabletDrawerOpen(false)}
              className="flex-1"
            />
          </div>
        )}

        {/* Mobile Fullscreen Boards Screen (< md) */}
        {mobileScreen === 'boards' && (
          <div ref={mobileBoardsContainerRef} className="h-full w-full md:hidden">
            <BoardsPanel
              hotBoards={hotBoards}
              loadingHot={loadingHot}
              hotError={hotError}
              syncingFavorites={syncingFavorites}
              selectedBoard={selectedBoard}
              activeTab={boardTab}
              onTabChange={setBoardTab}
              onSelectBoard={handleSelectBoard}
              onSelectBookmark={handleSelectBookmark}
              onRefreshHot={() => loadHot(true)}
              onRefreshFavorites={refreshFavorites}
            />
          </div>
        )}

        {/* Mobile Fullscreen Mail Screen (< md) */}
        {mobileScreen === 'mail' && (
          <div className="h-full w-full md:hidden">
            <Suspense fallback={<LazyPanelFallback />}>
              <MailPanel
                onOpenLogin={() => setLoginOpen(true)}
                onUnreadCountChange={setUnreadMailCount}
                composePrefill={mailPrefill}
                onConsumePrefill={handleConsumeMailPrefill}
              />
            </Suspense>
          </div>
        )}

        {/* Mobile Fullscreen Settings Screen (< md) */}
        {mobileScreen === 'settings' && (
          <div className="h-full w-full md:hidden">
            <Suspense fallback={<LazyPanelFallback />}>
              <SettingsPanel
                open={true}
                asModal={false}
                onOpenLogin={() => setLoginOpen(true)}
                appUpdate={settingsAppUpdate}
              />
            </Suspense>
          </div>
        )}

        {/* Column 2: Article List (Mobile: when on 'articles', Tablet/Desktop: always visible) */}
        <section
          className={`h-full min-w-0 shrink-0 overflow-hidden border-r border-[var(--border-subtle)] md:block md:w-[350px] lg:w-[385px] ${
            mobileScreen === 'articles' ? 'block w-full' : 'hidden'
          }`}
        >
          <ArticleList
            board={selectedBoard}
            boardTitle={activeBoardInfo?.title}
            articles={articles}
            pinnedArticles={pinnedArticles}
            selectedArticleKey={selectedArticleKey}
            loading={loadingBoard}
            loadingMore={loadingMore}
            error={boardError}
            requiresOver18={requiresOver18}
            activeQuery={activeQuery}
            hasMore={!isHotFeed && Boolean(prevPage)}
            showMenuButton={true}
            isHotFeed={isHotFeed}
            hotMode={hotMode}
            hotMeta={hotMeta}
            hotBoards={hotBoards}
            hasPendingHotUpdate={isHotFeed && pendingHotUpdate !== null}
            isVisible={mobileScreen === 'articles' || isDesktopViewport}
            canSwipeBackToBoards={!isDesktopViewport && mobileScreen === 'articles'}
            scrollToTopSignal={listScrollTopTick}
            onHotModeChange={handleHotModeChange}
            onApplyPendingHotUpdate={handleApplyPendingHotUpdate}
            onScrollTopChange={handleFeedScrollTopChange}
            onOpenHotFeed={() => handleSelectBoard(HOT_ARTICLES_BOARD)}
            onOpenBoardsDrawer={() => {
              if (window.innerWidth < 768) {
                setMobileScreen('boards');
              } else {
                setTabletDrawerOpen(true);
              }
            }}
            onSelectArticle={handleSelectArticle}
            onRefresh={() => loadBoard(selectedBoard, { query: activeQuery, refresh: true })}
            onLoadMore={loadMoreArticles}
            onSearch={handleSearchInBoard}
            onConfirmOver18={handleConfirmOver18}
            onComposePost={(targetBoard) => {
              if (demoMode) {
                setLoginOpen(true);
                return;
              }
              setComposerTarget({ kind: 'post', board: targetBoard });
            }}
            onJumpToArticle={handleSelectBookmark}
            onArticleDeleted={handleArticleDeleted}
            onNotify={handleNotify}
          />
        </section>

        {/* Column 3: Article Reader (Mobile: when on 'reader', Tablet/Desktop: always visible) */}
        <main
          className={`h-full min-w-0 flex-1 md:block ${
            mobileScreen === 'reader' ? 'block w-full' : 'hidden'
          }`}
        >
          <ArticleReader
            article={articleDetail}
            loading={loadingArticle}
            error={articleError}
            showBackButton={mobileScreen === 'reader'}
            isVisible={mobileScreen === 'reader' || isDesktopViewport}
            onBack={() => {
              setMobileScreen('articles');
              if (window.innerWidth < 768) {
                articleReqSeqRef.current++;
                setSelectedArticle(null);
                setArticleDetail(null);
                setArticleError(null);
                setLoadingArticle(false);
              }
            }}
            onRefresh={() => {
              if (selectedArticle) {
                loadArticle(selectedArticle.board, selectedArticle.id, { refresh: true });
              }
            }}
            onSearchInBoard={handleSearchInBoard}
            onSelectBoard={handleSelectBoard}
            onComposeReply={(art) => {
              if (demoMode) {
                setLoginOpen(true);
                return;
              }
              if (!art.aid) return;
              setComposerTarget({
                kind: 'reply',
                board: art.board,
                aid: art.aid,
                originalTitle: art.title,
              });
            }}
            onSendMailToUser={handleSendMailToUser}
            onArticleDeleted={handleArticleDeleted}
            onNotify={handleNotify}
            onOpenLogin={() => setLoginOpen(true)}
          />
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< md, 4 fixed top-level tabs) */}
      {mobileScreen !== 'reader' && (
        <nav className="pb-safe-nav grid grid-cols-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden">
          {[
            {
              id: 'hot',
              label: '熱門',
              icon: Flame,
              active: mobileScreen === 'articles' && isHotFeed,
              onClick: () => {
                if (mobileScreen === 'articles' && isHotFeed) {
                  setListScrollTopTick((n) => n + 1);
                } else if (selectedBoard !== HOT_ARTICLES_BOARD) {
                  handleSelectBoard(HOT_ARTICLES_BOARD);
                } else {
                  setMobileScreen('articles');
                }
              },
            },
            {
              id: 'boards',
              label: '看板',
              icon: Compass,
              active: mobileScreen === 'boards' || (mobileScreen === 'articles' && !isHotFeed),
              onClick: () => {
                if (mobileScreen === 'boards') {
                  mobileBoardsContainerRef.current
                    ?.querySelector('.overflow-y-auto')
                    ?.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                  setMobileScreen('boards');
                }
              },
            },
            {
              id: 'mail',
              label: '信箱',
              icon: Mail,
              active: mobileScreen === 'mail',
              dotColor: unreadMailCount > 0 ? 'bg-rose-400' : undefined,
              onClick: () => setMobileScreen('mail'),
            },
            {
              id: 'settings',
              label: '設定',
              icon: Settings,
              active: mobileScreen === 'settings',
              onClick: () => setMobileScreen('settings'),
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.active ? 'page' : undefined}
              onClick={item.onClick}
              className={`relative flex flex-col items-center justify-center gap-0.5 pt-2 pb-1 text-[0.65625rem] font-medium transition active:scale-95 ${
                item.active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <div className="relative">
                <item.icon className="h-5 w-5" />
                {item.dotColor && (
                  <span
                    className={`absolute -right-1 -top-0.5 h-2 w-2 rounded-full ${item.dotColor}`}
                  />
                )}
              </div>
              <span className="max-w-full truncate px-1">{item.label}</span>
            </button>
          ))}
        </nav>
      )}

      {/* Dismissible Self-Update Notification Banner (auto-disabled on Play Store / App Store) */}
      <UpdateBanner
        enabled={appUpdate.enabled}
        update={appUpdate.update}
        dismissed={appUpdate.dismissed}
        yieldOnMobile={mobileScreen === 'reader' || mobileScreen === 'settings'}
        onDismiss={appUpdate.dismissUpdate}
        onOpenDownload={appUpdate.openDownload}
      />

      {/* Global Toast */}
      {globalToast && (
        <div
          role="status"
          className={`minptt-fade-in pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom,0px)+5rem)] left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl border bg-[var(--bg-surface)]/95 px-4 py-2 text-center text-xs font-semibold shadow-2xl backdrop-blur-md ${
            globalToast.kind === 'err'
              ? 'border-rose-500/30 text-rose-300'
              : 'border-emerald-500/35 text-emerald-300'
          }`}
        >
          {globalToast.text}
        </div>
      )}

      {/* Modals (code-split via React.lazy & isolated Suspense boundaries) */}
      {mailModalOpen && (
        <Suspense fallback={<LazyModalFallback />}>
          <MailPanel
            asModal={true}
            onClose={() => setMailModalOpen(false)}
            onOpenLogin={() => {
              setMailModalOpen(false);
              setLoginOpen(true);
            }}
            onUnreadCountChange={setUnreadMailCount}
            composePrefill={mailPrefill}
            onConsumePrefill={handleConsumeMailPrefill}
          />
        </Suspense>
      )}
      {composerTarget && (
        <Suspense fallback={<LazyModalFallback />}>
          <PostComposerModal
            target={composerTarget}
            onClose={() => setComposerTarget(null)}
            onOpenLogin={() => setLoginOpen(true)}
            onPublished={handleArticlePublished}
          />
        </Suspense>
      )}
      {settingsOpen && (
        <Suspense fallback={<LazyModalFallback />}>
          <SettingsPanel
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            onOpenLogin={() => setLoginOpen(true)}
            asModal={true}
            appUpdate={settingsAppUpdate}
          />
        </Suspense>
      )}
      {loginOpen && (
        <Suspense fallback={<LazyModalFallback />}>
          <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppStoreProvider>
      <MinPttAppShell />
    </AppStoreProvider>
  );
}
