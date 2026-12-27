// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOT_ARTICLES_BOARD,
  type ArticleSummary,
  type HotArticleItem,
  type HotArticlesMode,
} from '../../../shared/types';

const mocks = vi.hoisted(() => ({
  bbsSnapshot: {
    status: 'logged_in' as const,
    statusText: '已登入 PTT（myuser）',
    username: 'myuser' as string | null,
    effectiveUsername: 'myuser' as string | null,
    accountState: 'connected' as const,
    savedAccounts: ['myuser'],
    isAuthenticated: true,
    hasSavedCredentials: true,
    lastError: null as string | null,
  },
  usePullToRefreshCalls: [] as Array<{ enabled?: boolean }>,
  usePullUpToRefreshCalls: [] as Array<{ enabled?: boolean }>,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => false,
    getPlatform: () => 'web',
  },
  registerPlugin: () => ({}),
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT', Default: 'DEFAULT' },
  SystemBars: { setStyle: vi.fn(async () => {}) },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async () => ({ remove: async () => {} })),
  },
}));

vi.mock('../../hooks/useBbsSession', () => ({
  useBbsSession: () => mocks.bbsSnapshot,
}));

vi.mock('../../bbs/session', () => ({
  pttBbsSession: {
    getSnapshot: () => mocks.bbsSnapshot,
    disconnect: vi.fn(),
    reconnectNow: vi.fn(async () => {}),
    loginSavedAccount: vi.fn(async () => {}),
    switchAccount: vi.fn(async () => {}),
    removeSavedAccount: vi.fn(async () => {}),
    deleteArticle: vi.fn(async () => {}),
  },
}));

vi.mock('../../lib/hotThumbnailHydrator', () => ({
  getThumbCacheKey: (board: string, id: string) => `${board.toLowerCase()}:${id}`,
  hydrateHotThumbnails: vi.fn(() => () => {}),
}));

vi.mock('../../hooks/useMobileGestures', async () => {
  const actual = await vi.importActual<typeof import('../../hooks/useMobileGestures')>(
    '../../hooks/useMobileGestures',
  );
  return {
    ...actual,
    usePullToRefresh: (opts: Parameters<typeof actual.usePullToRefresh>[0]) => {
      mocks.usePullToRefreshCalls.push({ enabled: opts.enabled });
      return actual.usePullToRefresh(opts);
    },
    usePullUpToRefresh: (opts: Parameters<typeof actual.usePullUpToRefresh>[0]) => {
      mocks.usePullUpToRefreshCalls.push({ enabled: opts.enabled });
      return actual.usePullUpToRefresh(opts);
    },
  };
});

vi.mock('../../native/pttNative', async () => {
  const actual = await vi.importActual<typeof import('../../native/pttNative')>(
    '../../native/pttNative',
  );
  return {
    ...actual,
    isNativeApp: () => false,
    shareArticleNative: vi.fn(async () => 'copied' as const),
    openExternalUrl: vi.fn(async () => {}),
  };
});

import { AppStoreProvider, useAppStore } from '../../store/useAppStore';
import { ArticleList } from './ArticleList';
import { SettingsPanel } from '../Settings/SettingsPanel';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function seedPersistedState(partial: Record<string, unknown>) {
  window.localStorage.setItem('minptt_state_v1', JSON.stringify(partial));
}

function makeArticle(
  index: number,
  overrides: Partial<ArticleSummary> = {},
): ArticleSummary {
  const id = `M.1735000${String(index).padStart(3, '0')}.A.AAA`;
  return {
    id,
    board: 'Gossiping',
    title: `[問卦] 測試文章 #${index}`,
    category: '問卦',
    cleanTitle: `[問卦] 測試文章 #${index}`,
    isReply: false,
    author: `user${index}`,
    date: '12/27',
    pushRaw: '15',
    pushScore: 15,
    url: `https://www.ptt.cc/bbs/Gossiping/${id}.html`,
    aid: `#1Test${String(index).padStart(3, '0')}`,
    isPinned: false,
    isDeleted: false,
    ...overrides,
  };
}

