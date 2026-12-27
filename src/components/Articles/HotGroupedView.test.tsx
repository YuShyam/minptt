// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOT_ARTICLES_BOARD,
  type BoardInfo,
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
  hydrateHotThumbnails: vi.fn<
    (opts: {
      articles: Array<{ board: string; id: string }>;
      over18: boolean;
      maxArticles?: number;
      concurrency?: number;
      onBatch: (updates: Record<string, string>) => void;
    }) => () => void
  >(() => () => {}),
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
  hydrateHotThumbnails: (opts: {
    articles: Array<{ board: string; id: string }>;
    over18: boolean;
    maxArticles?: number;
    concurrency?: number;
    onBatch: (updates: Record<string, string>) => void;
  }) => mocks.hydrateHotThumbnails(opts),
}));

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

function makeHotArticle(
  board: string,
  index: number,
  overrides: Partial<HotArticleItem> = {},
): HotArticleItem {
  const id = `M.1735000${String(index).padStart(3, '0')}.A.${board.slice(0, 3).toUpperCase()}`;
  return {
    id,
    board,
    title: `[討論] ${board} 熱門文章 #${index}`,
    category: '討論',
    cleanTitle: `[討論] ${board} 熱門文章 #${index}`,
    isReply: false,
    author: `author${index}`,
    date: '12/27',
    pushRaw: '50',
    pushScore: 50,
    url: `https://www.ptt.cc/bbs/${board}/${id}.html`,
    aid: `#1Test${String(index).padStart(3, '0')}`,
    isPinned: false,
    isDeleted: false,
    hotScore: 100 - index,
    ageHours: 2,
    createdAt: Math.floor(Date.now() / 1000) - 7200,
    ...overrides,
  };
}

const SAMPLE_HOT_BOARDS: BoardInfo[] = [
  { name: 'Tech_Job', title: '科技業工作板', className: '工作', nuser: 1200, nuserRaw: '1200' },
  { name: 'Soft_Job', title: '軟體工程師板', className: '工作', nuser: 900, nuserRaw: '900' },
  { name: 'Stock', title: '股票投資板', className: '理財', nuser: 4500, nuserRaw: '4500' },
];

