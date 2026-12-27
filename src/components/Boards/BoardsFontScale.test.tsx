// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardInfo } from '../../../shared/types';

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

vi.mock('../../api/pttApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/pttApi')>('../../api/pttApi');
  return {
    ...actual,
    fetchBoardPage: vi.fn(async () => {
      throw new Error('network disabled in unit test');
    }),
  };
});

import { AppStoreProvider, useAppStore, type FontSizeScale } from '../../store/useAppStore';
import {
  BOARD_FONT_SCALE_CLASSES,
  BoardsPanel,
  getBoardFontScaleClasses,
  type BoardTab,
} from './BoardsPanel';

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

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const SAMPLE_HOT_BOARDS: BoardInfo[] = [
  {
    name: 'Gossiping',
    title: '◎[八卦] 歡迎來到八卦板',
    className: '綜合',
    nuser: 12345,
    nuserRaw: '爆',
  },
  {
    name: 'MobileComm',
    title: '[手機] 買手機問問比較與開箱',
    className: '手機',
    nuser: 1420,
    nuserRaw: '1420',
  },
  {
    name: 'Stock',
    title: '◎[股板] 投資有賺有賠',
    className: '股海',
    nuser: 6200,
    nuserRaw: '6200',
  },
];

const SAMPLE_BOOKMARK = {
  id: 'M.1735000001.A.AAA',
  board: 'MobileComm',
  title: '[心得] 旗艦機續航實測報告',
  author: 'mobilefan',
  date: '12/27',
  savedAt: Date.now() - 60_000,
};

const SAMPLE_HISTORY = {
  id: 'M.1735000002.A.BBB',
  board: 'Gossiping',
  title: '[問卦] 今晚宵夜推薦吃什麼',
  author: 'foodie99',
  date: '12/27',
  visitedAt: Date.now() - 120_000,
};

const FONT_SCALES: readonly FontSizeScale[] = ['sm', 'md', 'lg', 'xl'];

const EXPECTED_SCALES: Record<
  FontSizeScale,
  { boardName: string[]; subtitle: string[]; badge: string[] }
> = {
  sm: {
    boardName: ['text-[0.875rem]', 'leading-snug'],
    subtitle: ['text-[0.75rem]', 'leading-snug'],
    badge: ['text-[0.6875rem]'],
  },
  md: {
    boardName: ['text-[0.9375rem]', 'leading-snug'],
    subtitle: ['text-[0.8125rem]', 'leading-snug'],
    badge: ['text-[0.75rem]'],
  },
  lg: {
    boardName: ['text-[1.0625rem]', 'leading-snug'],
    subtitle: ['text-[0.875rem]', 'leading-snug'],
    badge: ['text-[0.8125rem]'],
  },
  xl: {
    boardName: ['text-[1.1875rem]', 'leading-snug'],
    subtitle: ['text-[0.9375rem]', 'leading-normal'],
    badge: ['text-[0.875rem]'],
  },
};

function expectHasClasses(el: Element | null, tokens: readonly string[], label: string): void {
  expect(el, `${label} should exist`).not.toBeNull();
  const classList = (el as HTMLElement).className.split(/\s+/);
  for (const token of tokens) {
    expect(classList, `${label} should contain "${token}" (actual: "${(el as HTMLElement).className}")`).toContain(
      token,
    );
  }
}

function seedState(fontSize: FontSizeScale) {
  window.localStorage.setItem(
    'minptt_state_v1',
    JSON.stringify({
      favorites: ['Gossiping', 'MobileComm'],
      bookmarks: [SAMPLE_BOOKMARK],
      history: [SAMPLE_HISTORY],
      settings: {
        theme: 'dark',
        fontSize,
        autoLoadImages: true,
        compactList: false,
        over18Confirmed: false,
        pwaBannerDismissed: false,
        appendPostSignature: true,
        hotFeedLayout: 'by-board',
      },
    }),
  );
}