function makeHotArticle(index: number, overrides: Partial<HotArticleItem> = {}): HotArticleItem {
  const id = `M.1735001${String(index).padStart(3, '0')}.A.HOT`;
  return {
    id,
    board: 'Gossiping',
    title: `[爆卦] 熱門文章 #${index}`,
    category: '爆卦',
    cleanTitle: `[爆卦] 熱門文章 #${index}`,
    isReply: false,
    author: `hotuser${index}`,
    date: '12/27',
    pushRaw: '爆',
    pushScore: 100,
    url: `https://www.ptt.cc/bbs/Gossiping/${id}.html`,
    aid: `#1Hot${String(index).padStart(3, '0')}`,
    isPinned: false,
    isDeleted: false,
    hotScore: 300 - index * 20,
    ageHours: 1,
    createdAt: Math.floor(Date.now() / 1000) - 3600,
    ...overrides,
  };
}

function makeDefaultBoardProps(
  overrides: Partial<React.ComponentProps<typeof ArticleList>> = {},
): React.ComponentProps<typeof ArticleList> {
  // PTT board API returns newest-first: [newest (#3), middle (#2), oldest (#1)]
  return {
    board: 'Gossiping',
    boardTitle: '綜合 ◎ 八卦板',
    articles: [
      makeArticle(3, { title: '[問卦] 最新文章 #3' }),
      makeArticle(2, { title: '[問卦] 中間文章 #2' }),
      makeArticle(1, { title: '[問卦] 最舊文章 #1' }),
    ],
    pinnedArticles: [
      makeArticle(99, {
        id: 'M.1730000001.A.PIN',
        title: '[公告] 八卦板板規',
        category: '公告',
        isPinned: true,
      }),
    ],
    selectedArticleKey: null,
    loading: false,
    loadingMore: false,
    error: null,
    requiresOver18: false,
    activeQuery: '',
    hasMore: true,
    isHotFeed: false,
    isVisible: true,
    onSelectArticle: vi.fn(),
    onRefresh: vi.fn(),
    onLoadMore: vi.fn(),
    onSearch: vi.fn(),
    onConfirmOver18: vi.fn(),
    ...overrides,
  };
}