function seedPersistedState(partial: Record<string, unknown>) {
  window.localStorage.setItem('minptt_state_v1', JSON.stringify(partial));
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

function makeDefaultListProps(overrides: Partial<React.ComponentProps<typeof ArticleList>> = {}) {
  return {
    board: HOT_ARTICLES_BOARD,
    articles: [
      makeHotArticle('Tech_Job', 1, { hotScore: 220 }),
      makeHotArticle('Soft_Job', 2, { hotScore: 150 }),
      makeHotArticle('Tech_Job', 3, { hotScore: 130 }),
    ],
    pinnedArticles: [],
    selectedArticleKey: null,
    loading: false,
    loadingMore: false,
    error: null,
    requiresOver18: false,
    activeQuery: '',
    hasMore: false,
    isHotFeed: true,
    hotMode: 'favorites' as HotArticlesMode,
    hotBoards: SAMPLE_HOT_BOARDS,
    onHotModeChange: vi.fn(),
    onOpenBoard: vi.fn(),
    onSelectArticle: vi.fn(),
    onRefresh: vi.fn(),
    onLoadMore: vi.fn(),
    onSearch: vi.fn(),
    onConfirmOver18: vi.fn(),
    ...overrides,
  };
}

describe('Hot Articles Grouped-by-Board View (Issue #3)', () => {
  beforeEach(() => {
    const memStorage = createMemoryStorage();
    Object.defineProperty(window, 'localStorage', {
      value: memStorage,
      configurable: true,
      writable: true,
    });
    vi.clearAllMocks();
    mocks.hydrateHotThumbnails.mockImplementation(() => () => {});
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('defaults hotFeedLayout to "mixed" even with legacy persisted settings and renders flat list with no section cards', () => {
    // Legacy persisted state without `hotFeedLayout`
    seedPersistedState({
      favorites: ['Tech_Job', 'Soft_Job'],
      settings: {
        theme: 'dark',
        fontSize: 'md',
        autoLoadImages: true,
        compactList: false,
        over18Confirmed: false,
        pwaBannerDismissed: false,
        appendPostSignature: true,
      },
    });

    let observedLayout: string | undefined;
    function Inspector() {
      const { settings } = useAppStore();
      observedLayout = settings.hotFeedLayout;
      return null;
    }

    const view = renderWithStore(
      <>
        <Inspector />
        <ArticleList {...makeDefaultListProps()} />
      </>,
    );

    expect(observedLayout).toBe('mixed');
    const toggle = view.container.querySelector('[data-testid="hot-layout-toggle"]');
    expect(toggle).not.toBeNull();
    const mixedBtn = Array.from(toggle!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('混搭'),
    );
    const byBoardBtn = Array.from(toggle!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('分區'),
    );
    expect(mixedBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(byBoardBtn?.getAttribute('aria-pressed')).toBe('false');

    // No board section cards in mixed mode
    expect(view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="hot-board-section-Soft_Job"]')).toBeNull();
    expect(view.container.textContent).toContain('Tech_Job 熱門文章 #1');
    expect(view.container.textContent).toContain('Soft_Job 熱門文章 #2');

    view.unmount();
  });

  it('clicking 分區 toggle switches to grouped sections and persists hotFeedLayout: "by-board"', () => {
    vi.useFakeTimers();
    seedPersistedState({
      favorites: ['Tech_Job', 'Soft_Job'],
    });

    const view = renderWithStore(<ArticleList {...makeDefaultListProps()} />);

    const toggle = view.container.querySelector('[data-testid="hot-layout-toggle"]')!;
    const byBoardBtn = Array.from(toggle.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('分區'),
    )!;

    act(() => {
      byBoardBtn.click();
    });

    const techSection = view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]');
    const softSection = view.container.querySelector('[data-testid="hot-board-section-Soft_Job"]');
    expect(techSection).not.toBeNull();
    expect(softSection).not.toBeNull();
    expect(techSection!.textContent).toContain('科技業工作板');
    expect(techSection!.textContent).toContain('2 篇');
    expect(softSection!.textContent).toContain('軟體工程師板');
    expect(softSection!.textContent).toContain('1 篇');

    // Flush debounced localStorage persistence
    act(() => {
      vi.advanceTimersByTime(350);
    });
    const saved = JSON.parse(window.localStorage.getItem('minptt_state_v1') || '{}');
    expect(saved.settings?.hotFeedLayout).toBe('by-board');

    view.unmount();
  });

  it('orders sections by user favorites order in favorites mode and by highest hotScore in all mode', () => {
    seedPersistedState({
      favorites: ['Soft_Job', 'Tech_Job'],
      settings: { hotFeedLayout: 'by-board' },
    });

    const articles: HotArticleItem[] = [
      makeHotArticle('Tech_Job', 1, { hotScore: 300 }),
      makeHotArticle('Stock', 2, { hotScore: 500 }),
      makeHotArticle('Soft_Job', 3, { hotScore: 120 }),
      makeHotArticle('Tech_Job', 4, { hotScore: 200 }),
    ];

    const favView = renderWithStore(
      <ArticleList
        {...makeDefaultListProps({
          articles,
          hotMode: 'favorites',
        })}
      />,
    );

    const favSections = Array.from(
      favView.container.querySelectorAll('[data-testid^="hot-board-section-"]'),
    ).map((el) => el.getAttribute('data-testid'));
    // Soft_Job comes before Tech_Job because favorites is ['Soft_Job', 'Tech_Job']
    expect(favSections).toEqual([
      'hot-board-section-Soft_Job',
      'hot-board-section-Tech_Job',
    ]);
    // Also verify thumbnail hydrator received grouped-order articles (Soft_Job first)
    const lastHydrateCall =
      mocks.hydrateHotThumbnails.mock.calls[mocks.hydrateHotThumbnails.mock.calls.length - 1]?.[0];
    expect(lastHydrateCall?.articles.map((a) => a.board)).toEqual([
      'Soft_Job',
      'Tech_Job',
      'Tech_Job',
    ]);

    favView.unmount();

    const allView = renderWithStore(
      <ArticleList
        {...makeDefaultListProps({
          articles,
          hotMode: 'all',
        })}
      />,
    );

    const allSections = Array.from(
      allView.container.querySelectorAll('[data-testid^="hot-board-section-"]'),
    ).map((el) => el.getAttribute('data-testid'));
    // In 'all' mode: Stock (500) -> Tech_Job (300) -> Soft_Job (120)
    expect(allSections).toEqual([
      'hot-board-section-Stock',
      'hot-board-section-Tech_Job',
      'hot-board-section-Soft_Job',
    ]);

    allView.unmount();
  });

  it('caps sections at 4 articles initially, expands/collapses inline, and invokes onOpenBoard (or onSearch fallback)', () => {
    seedPersistedState({
      favorites: ['Tech_Job', 'Soft_Job'],
      settings: { hotFeedLayout: 'by-board' },
    });

    const sixTechArticles = Array.from({ length: 6 }, (_, i) =>
      makeHotArticle('Tech_Job', i + 1, { hotScore: 200 - i * 10 }),
    );
    const onOpenBoard = vi.fn();

    const view = renderWithStore(
      <ArticleList
        {...makeDefaultListProps({
          articles: [...sixTechArticles, makeHotArticle('Soft_Job', 10, { hotScore: 90 })],
          onOpenBoard,
        })}
      />,
    );

    const techSection = view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')!;
    expect(techSection.textContent).toContain('Tech_Job 熱門文章 #1');
    expect(techSection.textContent).toContain('Tech_Job 熱門文章 #4');
    expect(techSection.textContent).not.toContain('Tech_Job 熱門文章 #5');
    expect(techSection.textContent).not.toContain('Tech_Job 熱門文章 #6');

    // Expand button shows remaining count (2)
    const expandBtn = Array.from(techSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('展開更多（還有 2 篇）'),
    );
    expect(expandBtn).toBeDefined();

    act(() => {
      expandBtn!.click();
    });

    expect(techSection.textContent).toContain('Tech_Job 熱門文章 #5');
    expect(techSection.textContent).toContain('Tech_Job 熱門文章 #6');

    // Button toggles to 收合
    const collapseBtn = Array.from(techSection.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '收合',
    );
    expect(collapseBtn).toBeDefined();

    act(() => {
      collapseBtn!.click();
    });
    expect(techSection.textContent).not.toContain('Tech_Job 熱門文章 #5');

    // Clicking 進入看板 → invokes onOpenBoard('Tech_Job')
    const enterBoardBtn = Array.from(techSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('進入看板'),
    );
    expect(enterBoardBtn).toBeDefined();
    act(() => {
      enterBoardBtn!.click();
    });
    expect(onOpenBoard).toHaveBeenCalledTimes(1);
    expect(onOpenBoard).toHaveBeenCalledWith('Tech_Job');

    view.unmount();

    // Fallback to onSearch('', board) when onOpenBoard is omitted
    const onSearch = vi.fn();
    const fallbackView = renderWithStore(
      <ArticleList
        {...makeDefaultListProps({
          articles: sixTechArticles.slice(0, 2),
          onOpenBoard: undefined,
          onSearch,
        })}
      />,
    );
    const fbSection = fallbackView.container.querySelector(
      '[data-testid="hot-board-section-Tech_Job"]',
    )!;
    const fbEnterBtn = Array.from(fbSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('進入看板'),
    )!;
    act(() => {
      fbEnterBtn.click();
    });
    expect(onSearch).toHaveBeenCalledWith('', 'Tech_Job');
    fallbackView.unmount();
  });

  it('bypasses grouped wrapper cleanly when filtering to a single board', () => {
    seedPersistedState({
      favorites: ['Tech_Job', 'Soft_Job'],
      settings: { hotFeedLayout: 'by-board' },
    });

    const view = renderWithStore(<ArticleList {...makeDefaultListProps()} />);

    // Initially grouped
    expect(view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="hot-layout-toggle"]')).not.toBeNull();

    // Click quick board chip for Tech_Job
    const techChip = view.container.querySelector('[data-quick-hot-board="Tech_Job"]') as HTMLButtonElement;
    expect(techChip).not.toBeNull();
    act(() => {
      techChip.click();
    });

    // No redundant single-board section wrapper and layout toggle hidden
    expect(view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="hot-layout-toggle"]')).toBeNull();
    expect(view.container.textContent).toContain('Tech_Job 熱門文章 #1');
    expect(view.container.textContent).not.toContain('Soft_Job 熱門文章 #2');

    view.unmount();
  });

  it('SettingsPanel toggle updates settings.hotFeedLayout and stays synced with ArticleList', () => {
    seedPersistedState({
      favorites: ['Tech_Job', 'Soft_Job'],
    });

    const view = renderWithStore(
      <>
        <ArticleList {...makeDefaultListProps()} />
        <SettingsPanel open={true} asModal={false} />
      </>,
    );

    const settingsMixed = view.container.querySelector(
      '[data-testid="settings-hot-layout-mixed"]',
    ) as HTMLButtonElement;
    const settingsByBoard = view.container.querySelector(
      '[data-testid="settings-hot-layout-by-board"]',
    ) as HTMLButtonElement;
    expect(settingsMixed).not.toBeNull();
    expect(settingsByBoard).not.toBeNull();
    expect(settingsMixed.getAttribute('aria-pressed')).toBe('true');
    expect(settingsByBoard.getAttribute('aria-pressed')).toBe('false');

    // Switch via SettingsPanel -> ArticleList immediately switches to grouped sections
    act(() => {
      settingsByBoard.click();
    });
    expect(settingsByBoard.getAttribute('aria-pressed')).toBe('true');
    expect(view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="hot-board-section-Soft_Job"]')).not.toBeNull();

    // Switch back via ArticleList toolbar toggle -> SettingsPanel immediately reflects 'mixed'
    const toolbarToggle = view.container.querySelector('[data-testid="hot-layout-toggle"]')!;
    const toolbarMixedBtn = Array.from(toolbarToggle.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('混搭'),
    )!;
    act(() => {
      toolbarMixedBtn.click();
    });
    expect(settingsMixed.getAttribute('aria-pressed')).toBe('true');
    expect(settingsByBoard.getAttribute('aria-pressed')).toBe('false');
    expect(view.container.querySelector('[data-testid="hot-board-section-Tech_Job"]')).toBeNull();

    view.unmount();
  });
});
