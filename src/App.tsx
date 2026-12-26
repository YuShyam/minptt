import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  List,
  Settings,
  Terminal,
  User,
  X,
} from 'lucide-react';
import type { ArticleDetail, ArticleSummary, BoardInfo } from '../shared/types';
import { App as CapApp } from '@capacitor/app';
import { isNativeApp } from './native/pttNative';
import { fetchArticleDetail, fetchBoardPage, fetchHotBoards } from './api/pttApi';
import { AppStoreProvider, useAppStore } from './store/useAppStore';
import { useBbsSession } from './hooks/useBbsSession';
import { BoardsPanel, type BoardTab } from './components/Boards/BoardsPanel';
import { ArticleList } from './components/Articles/ArticleList';
import { ArticleReader } from './components/Reader/ArticleReader';
import { LoginModal } from './components/Terminal/LoginModal';
import { BbsTerminalModal } from './components/Terminal/BbsTerminalModal';
import { SettingsPanel } from './components/Settings/SettingsPanel';
import { PwaInstallPrompt } from './components/Layout/PwaInstallPrompt';

type MobileScreen = 'boards' | 'articles' | 'reader' | 'settings';

function parseHashRoute(): { board: string; articleId: string | null } {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  if (!hash) return { board: 'Stock', articleId: null };
  const parts = hash.split('/').filter(Boolean);
  const board = decodeURIComponent(parts[0] || 'Stock');
  const articleId = parts[1] ? decodeURIComponent(parts[1]) : null;
  return { board, articleId };
}