function renderWithStore(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(<AppStoreProvider>{ui}</AppStoreProvider>);
  });
  return {
    container,
    rerender(nextUi: React.ReactElement) {
      act(() => {
        root.render(<AppStoreProvider>{nextUi}</AppStoreProvider>);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function setScrollMetrics(
  el: HTMLElement,
  {
    scrollHeight,
    scrollTop,
    clientHeight,
  }: { scrollHeight: number; scrollTop?: number; clientHeight?: number },
) {
  Object.defineProperty(el, 'scrollHeight', {
    value: scrollHeight,
    configurable: true,
  });
  if (clientHeight !== undefined) {
    Object.defineProperty(el, 'clientHeight', {
      value: clientHeight,
      configurable: true,
    });
  }
  if (scrollTop !== undefined) {
    el.scrollTop = scrollTop;
  }
}

function makeTouchEvent(
  type: string,
  x: number,
  y: number,
  opts: {
    touches?: Array<{ clientX: number; clientY: number }>;
    cancelable?: boolean;
  } = {},
): Event {
  const evt = new Event(type, { bubbles: true, cancelable: opts.cancelable ?? true });
  const touchList = opts.touches ?? (type === 'touchend' ? [] : [{ clientX: x, clientY: y }]);
  Object.defineProperty(evt, 'touches', { value: touchList });
  Object.defineProperty(evt, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
  return evt;
}

describe('Reverse Article List (classic PTT bottom-newest order)', () => {
  beforeEach(() => {
    const memStorage = createMemoryStorage();
    Object.defineProperty(window, 'localStorage', {
      value: memStorage,
      configurable: true,
      writable: true,
    });
    vi.clearAllMocks();
    mocks.usePullToRefreshCalls.length = 0;
    mocks.usePullUpToRefreshCalls.length = 0;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('defaults reverseArticleList to false (including legacy localStorage), rendering newest first, pinned at top, and 載入更舊文章 at bottom', () => {
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        over18Confirmed: true,
        pwaBannerDismissed: false,
        appendPostSignature: true,
        hotFeedLayout: 'by-board',
      },
    });

    let observedReverse: boolean | undefined;
    function Inspector() {
      const { settings } = useAppStore();
      observedReverse = settings.reverseArticleList;
      return null;
    }

    const view = renderWithStore(
      <>
        <Inspector />
        <ArticleList {...makeDefaultBoardProps()} />
      </>,
    );

    expect(observedReverse).toBe(false);

    const itemsWrap = view.container.querySelector('[data-testid="article-list-items"]')!;
    const rowButtons = Array.from(itemsWrap.querySelectorAll('button'));
    expect(rowButtons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('最新文章 #3'),
      expect.stringContaining('中間文章 #2'),
      expect.stringContaining('最舊文章 #1'),
    ]);

    const pinned = view.container.querySelector('[data-testid="pinned-articles-section"]')!;
    const loadMore = view.container.querySelector('[data-testid="article-list-load-more"]')!;
    expect(pinned.textContent).toContain('置底公告（1）');
    expect(loadMore.textContent).toContain('載入更舊文章');

    // DOM order: pinned BEFORE articles, loadMore AFTER articles
    expect(pinned.compareDocumentPosition(itemsWrap) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(itemsWrap.compareDocumentPosition(loadMore) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Pull-to-refresh remains enabled in normal mode, while bottom pull-up refresh is disabled & not rendered
    expect(mocks.usePullToRefreshCalls.at(-1)?.enabled).toBe(true);
    expect(mocks.usePullUpToRefreshCalls.at(-1)?.enabled).toBe(false);
    expect(view.container.querySelector('[data-testid="reversed-pullup-footer"]')).toBeNull();

    view.unmount();
  });

  it('reverses regular board order when reverseArticleList is true: oldest first, newest at bottom, 置底公告 at bottom, 載入更舊文章 at top, and auto-scrolls to bottom on initial load', () => {
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: true,
        over18Confirmed: true,
        pwaBannerDismissed: false,
        appendPostSignature: true,
        hotFeedLayout: 'by-board',
      },
    });

    const onLoadMore = vi.fn();
    const onRefresh = vi.fn();
    // Simulate initial loading=true, articles=[] so we can attach realistic scrollHeight before articles arrive
    const view = renderWithStore(
      <ArticleList
        {...makeDefaultBoardProps({
          articles: [],
          loading: true,
          onLoadMore,
          onRefresh,
        })}
      />,
    );

    const scrollEl = view.container.querySelector(
      '[data-testid="article-list-scroll"]',
    ) as HTMLDivElement;
    expect(scrollEl).toBeTruthy();
    setScrollMetrics(scrollEl, { scrollHeight: 1600, scrollTop: 0 });

    // Articles finish loading
    view.rerender(
      <ArticleList
        {...makeDefaultBoardProps({
          loading: false,
          onLoadMore,
          onRefresh,
        })}
      />,
    );

    // 1. Auto-scrolled directly to bottom on initial board entry
    expect(scrollEl.scrollTop).toBe(1600);

    // 2. Oldest renders first, newest renders at bottom, with contentVisibility disabled to avoid scrollHeight drift
    const itemsWrap = view.container.querySelector('[data-testid="article-list-items"]')!;
    const rowButtons = Array.from(itemsWrap.querySelectorAll('button'));
    expect(rowButtons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('最舊文章 #1'),
      expect.stringContaining('中間文章 #2'),
      expect.stringContaining('最新文章 #3'),
    ]);
    for (const btn of rowButtons) {
      expect((btn as HTMLElement).style.contentVisibility).toBe('');
    }

    // 3. DOM order: loadMore at TOP -> articles -> 置底公告 -> reversed-pullup-footer at VERY BOTTOM
    const loadMore = view.container.querySelector('[data-testid="article-list-load-more"]')!;
    const pinned = view.container.querySelector('[data-testid="pinned-articles-section"]')!;
    const pullUpFooter = view.container.querySelector(
      '[data-testid="reversed-pullup-footer"]',
    ) as HTMLButtonElement;
    expect(loadMore.textContent).toContain('載入更舊文章');
    expect(pinned.textContent).toContain('置底公告（1）');
    expect(pullUpFooter).toBeTruthy();
    expect(pullUpFooter.textContent).toContain('上拉或點擊更新最新文章');
    expect(pullUpFooter.className).toContain('no-touch-callout');
    expect(pullUpFooter.className).toContain('select-none');

    expect(loadMore.compareDocumentPosition(itemsWrap) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(itemsWrap.compareDocumentPosition(pinned) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pinned.compareDocumentPosition(pullUpFooter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 4. Clicking top 載入更舊文章 triggers onLoadMore, and clicking bottom reversed-pullup-footer triggers onRefresh
    const loadMoreBtn = loadMore.querySelector('button')!;
    act(() => {
      loadMoreBtn.click();
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    act(() => {
      pullUpFooter.click();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // 5. Top pull-to-refresh is strictly disabled, bottom pull-up is enabled, no 下拉 hint appears, and header refresh button is visible on mobile
    expect(mocks.usePullToRefreshCalls.at(-1)?.enabled).toBe(false);
    expect(mocks.usePullUpToRefreshCalls.at(-1)?.enabled).toBe(true);
    expect(view.container.textContent).not.toContain('下拉');
    const refreshBtn = view.container.querySelector('button[aria-label="重新整理文章列表"]')!;
    expect(refreshBtn.className).toContain('flex');
    expect(refreshBtn.className).not.toContain('hidden');

    view.unmount();
  });

  it('auto-triggers onLoadMore near top (scrollTop <= 140) and preserves scroll position on prepend without jump', () => {
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: true,
        over18Confirmed: true,
      },
    });

    const onLoadMore = vi.fn();
    const initialProps = makeDefaultBoardProps({ onLoadMore });

    const view = renderWithStore(<ArticleList {...initialProps} />);
    const scrollEl = view.container.querySelector(
      '[data-testid="article-list-scroll"]',
    ) as HTMLDivElement;

    // Simulate settled short page-1 list where scrollHeight <= clientHeight + 140 -> MUST NOT spuriously auto-fire
    Object.defineProperty(scrollEl, 'clientHeight', { value: 600, configurable: true });
    setScrollMetrics(scrollEl, { scrollHeight: 680, scrollTop: 80 });
    act(() => {
      scrollEl.dispatchEvent(new Event('scroll'));
    });
    expect(onLoadMore).toHaveBeenCalledTimes(0);

    // Simulate settled tall container height and scroll user up to near top (scrollTop = 90)
    Object.defineProperty(scrollEl, 'clientHeight', { value: 600, configurable: true });
    setScrollMetrics(scrollEl, { scrollHeight: 1200, scrollTop: 90 });

    act(() => {
      scrollEl.dispatchEvent(new Event('scroll'));
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Older articles arrive (appended to newest-first `articles` array -> prepended at TOP in reversed UI)
    // Simulate DOM growing by +800px from prepended older articles
    setScrollMetrics(scrollEl, { scrollHeight: 2000 });
    view.rerender(
      <ArticleList
        {...makeDefaultBoardProps({
          articles: [
            ...initialProps.articles,
            makeArticle(0, { id: 'M.1734999999.A.OLD', title: '[問卦] 更舊文章 #0' }),
            makeArticle(-1, { id: 'M.1734999998.A.OLD', title: '[問卦] 最早文章 #-1' }),
          ],
          onLoadMore,
        })}
      />,
    );

    // scrollTop shifted by exactly +(2000 - 1200) = +800 -> 90 + 800 = 890 (zero jump!)
    expect(scrollEl.scrollTop).toBe(890);

    // Verify new oldest article is at top and newest remains at bottom
    const itemsWrap = view.container.querySelector('[data-testid="article-list-items"]')!;
    const rowTexts = Array.from(itemsWrap.querySelectorAll('button')).map((b) => b.textContent);
    expect(rowTexts[0]).toContain('最早文章 #-1');
    expect(rowTexts[rowTexts.length - 1]).toContain('最新文章 #3');

    // scrollToTopSignal scrolls to the newest end (bottom = scrollHeight) in reversed mode
    const scrollToSpy = vi.fn();
    scrollEl.scrollTo = scrollToSpy;
    view.rerender(
      <ArticleList
        {...makeDefaultBoardProps({
          articles: [
            ...initialProps.articles,
            makeArticle(0, { id: 'M.1734999999.A.OLD', title: '[問卦] 更舊文章 #0' }),
            makeArticle(-1, { id: 'M.1734999998.A.OLD', title: '[問卦] 最早文章 #-1' }),
          ],
          scrollToTopSignal: 1,
          onLoadMore,
        })}
      />,
    );
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 2000, behavior: 'smooth' });

    view.unmount();
  });

  it('never reverses Hot Feed even when reverseArticleList is true', () => {
    seedPersistedState({
      favorites: ['Gossiping'],
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: true,
        over18Confirmed: true,
        hotFeedLayout: 'mixed',
      },
    });

    const hotArticles = [
      makeHotArticle(1, { title: '[爆卦] 第一名熱門' }),
      makeHotArticle(2, { title: '[爆卦] 第二名熱門' }),
      makeHotArticle(3, { title: '[爆卦] 第三名熱門' }),
    ];

    const view = renderWithStore(
      <ArticleList
        {...makeDefaultBoardProps({
          board: HOT_ARTICLES_BOARD,
          isHotFeed: true,
          hotMode: 'all' as HotArticlesMode,
          articles: hotArticles,
          pinnedArticles: [],
          hasMore: false,
        })}
      />,
    );

    const itemsWrap = view.container.querySelector('[data-testid="article-list-items"]')!;
    const rowButtons = Array.from(itemsWrap.querySelectorAll('button'));
    expect(rowButtons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('第一名熱門'),
      expect.stringContaining('第二名熱門'),
      expect.stringContaining('第三名熱門'),
    ]);
    expect(view.container.querySelector('[data-testid="reversed-pullup-footer"]')).toBeNull();
    expect(mocks.usePullToRefreshCalls.at(-1)?.enabled).toBe(true);
    expect(mocks.usePullUpToRefreshCalls.at(-1)?.enabled).toBe(false);

    view.unmount();
  });

  it('supports directional pull gestures in both modes: normal mode uses top pull-down only; reversed mode uses bottom pull-up only (even with hasMore: false) and stays anchored at bottom after refresh', () => {
    vi.useFakeTimers();

    // --- Part A: Normal mode (reverseArticleList: false) ---
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: false,
        over18Confirmed: true,
      },
    });

    const onRefreshNormal = vi.fn();
    const normalProps = makeDefaultBoardProps({
      hasMore: false,
      onRefresh: onRefreshNormal,
    });
    const normalView = renderWithStore(<ArticleList {...normalProps} />);
    const normalScroll = normalView.container.querySelector(
      '[data-testid="article-list-scroll"]',
    ) as HTMLDivElement;
    expect(normalView.container.querySelector('[data-testid="reversed-pullup-footer"]')).toBeNull();
    expect(mocks.usePullToRefreshCalls.at(-1)?.enabled).toBe(true);
    expect(mocks.usePullUpToRefreshCalls.at(-1)?.enabled).toBe(false);

    // Bottom pull-up in normal mode MUST NOT trigger onRefresh
    setScrollMetrics(normalScroll, { scrollHeight: 1200, clientHeight: 600, scrollTop: 600 });
    act(() => {
      normalScroll.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      normalScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 320));
      normalScroll.dispatchEvent(makeTouchEvent('touchend', 180, 320));
    });
    expect(onRefreshNormal).toHaveBeenCalledTimes(0);

    // Top pull-down in normal mode transitions 下拉更新 -> 放開立即更新 -> triggers onRefresh -> 更新中…
    setScrollMetrics(normalScroll, { scrollHeight: 1200, clientHeight: 600, scrollTop: 0 });
    act(() => {
      normalScroll.dispatchEvent(makeTouchEvent('touchstart', 180, 120));
      normalScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 180)); // dy = +60 -> pulling
    });
    expect(normalView.container.textContent).toContain('下拉更新');

    act(() => {
      normalScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 280)); // dy = +160 -> ready
    });
    expect(normalView.container.textContent).toContain('放開立即更新');

    act(() => {
      normalScroll.dispatchEvent(makeTouchEvent('touchend', 180, 280));
    });
    expect(onRefreshNormal).toHaveBeenCalledTimes(1);

    normalView.rerender(<ArticleList {...normalProps} loading={true} />);
    expect(normalView.container.textContent).toContain('更新中…');
    normalView.unmount();

    // --- Part B: Reversed mode (reverseArticleList: true, hasMore: false) ---
    mocks.usePullToRefreshCalls.length = 0;
    mocks.usePullUpToRefreshCalls.length = 0;
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: true,
        over18Confirmed: true,
      },
    });

    const onRefreshReversed = vi.fn();
    const reversedProps = makeDefaultBoardProps({
      hasMore: false,
      onRefresh: onRefreshReversed,
    });
    const revView = renderWithStore(<ArticleList {...reversedProps} />);
    const revScroll = revView.container.querySelector(
      '[data-testid="article-list-scroll"]',
    ) as HTMLDivElement;
    const footer = revView.container.querySelector(
      '[data-testid="reversed-pullup-footer"]',
    ) as HTMLButtonElement;
    const pullUpWrapper = revView.container.querySelector('[data-pullup-offset]') as HTMLDivElement;

    expect(footer).toBeTruthy();
    expect(footer.getAttribute('data-pull-state')).toBe('idle');
    expect(footer.textContent).toContain('上拉或點擊更新最新文章');
    expect(mocks.usePullToRefreshCalls.at(-1)?.enabled).toBe(false);
    expect(mocks.usePullUpToRefreshCalls.at(-1)?.enabled).toBe(true);

    // 1. Top pull-down at scrollTop = 0 MUST NOT trigger onRefresh even when hasMore === false!
    setScrollMetrics(revScroll, { scrollHeight: 1600, clientHeight: 600, scrollTop: 0 });
    act(() => {
      revScroll.dispatchEvent(makeTouchEvent('touchstart', 180, 120));
      revScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 300));
      revScroll.dispatchEvent(makeTouchEvent('touchend', 180, 300));
    });
    expect(onRefreshReversed).toHaveBeenCalledTimes(0);
    expect(revView.container.textContent).not.toContain('下拉');

    // 2. Bottom pull-up gesture at bottom transitions idle -> pulling -> ready -> triggers onRefresh
    setScrollMetrics(revScroll, { scrollHeight: 1600, clientHeight: 600, scrollTop: 1000 });
    act(() => {
      revScroll.dispatchEvent(makeTouchEvent('touchstart', 180, 520));
      revScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 460)); // dy = -60 -> pulling
    });
    expect(footer.getAttribute('data-pull-state')).toBe('pulling');
    expect(footer.textContent).toContain('繼續上拉更新最新文章');
    expect(Number(pullUpWrapper.getAttribute('data-pullup-offset'))).toBeGreaterThan(0);
    expect(pullUpWrapper.style.transform).toMatch(/^translate3d\(0, -\d+px, 0\)$/);

    act(() => {
      revScroll.dispatchEvent(makeTouchEvent('touchmove', 180, 360)); // dy = -160 -> ready
    });
    expect(footer.getAttribute('data-pull-state')).toBe('ready');
    expect(footer.textContent).toContain('放開載入最新文章');

    act(() => {
      revScroll.dispatchEvent(makeTouchEvent('touchend', 180, 360));
    });
    expect(onRefreshReversed).toHaveBeenCalledTimes(1);

    // 3. Loading state renders spinner + 正在更新最新文章…
    revView.rerender(<ArticleList {...reversedProps} loading={true} />);
    expect(footer.getAttribute('data-pull-state')).toBe('refreshing');
    expect(footer.textContent).toContain('正在更新最新文章…');
    expect(footer.querySelector('.animate-spin')).toBeTruthy();

    // 4. Fresh articles arrive at bottom (scrollHeight grows 1600 -> 2100) -> stays anchored cleanly at bottom!
    setScrollMetrics(revScroll, { scrollHeight: 2100, clientHeight: 600 });
    revView.rerender(
      <ArticleList
        {...reversedProps}
        loading={false}
        articles={[
          makeArticle(5, { title: '[問卦] 全新文章 #5' }),
          makeArticle(4, { title: '[問卦] 全新文章 #4' }),
          ...reversedProps.articles,
        ]}
      />,
    );
    expect(revScroll.scrollTop).toBe(2100);

    // After settle timer, footer returns to idle copy
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(footer.getAttribute('data-pull-state')).toBe('idle');
    expect(footer.textContent).toContain('上拉或點擊更新最新文章');

    // 5. Clicking reversed-pullup-footer also triggers onRefresh and keeps bottom anchor on fresh articles
    act(() => {
      footer.click();
    });
    expect(onRefreshReversed).toHaveBeenCalledTimes(2);
    revView.rerender(<ArticleList {...reversedProps} loading={true} />);
    setScrollMetrics(revScroll, { scrollHeight: 2400, clientHeight: 600 });
    revView.rerender(
      <ArticleList
        {...reversedProps}
        loading={false}
        articles={[
          makeArticle(6, { title: '[問卦] 最新點擊刷新文章 #6' }),
          makeArticle(5, { title: '[問卦] 全新文章 #5' }),
          makeArticle(4, { title: '[問卦] 全新文章 #4' }),
          ...reversedProps.articles,
        ]}
      />,
    );
    expect(revScroll.scrollTop).toBe(2400);

    revView.unmount();
  });

  it('SettingsPanel displays updated font-size hint and toggles + persists reverseArticleList in localStorage', () => {
    vi.useFakeTimers();

    const view = renderWithStore(<SettingsPanel open={true} />);

    // Font size section clarifies it applies to 看板列表、文章列表與內文
    expect(view.container.textContent).toContain('看板列表、文章列表與內文');

    // Toggle label & subtitle match requirements
    expect(view.container.textContent).toContain('文章列表反轉（新文章在下方）');
    expect(view.container.textContent).toContain(
      '經典 PTT 方向：最新文章顯示於列表底部，置底公告排在最下方',
    );

    const toggle = view.container.querySelector(
      '[data-testid="settings-reverse-article-list"]',
    ) as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    // Turn ON
    act(() => {
      toggle.click();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    // Wait for debounced localStorage persistence (300ms)
    act(() => {
      vi.advanceTimersByTime(350);
    });

    const persistedRaw = window.localStorage.getItem('minptt_state_v1');
    expect(persistedRaw).toBeTruthy();
    const persisted = JSON.parse(persistedRaw!) as {
      settings?: { reverseArticleList?: boolean };
    };
    expect(persisted.settings?.reverseArticleList).toBe(true);

    view.unmount();

    // Re-mount fresh AppStoreProvider and verify persisted value hydrates cleanly
    const view2 = renderWithStore(<SettingsPanel open={true} />);
    const toggle2 = view2.container.querySelector(
      '[data-testid="settings-reverse-article-list"]',
    ) as HTMLButtonElement;
    expect(toggle2.getAttribute('aria-checked')).toBe('true');
    view2.unmount();
  });

  it('resets scrollTop to 0 when toggling reverseArticleList from true to false, does not clobber live scroll in normal mode, and preserves saved scrollTop when prepend completes while hidden', () => {
    seedPersistedState({
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        reverseArticleList: true,
        over18Confirmed: true,
      },
    });

    let toggleReverseFn: ((next: boolean) => void) | null = null;
    function Harness(props: React.ComponentProps<typeof ArticleList>) {
      const { updateSettings } = useAppStore();
      toggleReverseFn = (next: boolean) => updateSettings({ reverseArticleList: next });
      return <ArticleList {...props} />;
    }

    const baseProps = makeDefaultBoardProps({ articles: [], loading: true });
    const view = renderWithStore(<Harness {...baseProps} />);
    const scrollEl = view.container.querySelector(
      '[data-testid="article-list-scroll"]',
    ) as HTMLDivElement;

    // 1. Enter board in reversed mode -> auto-scrolls to bottom (1600)
    setScrollMetrics(scrollEl, { scrollHeight: 1600, scrollTop: 0 });
    const loadedProps = makeDefaultBoardProps({ loading: false });
    view.rerender(<Harness {...loadedProps} />);
    expect(scrollEl.scrollTop).toBe(1600);

    // 2. Toggle reverseArticleList true -> false: must reset scrollTop to 0 (not stay stranded at 1600)
    act(() => {
      toggleReverseFn?.(false);
    });
    expect(scrollEl.scrollTop).toBe(0);

    // 3. In normal mode, user scrolls to 220 (without updating saved via scroll event, e.g. smooth scroll)
    // and loadingMore flips: normal-mode layout effect must NOT overwrite live scrollTop back to 0
    scrollEl.scrollTop = 220;
    view.rerender(<Harness {...loadedProps} loadingMore={true} />);
    expect(scrollEl.scrollTop).toBe(220);

    // 4. Toggle back to reversed mode, scroll to 110, hide (navigate to Reader where display:none resets scrollTop to 0),
    // prepend older articles while hidden, then return -> restores 110 + delta (600) = 710
    act(() => {
      toggleReverseFn?.(true);
    });
    expect(scrollEl.scrollTop).toBe(1600);

    setScrollMetrics(scrollEl, { scrollHeight: 1600, scrollTop: 110 });
    act(() => {
      scrollEl.dispatchEvent(new Event('scroll'));
    });

    // Hide ArticleList (mobile Reader open) and simulate browser resetting hidden container scrollTop to 0
    view.rerender(<Harness {...loadedProps} isVisible={false} />);
    scrollEl.scrollTop = 0;

    // Older articles arrive while hidden (scrollHeight grows 1600 -> 2200, delta = +600)
    setScrollMetrics(scrollEl, { scrollHeight: 2200 });
    view.rerender(
      <Harness
        {...loadedProps}
        isVisible={true}
        articles={[
          ...loadedProps.articles,
          makeArticle(0, { id: 'M.1734999990.A.HID', title: '[問卦] 隱藏時載入的舊文' }),
        ]}
      />,
    );
    expect(scrollEl.scrollTop).toBe(710);

    view.unmount();
  });
});
