import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Flame,
  List,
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
  getStaleHotArticles,
  getStaleHotBoards,
} from './api/pttApi';
import { AppStoreProvider, useAppStore } from './store/useAppStore';
import { useBbsSession } from './hooks/useBbsSession';
import { BoardsPanel, type BoardTab } from './components/Boards/BoardsPanel';
import { ArticleList, type HotFeedMeta } from './components/Articles/ArticleList';
import { ArticleReader } from './components/Reader/ArticleReader';
import type { MailComposePrefill } from './components/Mail/MailPanel';
import type { PostComposerTarget } from './components/Composer/PostComposerModal';
import { PwaInstallPrompt } from './components/Layout/PwaInstallPrompt';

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
  const { settings, favorites, bookmarks, history, updateSettings, recordArticleVisit } =
    useAppStore();
  const bbs = useBbsSession();

  // Hot boards (SWR instant hydrate from last session)
  const [hotBoards, setHotBoards] = useState<BoardInfo[]>(() => getStaleHotBoards());
  const [loadingHot, setLoadingHot] = useState(false);
  const [hotError, setHotError] = useState<string | null>(null);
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
  const [hotMode, setHotMode] = useState<HotArticlesMode>('all');
  const [hotMeta, setHotMeta] = useState<HotFeedMeta | null>(() =>
    initialStaleHot
      ? {
          scannedCount: initialStaleHot.scannedBoards.length,
          skippedOver18Boards: initialStaleHot.skippedOver18Boards,
          updatedAt: initialStaleHot.updatedAt,
        }
      : null,
  );
  const [activeQuery, setActiveQuery] = useState<string>('');
  const [articles, setArticles] = useState<ArticleSummary[]>(() => initialStaleHot?.articles ?? []);
  const [pinnedArticles, setPinnedArticles] = useState<ArticleSummary[]>([]);
  const [prevPage, setPrevPage] = useState<number | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [requiresOver18, setRequiresOver18] = useState(false);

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
  const [globalToast, setGlobalToast] = useState<string | null>(null);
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
  const publishReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (globalToastTimerRef.current) clearTimeout(globalToastTimerRef.current);
      if (publishReloadTimerRef.current) clearTimeout(publishReloadTimerRef.current);
    };
  }, []);

  const showGlobalToast = useCallback((msg: string) => {
    setGlobalToast(msg);
    if (globalToastTimerRef.current) clearTimeout(globalToastTimerRef.current);
    globalToastTimerRef.current = setTimeout(
      () => setGlobalToast((cur) => (cur === msg ? null : cur)),
      3000,
    );
  }, []);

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

  const loadBoard = useCallback(
    async (
      board: string,
      opts: {
        query?: string;
        refresh?: boolean;
        over18Override?: boolean;
        hotModeOverride?: HotArticlesMode;
      } = {},
    ) => {
      const seq = ++boardReqSeqRef.current;
      const query = opts.query ?? '';
      const over18 = opts.over18Override ?? settings.over18Confirmed;
      setLoadingBoard(true);
      setLoadingMore(false);
      setBoardError(null);
      setRequiresOver18(false);
      try {
        if (board === HOT_ARTICLES_BOARD) {
          const mode = opts.hotModeOverride ?? hotMode;
          const res = await fetchHotArticles({
            mode,
            hotBoards: hotBoardsRef.current,
            favorites: favoritesRef.current,
            over18,
            refresh: Boolean(opts.refresh),
            onProgress: (partial) => {
              if (seq !== boardReqSeqRef.current) return;
              setArticles(partial.articles);
              setPinnedArticles([]);
              setPrevPage(null);
              setHotMeta({
                scannedCount: partial.scannedBoards.length,
                skippedOver18Boards: partial.skippedOver18Boards,
                updatedAt: partial.updatedAt,
              });
            },
          });
          if (seq !== boardReqSeqRef.current) return;
          setArticles(res.articles);
          setPinnedArticles([]);
          setPrevPage(null);
          setHotMeta({
            scannedCount: res.scannedBoards.length,
            skippedOver18Boards: res.skippedOver18Boards,
            updatedAt: res.updatedAt,
          });
          return;
        }

        setHotMeta(null);
        const res = await fetchBoardPage({
          board,
          query: query || null,
          over18,
          refresh: Boolean(opts.refresh),
        });
        if (seq !== boardReqSeqRef.current) return;
        if (res.requiresOver18) {
          setRequiresOver18(true);
          setArticles([]);
          setPinnedArticles([]);
          setPrevPage(null);
          return;
        }
        setArticles(res.articles);
        setPinnedArticles(res.pinnedArticles);
        setPrevPage(res.prevPage);
      } catch (err) {
        if (seq !== boardReqSeqRef.current) return;
        setBoardError(err instanceof Error ? err.message : '無法載入文章列表');
      } finally {
        if (seq === boardReqSeqRef.current) {
          setLoadingBoard(false);
        }
      }
    },
    [settings.over18Confirmed, hotMode],
  );

  useEffect(() => {
    const refresh = pendingOver18BoardRefreshRef.current;
    pendingOver18BoardRefreshRef.current = false;
    void loadBoard(selectedBoard, { query: activeQuery, refresh });
  }, [selectedBoard, activeQuery, loadBoard]);

  // Reload hot favorites feed when the user edits favorites while viewing it
  const prevFavKeyRef = useRef(favoritesKey);
  useEffect(() => {
    if (prevFavKeyRef.current === favoritesKey) return;
    prevFavKeyRef.current = favoritesKey;
    if (selectedBoard === HOT_ARTICLES_BOARD && hotMode === 'favorites') {
      void loadBoard(HOT_ARTICLES_BOARD, { hotModeOverride: 'favorites' });
    }
  }, [favoritesKey, selectedBoard, hotMode, loadBoard]);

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
        const next = res.articles.filter((a) => !seen.has(`${a.board}:${a.id}`));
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
  }, [prevPage, loadingMore, selectedBoard, activeQuery, settings.over18Confirmed]);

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
      setArticles([]);
      setPinnedArticles([]);
      setPrevPage(null);
      setRequiresOver18(false);
      setHotMeta(null);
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
    setArticles([]);
    setHotMeta(null);
    setHotMode(nextMode);
  };

  const handleSelectArticle = (article: ArticleSummary) => {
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

  const handleSendMailToUser = useCallback((userId: string, subjectHint?: string) => {
    setMailPrefill({ to: userId, subject: subjectHint, nonce: Date.now() });
    if (window.innerWidth < 768) {
      setMobileScreen('mail');
    } else {
      setMailModalOpen(true);
    }
  }, []);

  const handleConsumeMailPrefill = useCallback(() => {
    setMailPrefill(null);
  }, []);

  // Auto-login with saved OS Keychain / Keystore credentials on startup & reconnect on foreground resume.
  // Also send coarse anonymous heartbeat telemetry on mount & foreground resume.
  useEffect(() => {
    void trackHeartbeat();
    if (!isNativeApp()) return;
    void pttBbsSession.tryAutoLogin(true);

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
  }, []);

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
      setSelectedBoard(HOT_ARTICLES_BOARD);
      setActiveQuery('');
      setMobileScreen('articles');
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
              selectedBoard={selectedBoard}
              activeTab={boardTab}
              onTabChange={setBoardTab}
              onSelectBoard={handleSelectBoard}
              onSelectBookmark={handleSelectBookmark}
              onRefreshHot={() => loadHot(true)}
              onOpenLogin={() => setLoginOpen(true)}
            />
          </div>

          {/* Desktop Sidebar Bottom Account, Mail & Settings Dock */}
          <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5">
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  bbs.isAuthenticated ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {bbs.isAuthenticated && bbs.username ? bbs.username : '登入 PTT 帳號'}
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
          <div className="fixed inset-0 z-40 hidden bg-black/60 backdrop-blur-xs md:flex xl:hidden">
            <div className="relative flex h-full w-80 flex-col border-r border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
              <div className="min-h-0 flex-1">
                <BoardsPanel
                  hotBoards={hotBoards}
                  loadingHot={loadingHot}
                  hotError={hotError}
                  selectedBoard={selectedBoard}
                  activeTab={boardTab}
                  onTabChange={setBoardTab}
                  onSelectBoard={handleSelectBoard}
                  onSelectBookmark={handleSelectBookmark}
                  onRefreshHot={() => loadHot(true)}
                  onOpenLogin={() => {
                    setTabletDrawerOpen(false);
                    setLoginOpen(true);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setLoginOpen(true);
                  }}
                  className="flex flex-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold"
                >
                  <User className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                  {bbs.isAuthenticated && bbs.username ? bbs.username : '登入 PTT'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setMailModalOpen(true);
                  }}
                  title="PTT 信箱"
                  className="relative rounded-xl bg-[var(--bg-elevated)] p-2 text-[var(--text-secondary)]"
                >
                  <Mail className="h-4 w-4" />
                  {unreadMailCount > 0 && (
                    <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabletDrawerOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="rounded-xl bg-[var(--bg-elevated)] p-2 text-[var(--text-secondary)]"
                >
                  <Settings className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setTabletDrawerOpen(false)}
                  className="rounded-xl bg-[var(--bg-elevated)] p-2 text-[var(--text-secondary)]"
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
          <div className="h-full w-full md:hidden">
            <BoardsPanel
              hotBoards={hotBoards}
              loadingHot={loadingHot}
              hotError={hotError}
              selectedBoard={selectedBoard}
              activeTab={boardTab}
              onTabChange={setBoardTab}
              onSelectBoard={handleSelectBoard}
              onSelectBookmark={handleSelectBookmark}
              onRefreshHot={() => loadHot(true)}
              onOpenLogin={() => setLoginOpen(true)}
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
            isVisible={mobileScreen === 'articles' || isDesktopViewport}
            scrollToTopSignal={listScrollTopTick}
            onHotModeChange={handleHotModeChange}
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
            onComposePost={(targetBoard) => setComposerTarget({ kind: 'post', board: targetBoard })}
            onJumpToArticle={handleSelectBookmark}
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
              if (!art.aid) return;
              setComposerTarget({
                kind: 'reply',
                board: art.board,
                aid: art.aid,
                originalTitle: art.title,
              });
            }}
            onSendMailToUser={handleSendMailToUser}
            onOpenLogin={() => setLoginOpen(true)}
          />
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< md, compact safe-area spacing) */}
      {mobileScreen !== 'reader' && (
        <nav className="pb-safe-nav grid grid-cols-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden">
          {[
            {
              id: 'boards',
              label: '看板',
              icon: Compass,
              active: mobileScreen === 'boards',
              onClick: () => setMobileScreen('boards'),
            },
            {
              id: 'articles',
              label: isHotFeed ? '熱門文章' : selectedBoard,
              icon: isHotFeed ? Flame : List,
              active: mobileScreen === 'articles',
              onClick: () => {
                if (mobileScreen === 'articles') {
                  setListScrollTopTick((n) => n + 1);
                } else {
                  setMobileScreen('articles');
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

      {/* Global Toast */}
      {globalToast && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-emerald-500/35 bg-[var(--bg-surface)]/95 px-4 py-2 text-xs font-semibold text-emerald-300 shadow-2xl backdrop-blur-md">
          {globalToast}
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
            onPublished={(targetBoard) => {
              showGlobalToast(`已發表至 ${targetBoard} 板，正在更新列表…`);
              if (publishReloadTimerRef.current) clearTimeout(publishReloadTimerRef.current);
              publishReloadTimerRef.current = setTimeout(() => {
                if (selectedBoardRef.current.toLowerCase() === targetBoard.toLowerCase()) {
                  void loadBoard(targetBoard, {
                    query: activeQueryRef.current,
                    refresh: true,
                  });
                }
              }, 900);
            }}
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