function MinPttAppShell() {
  const initialRoute = useMemo(() => parseHashRoute(), []);
  const { settings, updateSettings, markRead } = useAppStore();
  const bbs = useBbsSession();

  // Hot boards
  const [hotBoards, setHotBoards] = useState<BoardInfo[]>([]);
  const [loadingHot, setLoadingHot] = useState(false);
  const [hotError, setHotError] = useState<string | null>(null);
  const [boardTab, setBoardTab] = useState<BoardTab>('favorites');

  // Active board & articles
  const [selectedBoard, setSelectedBoard] = useState<string>(initialRoute.board);
  const [activeQuery, setActiveQuery] = useState<string>('');
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [pinnedArticles, setPinnedArticles] = useState<ArticleSummary[]>([]);
  const [prevPage, setPrevPage] = useState<number | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [requiresOver18, setRequiresOver18] = useState(false);

  // Active article reader
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(initialRoute.articleId);
  const [articleDetail, setArticleDetail] = useState<ArticleDetail | null>(null);
  const [loadingArticle, setLoadingArticle] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);

  // Responsive navigation & modals
  const [mobileScreen, setMobileScreen] = useState<MobileScreen>(
    initialRoute.articleId ? 'reader' : 'articles',
  );
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Sync URL hash
  useEffect(() => {
    const nextHash = selectedArticleId
      ? `#/${encodeURIComponent(selectedBoard)}/${encodeURIComponent(selectedArticleId)}`
      : `#/${encodeURIComponent(selectedBoard)}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [selectedBoard, selectedArticleId]);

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

  const loadBoard = useCallback(
    async (
      board: string,
      opts: { query?: string; refresh?: boolean; over18Override?: boolean } = {},
    ) => {
      const seq = ++boardReqSeqRef.current;
      const query = opts.query ?? '';
      const over18 = opts.over18Override ?? settings.over18Confirmed;
      setLoadingBoard(true);
      setBoardError(null);
      setRequiresOver18(false);
      try {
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
    [settings.over18Confirmed],
  );

  useEffect(() => {
    loadBoard(selectedBoard, { query: activeQuery });
  }, [selectedBoard, activeQuery, loadBoard]);

  const loadMoreArticles = useCallback(async () => {
    if (!prevPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchBoardPage({
        board: selectedBoard,
        page: prevPage,
        query: activeQuery || null,
        over18: settings.over18Confirmed,
      });
      setArticles((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        const next = res.articles.filter((a) => !seen.has(a.id));
        return [...prev, ...next];
      });
      setPrevPage(res.prevPage);
    } catch {
      // keep existing articles
    } finally {
      setLoadingMore(false);
    }
  }, [prevPage, loadingMore, selectedBoard, activeQuery, settings.over18Confirmed]);

  const loadArticle = useCallback(
    async (
      board: string,
      articleId: string,
      opts: { refresh?: boolean; over18Override?: boolean } = {},
    ) => {
      const seq = ++articleReqSeqRef.current;
      setLoadingArticle(true);
      setArticleError(null);
      try {
        const detail = await fetchArticleDetail({
          board,
          articleId,
          over18: opts.over18Override ?? settings.over18Confirmed,
          refresh: Boolean(opts.refresh),
        });
        if (seq !== articleReqSeqRef.current) return;
        if (detail.requiresOver18) {
          setRequiresOver18(true);
          setArticleDetail(null);
          return;
        }
        setArticleDetail(detail);
        markRead(board, articleId);
      } catch (err) {
        if (seq !== articleReqSeqRef.current) return;
        setArticleError(err instanceof Error ? err.message : '無法載入文章');
      } finally {
        if (seq === articleReqSeqRef.current) {
          setLoadingArticle(false);
        }
      }
    },
    [settings.over18Confirmed, markRead],
  );

  useEffect(() => {
    if (selectedArticleId) {
      loadArticle(selectedBoard, selectedArticleId);
    }
  }, [selectedBoard, selectedArticleId, loadArticle]);

  const handleSelectBoard = (board: string) => {
    if (board.toLowerCase() !== selectedBoard.toLowerCase()) {
      setArticles([]);
      setPinnedArticles([]);
      setPrevPage(null);
      setRequiresOver18(false);
    }
    setSelectedBoard(board);
    setActiveQuery('');
    setSelectedArticleId(null);
    setArticleDetail(null);
    setMobileScreen('articles');
    setTabletDrawerOpen(false);
  };

  const handleSelectArticle = (article: ArticleSummary) => {
    setSelectedArticleId(article.id);
    setMobileScreen('reader');
  };

  const handleSelectBookmark = (board: string, articleId: string) => {
    setSelectedBoard(board);
    setActiveQuery('');
    setSelectedArticleId(articleId);
    setMobileScreen('reader');
    setTabletDrawerOpen(false);
  };

  const handleConfirmOver18 = () => {
    updateSettings({ over18Confirmed: true });
    loadBoard(selectedBoard, { query: activeQuery, over18Override: true, refresh: true });
    if (selectedArticleId) {
      loadArticle(selectedBoard, selectedArticleId, { over18Override: true, refresh: true });
    }
  };

  const handleSearchInBoard = (query: string) => {
    setActiveQuery(query);
    setMobileScreen('articles');
  };

  // Android hardware back button handling in Capacitor native shell
  useEffect(() => {
    if (!isNativeApp()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      if (terminalOpen) {
        setTerminalOpen(false);
      } else if (loginOpen) {
        setLoginOpen(false);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      } else if (tabletDrawerOpen) {
        setTabletDrawerOpen(false);
      } else if (mobileScreen === 'reader') {
        setMobileScreen('articles');
        setSelectedArticleId(null);
      } else if (mobileScreen === 'settings' || mobileScreen === 'boards') {
        setMobileScreen('articles');
      } else {
        CapApp.exitApp().catch(() => {});
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      handle?.remove().catch(() => {});
    };
  }, [terminalOpen, loginOpen, settingsOpen, tabletDrawerOpen, mobileScreen]);

  // Global desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (loginOpen || terminalOpen || settingsOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'j' || e.key === 'k') {
        const readable = articles.filter((a) => !a.isDeleted);
        if (readable.length === 0) return;
        const curIdx = readable.findIndex((a) => a.id === selectedArticleId);
        const nextIdx =
          e.key === 'j'
            ? curIdx < 0
              ? 0
              : Math.min(readable.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        setSelectedArticleId(readable[nextIdx].id);
      } else if (e.key === 'r') {
        if (selectedArticleId) {
          loadArticle(selectedBoard, selectedArticleId, { refresh: true });
        } else {
          loadBoard(selectedBoard, { query: activeQuery, refresh: true });
        }
      } else if (e.key === 'g') {
        document.getElementById('minptt-pushes')?.scrollIntoView({ behavior: 'smooth' });
      } else if (e.key === 't') {
        setTerminalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    articles,
    selectedArticleId,
    selectedBoard,
    activeQuery,
    loginOpen,
    terminalOpen,
    settingsOpen,
    loadArticle,
    loadBoard,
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
              onOpenTerminal={() => setTerminalOpen(true)}
              onOpenLogin={() => setLoginOpen(true)}
            />
          </div>

          {/* Desktop Sidebar Bottom Account & Settings Dock */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5">
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  bbs.status === 'logged_in' ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {bbs.status === 'logged_in' && bbs.username ? bbs.username : '登入 PTT 帳號'}
              </span>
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
                  onOpenTerminal={() => {
                    setTabletDrawerOpen(false);
                    setTerminalOpen(true);
                  }}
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
                  {bbs.status === 'logged_in' && bbs.username ? bbs.username : '登入 PTT'}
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
              onOpenTerminal={() => setTerminalOpen(true)}
              onOpenLogin={() => setLoginOpen(true)}
            />
          </div>
        )}

        {/* Mobile Fullscreen Settings Screen (< md) */}
        {mobileScreen === 'settings' && (
          <div className="h-full w-full md:hidden">
            <SettingsPanel open={true} asModal={false} />
          </div>
        )}

        {/* Column 2: Article List (Mobile: when on 'articles', Tablet/Desktop: always visible) */}
        <section
          className={`h-full shrink-0 border-r border-[var(--border-subtle)] md:block md:w-[350px] lg:w-[385px] ${
            mobileScreen === 'articles' ? 'block w-full' : 'hidden'
          }`}
        >
          <ArticleList
            board={selectedBoard}
            boardTitle={activeBoardInfo?.title}
            articles={articles}
            pinnedArticles={pinnedArticles}
            selectedArticleId={selectedArticleId}
            loading={loadingBoard}
            loadingMore={loadingMore}
            error={boardError}
            requiresOver18={requiresOver18}
            activeQuery={activeQuery}
            hasMore={Boolean(prevPage)}
            showMenuButton={true}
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
            onBack={() => {
              setMobileScreen('articles');
              if (window.innerWidth < 768) {
                setSelectedArticleId(null);
              }
            }}
            onRefresh={() => {
              if (selectedArticleId) {
                loadArticle(selectedBoard, selectedArticleId, { refresh: true });
              }
            }}
            onSearchInBoard={handleSearchInBoard}
            onOpenLogin={() => setLoginOpen(true)}
            onOpenTerminal={() => setTerminalOpen(true)}
          />
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< md, hidden when reading an article so Push Composer takes bottom edge) */}
      {mobileScreen !== 'reader' && (
        <nav className="pb-safe grid grid-cols-5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden">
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
              label: selectedBoard,
              icon: List,
              active: mobileScreen === 'articles',
              onClick: () => setMobileScreen('articles'),
            },
            {
              id: 'account',
              label: bbs.status === 'logged_in' ? '已登入' : '帳號',
              icon: User,
              active: loginOpen,
              dot: bbs.status === 'logged_in',
              onClick: () => setLoginOpen(true),
            },
            {
              id: 'terminal',
              label: '終端機',
              icon: Terminal,
              active: terminalOpen,
              onClick: () => setTerminalOpen(true),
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
              className={`relative flex flex-col items-center justify-center gap-0.5 py-2 text-[10.5px] font-medium transition ${
                item.active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <div className="relative">
                <item.icon className="h-5 w-5" />
                {item.dot && (
                  <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-emerald-400" />
                )}
              </div>
              <span className="max-w-full truncate px-1">{item.label}</span>
            </button>
          ))}
        </nav>
      )}

      {/* Modals */}
      <LoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onOpenTerminal={() => setTerminalOpen(true)}
      />
      <BbsTerminalModal open={terminalOpen} onClose={() => setTerminalOpen(false)} />
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} asModal={true} />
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