function renderPanel(options: {
  fontSize: FontSizeScale;
  activeTab?: BoardTab;
  children?: React.ReactNode;
}) {
  seedState(options.fontSize);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  act(() => {
    root.render(
      <AppStoreProvider>
        <BoardsPanel
          hotBoards={SAMPLE_HOT_BOARDS}
          loadingHot={false}
          hotError={null}
          selectedBoard="Gossiping"
          activeTab={options.activeTab}
          onSelectBoard={vi.fn()}
          onSelectBookmark={vi.fn()}
          onRefreshHot={vi.fn()}
        />
        {options.children}
      </AppStoreProvider>,
    );
  });

  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('BoardsPanel font scaling (BOARD_FONT_SCALE_CLASSES)', () => {
  beforeEach(() => {
    const memStorage = createMemoryStorage();
    Object.defineProperty(window, 'localStorage', {
      value: memStorage,
      configurable: true,
      writable: true,
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('defines strictly rem-based classes with zero text-[Npx] tokens across sm, md, lg, and xl', () => {
    for (const scale of FONT_SCALES) {
      const cfg = BOARD_FONT_SCALE_CLASSES[scale];
      expect(getBoardFontScaleClasses(scale)).toBe(cfg);

      for (const token of EXPECTED_SCALES[scale].boardName) {
        expect(cfg.boardName).toContain(token);
      }
      for (const token of EXPECTED_SCALES[scale].subtitle) {
        expect(cfg.subtitle).toContain(token);
      }
      for (const token of EXPECTED_SCALES[scale].badge) {
        expect(cfg.badge).toContain(token);
      }

      const allValues = Object.values(cfg).join(' ');
      expect(allValues).not.toMatch(/text-\[\d+px\]/);
      expect(allValues).toContain('min-h-[');
    }
  });

  describe.each(FONT_SCALES)('settings.fontSize = "%s"', (fontSize) => {
    const expected = EXPECTED_SCALES[fontSize];
    const scaleCfg = BOARD_FONT_SCALE_CLASSES[fontSize];

    it('applies exact rem scale classes to Favorites rows (board name, subtitle, class pill, online badge) and preserves touch-callout protection', () => {
      const view = renderPanel({ fontSize, activeTab: 'favorites' });

      const mobileRow = view.container.querySelector('[data-favorite-board="MobileComm"]') as HTMLElement;
      expect(mobileRow).not.toBeNull();
      expectHasClasses(mobileRow, ['no-touch-callout', 'select-none', ...scaleCfg.rowPadding.split(' ')], 'favorite row');

      const nameEl = Array.from(mobileRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === 'MobileComm',
      )!;
      const classPill = Array.from(mobileRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '手機',
      )!;
      const nuserBadge = Array.from(mobileRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '1420',
      )!;
      const subtitleEl = mobileRow.querySelector('p');

      expectHasClasses(nameEl, expected.boardName, 'favorite board name');
      expectHasClasses(subtitleEl, expected.subtitle, 'favorite board subtitle');
      expectHasClasses(classPill, [...expected.badge, 'shrink-0'], 'favorite class pill');
      expectHasClasses(nuserBadge, [...expected.badge, 'shrink-0'], 'favorite nuser badge');

      view.unmount();
    });

    it('applies exact rem scale classes to Hot Boards rows (rank, board name, class pill, subtitle, online badge)', () => {
      const view = renderPanel({ fontSize, activeTab: 'hot' });

      const stockRow = view.container.querySelector('[data-hot-board="Stock"]') as HTMLElement;
      expect(stockRow).not.toBeNull();
      expectHasClasses(stockRow, ['no-touch-callout', 'select-none', ...scaleCfg.rowPadding.split(' ')], 'hot row');

      const rankEl = Array.from(stockRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '3',
      )!;
      const nameEl = Array.from(stockRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === 'Stock',
      )!;
      const classPill = Array.from(stockRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '股海',
      )!;
      const nuserBadge = Array.from(stockRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '6200',
      )!;
      const subtitleEl = stockRow.querySelector('p');

      expectHasClasses(rankEl, [...scaleCfg.rank.split(' '), 'shrink-0'], 'hot rank');
      expectHasClasses(nameEl, expected.boardName, 'hot board name');
      expectHasClasses(subtitleEl, [...expected.subtitle, scaleCfg.hotSubtitleIndent], 'hot board subtitle');
      expectHasClasses(classPill, [...expected.badge, 'shrink-0'], 'hot class pill');
      expectHasClasses(nuserBadge, [...expected.badge, 'shrink-0'], 'hot nuser badge');

      view.unmount();
    });

    it('applies exact rem scale classes to Search Results (matched favorites, matched site boards, and quick-go row)', () => {
      const view = renderPanel({ fontSize, activeTab: 'favorites' });

      const searchInput = view.container.querySelector('input[type="text"]') as HTMLInputElement;
      expect(searchInput).not.toBeNull();

      // 1. Search matching favorite + site board
      act(() => setNativeInputValue(searchInput, 'MobileComm'));
      const matchedFavRow = view.container.querySelector('[data-search-board="MobileComm"]') as HTMLElement;
      expect(matchedFavRow).not.toBeNull();
      expectHasClasses(matchedFavRow, scaleCfg.rowPadding.split(' '), 'search favorite row');

      const favName = Array.from(matchedFavRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === 'MobileComm',
      )!;
      const favClass = Array.from(matchedFavRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '手機',
      )!;
      const favNuser = Array.from(matchedFavRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '1420',
      )!;
      const favSub = matchedFavRow.querySelector('p');

      expectHasClasses(favName, expected.boardName, 'search matched board name');
      expectHasClasses(favSub, expected.subtitle, 'search matched subtitle');
      expectHasClasses(favClass, [...expected.badge, 'shrink-0'], 'search matched class pill');
      expectHasClasses(favNuser, [...expected.badge, 'shrink-0'], 'search matched nuser badge');

      // 2. Search matching site board (non-favorite)
      act(() => setNativeInputValue(searchInput, 'Stock'));
      const matchedSiteRow = view.container.querySelector('[data-search-board="Stock"]') as HTMLElement;
      expect(matchedSiteRow).not.toBeNull();
      const siteName = Array.from(matchedSiteRow.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === 'Stock',
      )!;
      const siteSub = matchedSiteRow.querySelector('p');
      expectHasClasses(siteName, expected.boardName, 'search site board name');
      expectHasClasses(siteSub, expected.subtitle, 'search site subtitle');

      // 3. Unlisted valid board name shows quick-go row with matching rem scale
      act(() => setNativeInputValue(searchInput, 'UnlistedBoard99'));
      const quickGoBtn = view.container.querySelector('[data-search-quick-go="true"]') as HTMLElement;
      expect(quickGoBtn).not.toBeNull();
      expectHasClasses(quickGoBtn, scaleCfg.rowPadding.split(' '), 'search quick-go button');
      const quickGoLabel = Array.from(quickGoBtn.querySelectorAll('span')).find(
        (s) => s.children.length === 0 && s.textContent?.includes('直接前往看板「UnlistedBoard99」'),
      )!;
      expectHasClasses(quickGoLabel, expected.boardName, 'search quick-go label');
      const quickGoStatus = Array.from(quickGoBtn.querySelectorAll('span')).find((s) =>
        s.textContent?.includes('查詢全站') || s.textContent?.includes('Enter'),
      )!;
      expectHasClasses(quickGoStatus, [...expected.badge, 'shrink-0'], 'search quick-go status badge');

      view.unmount();
    });

    it('applies exact rem scale classes to Bookmarks rows (title & metadata)', () => {
      const view = renderPanel({ fontSize, activeTab: 'bookmarks' });

      const bmRow = view.container.querySelector(
        `[data-bookmark-item="${SAMPLE_BOOKMARK.board}:${SAMPLE_BOOKMARK.id}"]`,
      ) as HTMLElement;
      expect(bmRow).not.toBeNull();
      expectHasClasses(bmRow, scaleCfg.itemPadding.split(' '), 'bookmark row');

      const metaRow = bmRow.querySelector('button > div');
      const titleEl = bmRow.querySelector('button > p');

      expectHasClasses(metaRow, expected.subtitle, 'bookmark metadata');
      expectHasClasses(titleEl, expected.boardName, 'bookmark title');
      expect(titleEl?.textContent).toContain(SAMPLE_BOOKMARK.title);

      view.unmount();
    });

    it('applies exact rem scale classes to History rows (title & metadata)', () => {
      const view = renderPanel({ fontSize, activeTab: 'history' });

      const historyRow = view.container.querySelector(
        `[data-history-item="${SAMPLE_HISTORY.board}:${SAMPLE_HISTORY.id}"]`,
      ) as HTMLElement;
      expect(historyRow).not.toBeNull();
      expectHasClasses(historyRow, scaleCfg.itemPadding.split(' '), 'history row');

      const metaRow = historyRow.querySelector('button > div');
      const titleEl = historyRow.querySelector('button > p');

      expectHasClasses(metaRow, expected.subtitle, 'history metadata');
      expectHasClasses(titleEl, expected.boardName, 'history title');
      expect(titleEl?.textContent).toContain(SAMPLE_HISTORY.title);

      view.unmount();
    });
  });

  it('reactively updates row classes when settings.fontSize changes and preserves batch-reorder & action sheet scaling', () => {
    let setFont: ((size: FontSizeScale) => void) | null = null;
    function FontController() {
      const { updateSettings } = useAppStore();
      setFont = (size) => updateSettings({ fontSize: size });
      return null;
    }

    const view = renderPanel({ fontSize: 'sm', activeTab: 'favorites', children: <FontController /> });

    const getGossipName = () => {
      const row = view.container.querySelector('[data-favorite-board="Gossiping"]')!;
      return Array.from(row.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === 'Gossiping',
      )!;
    };

    expectHasClasses(getGossipName(), EXPECTED_SCALES.sm.boardName, 'initial sm');

    act(() => {
      setFont?.('xl');
    });

    expectHasClasses(getGossipName(), EXPECTED_SCALES.xl.boardName, 'updated xl');

    // Open long-press / context-menu action sheet and verify xl scale in header + batch reorder mode
    const favRow = view.container.querySelector('[data-favorite-board="Gossiping"]') as HTMLElement;
    act(() => {
      favRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const dialog = view.container.querySelector('[role="dialog"][aria-label="看板快捷選單"]')!;
    expect(dialog).not.toBeNull();
    expectHasClasses(dialog.querySelector('h2'), EXPECTED_SCALES.xl.boardName, 'action sheet title');
    expectHasClasses(dialog.querySelector('p'), EXPECTED_SCALES.xl.subtitle, 'action sheet subtitle');

    const batchBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('批次拖曳排序'),
    )!;
    act(() => {
      batchBtn.click();
    });

    // In batch reorder mode, board name & subtitle still keep xl rem scale classes
    expectHasClasses(getGossipName(), EXPECTED_SCALES.xl.boardName, 'batch reorder board name');
    const batchSub = view.container.querySelector('[data-favorite-board="Gossiping"] p');
    expectHasClasses(batchSub, EXPECTED_SCALES.xl.subtitle, 'batch reorder subtitle');

    view.unmount();
  });
});
