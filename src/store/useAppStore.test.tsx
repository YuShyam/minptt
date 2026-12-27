// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  isNative: false,
  platform: 'web',
  setStyle: vi.fn<(opts: { style: string }) => Promise<void>>(async () => {}),
  bbsSnapshot: {
    status: 'disconnected' as const,
    isAuthenticated: false,
    isBusy: false,
    username: null as string | null,
    statusMessage: '尚未連線至 PTT',
    lastError: null as string | null,
    hasSavedCredentials: false,
    version: 0,
  },
}));

vi.mock('../hooks/useBbsSession', () => ({
  useBbsSession: () => mockState.bbsSnapshot,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockState.isNative,
    getPlatform: () => mockState.platform,
  },
  registerPlugin: vi.fn(() => ({})),
  SystemBarsStyle: {
    Dark: 'DARK',
    Light: 'LIGHT',
    Default: 'DEFAULT',
  },
  SystemBars: {
    setStyle: (opts: { style: string }) => mockState.setStyle(opts),
  },
}));

import {
  AppStoreProvider,
  DEFAULT_FAVORITES,
  useAppStore,
  type FavoriteSyncDelegate,
} from './useAppStore';
import { BoardsPanel, type BoardTab } from '../components/Boards/BoardsPanel';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const STORAGE_KEY = 'minptt_state_v1';

type StoreApi = ReturnType<typeof useAppStore>;

function mountStore(favoriteSync?: FavoriteSyncDelegate | null) {
  let latest!: StoreApi;
  let renderCount = 0;

  function Probe() {
    latest = useAppStore();
    renderCount++;
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  act(() => {
    root.render(
      <AppStoreProvider favoriteSync={favoriteSync}>
        <Probe />
      </AppStoreProvider>,
    );
  });

  return {
    get store() {
      return latest;
    },
    get renders() {
      return renderCount;
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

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

describe('useAppStore', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    mockState.isNative = false;
    mockState.platform = 'web';
    mockState.setStyle.mockClear();
    mockState.bbsSnapshot = {
      status: 'disconnected',
      isAuthenticated: false,
      isBusy: false,
      username: null,
      statusMessage: '尚未連線至 PTT',
      lastError: null,
      hasSavedCredentials: false,
      version: 0,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes legacy mixed-case readIds and lastReadFloors keys on load', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        readIds: {
          'Gossiping:M.100.A.1': 1000,
          'gossiping:M.100.A.1': 2500,
          'Stock:M.200.A.2': 1500,
        },
        lastReadFloors: {
          'C_Chat:M.300.A.3': 42,
        },
      }),
    );

    const mounted = mountStore();
    try {
      expect(mounted.store.readIds['gossiping:M.100.A.1']).toBe(2500);
      expect(mounted.store.readIds['Gossiping:M.100.A.1']).toBeUndefined();
      expect(mounted.store.isRead('GOSSIPING', 'M.100.A.1')).toBe(true);
      expect(mounted.store.isRead('stock', 'M.200.A.2')).toBe(true);
      expect(mounted.store.getLastReadFloor('c_chat', 'M.300.A.3')).toBe(42);
    } finally {
      mounted.unmount();
    }
  });

  it('recovers cleanly from corrupted or malformed localStorage data', () => {
    window.localStorage.setItem(STORAGE_KEY, '{corrupted json!!!');
    const mounted1 = mountStore();
    try {
      expect(mounted1.store.favorites.length).toBeGreaterThan(0);
      expect(mounted1.store.settings.theme).toBe('dark');
      expect(mounted1.store.blockedAuthors).toEqual([]);
    } finally {
      mounted1.unmount();
    }

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        favorites: 'not-an-array',
        readIds: null,
        blockedAuthors: ['Alice', 'alice', 42, '   '],
        blockedKeywords: ['Spam', 'SPAM'],
      }),
    );
    const mounted2 = mountStore();
    try {
      expect(Array.isArray(mounted2.store.favorites)).toBe(true);
      expect(mounted2.store.blockedAuthors).toEqual(['Alice']);
      expect(mounted2.store.blockedKeywords).toEqual(['Spam']);
    } finally {
      mounted2.unmount();
    }
  });

  it('deduplicates blocked authors and keywords case-insensitively', () => {
    const mounted = mountStore();
    try {
      act(() => {
        mounted.store.addBlockedAuthor('Alice');
        mounted.store.addBlockedAuthor('alice');
        mounted.store.addBlockedAuthor('  ALICE  ');
        mounted.store.addBlockedKeyword('ClickBait');
        mounted.store.addBlockedKeyword('clickbait');
        mounted.store.addBlockedKeyword('CLICKBAIT');
      });

      expect(mounted.store.blockedAuthors).toEqual(['Alice']);
      expect(mounted.store.blockedKeywords).toEqual(['ClickBait']);
      expect(mounted.store.isBlockedAuthor('ALICE')).toBe(true);

      act(() => {
        mounted.store.removeBlockedKeyword('CLICKBAIT');
      });
      expect(mounted.store.blockedKeywords).toEqual([]);
    } finally {
      mounted.unmount();
    }
  });

  it('trims bookmarks, history, readIds, and lastReadFloors to configured caps', () => {
    const seedReadIds: Record<string, number> = {};
    for (let i = 0; i < 601; i++) {
      seedReadIds[`stock:M.${i}.A.1`] = i + 1;
    }
    const seedFloors: Record<string, number> = {};
    for (let i = 0; i < 351; i++) {
      seedFloors[`stock:M.${i}.A.1`] = i + 1;
    }
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        readIds: seedReadIds,
        lastReadFloors: seedFloors,
      }),
    );

    const mounted = mountStore();
    try {
      act(() => {
        for (let i = 0; i < 205; i++) {
          mounted.store.toggleBookmark({
            id: `M.${i}.A.1`,
            board: 'Stock',
            title: `Bookmark ${i}`,
            author: 'user',
            date: '12/26',
          });
        }
        for (let i = 0; i < 105; i++) {
          mounted.store.recordHistory({
            id: `M.${i}.A.2`,
            board: 'Stock',
            title: `History ${i}`,
            author: 'user',
            date: '12/26',
          });
        }
        mounted.store.markRead('Stock', 'M.9999.A.1');
        mounted.store.setLastReadFloor('Stock', 'M.9999.A.1', 88);
      });

      expect(mounted.store.bookmarks).toHaveLength(200);
      expect(mounted.store.history).toHaveLength(100);
      expect(Object.keys(mounted.store.readIds)).toHaveLength(401);
      expect(mounted.store.isRead('Stock', 'M.9999.A.1')).toBe(true);
      expect(Object.keys(mounted.store.lastReadFloors)).toHaveLength(241);
      expect(mounted.store.getLastReadFloor('Stock', 'M.9999.A.1')).toBe(88);
    } finally {
      mounted.unmount();
    }
  });

  it('batches markRead + recordHistory in recordArticleVisit and keeps getLastReadFloor identity stable', () => {
    const mounted = mountStore();
    try {
      const initialGetFloor = mounted.store.getLastReadFloor;
      const rendersBeforeVisit = mounted.renders;

      act(() => {
        mounted.store.recordArticleVisit({
          id: 'M.500.A.1',
          board: 'Gossiping',
          title: '[問卦] 測試文章',
          author: 'tester',
          date: '12/26',
        });
      });

      expect(mounted.renders).toBe(rendersBeforeVisit + 1);
      expect(mounted.store.isRead('Gossiping', 'M.500.A.1')).toBe(true);
      expect(mounted.store.history[0]?.id).toBe('M.500.A.1');

      act(() => {
        mounted.store.setLastReadFloor('Gossiping', 'M.500.A.1', 35);
      });

      expect(mounted.store.getLastReadFloor).toBe(initialGetFloor);
      expect(mounted.store.getLastReadFloor('Gossiping', 'M.500.A.1')).toBe(35);
    } finally {
      mounted.unmount();
    }
  });

  it('syncs Capacitor SystemBars style on native theme changes and flushes on visibilitychange hidden', () => {
    mockState.isNative = true;
    mockState.platform = 'ios';

    const mounted = mountStore();
    try {
      expect(mockState.setStyle).toHaveBeenCalledWith({ style: 'DARK' });

      act(() => {
        mounted.store.updateSettings({ theme: 'light' });
      });
      expect(mockState.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });

      act(() => {
        mounted.store.updateSettings({ theme: 'oled' });
      });
      expect(mockState.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });

      // Immediately flush before debounce when document becomes hidden
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));

      const persisted = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
      expect(persisted.settings?.theme).toBe('oled');
    } finally {
      mounted.unmount();
    }
  });

  describe('PTT favorites source-of-truth & two-way sync', () => {
    function flushStorage() {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }

    it('uses guest DEFAULT_FAVORITES while logged out and keeps toggles local-only', () => {
      const addFavoriteBoard = vi.fn(async () => {});
      const removeFavoriteBoard = vi.fn(async () => {});
      const mounted = mountStore({
        getAuthenticatedUser: () => null,
        addFavoriteBoard,
        removeFavoriteBoard,
      });

      try {
        expect(mounted.store.favorites).toEqual(DEFAULT_FAVORITES);
        expect(mounted.store.isPttFavorites).toBe(false);
        expect(mounted.store.pttFavoritesOwner).toBeNull();

        act(() => {
          mounted.store.toggleFavorite('TaiwanDrama');
        });
        expect(mounted.store.favorites[0]).toBe('TaiwanDrama');
        expect(mounted.store.isFavorite('taiwandrama')).toBe(true);
        expect(addFavoriteBoard).not.toHaveBeenCalled();

        act(() => {
          mounted.store.toggleFavorite('Gossiping');
        });
        expect(mounted.store.isFavorite('Gossiping')).toBe(false);
        expect(removeFavoriteBoard).not.toHaveBeenCalled();
      } finally {
        mounted.unmount();
      }
    });

    it('faithfully replaces defaults with synced PTT favorites in exact order and persists for zero-flash cold launch', () => {
      const mounted1 = mountStore();
      try {
        // Customize guest favorites first to verify they are never corrupted by PTT sync
        act(() => {
          mounted1.store.toggleFavorite('CustomGuestBoard');
        });
        const savedGuest = [...mounted1.store.guestFavorites];
        expect(savedGuest[0]).toBe('CustomGuestBoard');

        // Sync real PTT favorites (including duplicate casing to verify case-insensitive dedupe)
        act(() => {
          mounted1.store.syncPttFavorites('alice', [
            'Stock',
            'C_Chat',
            'stock',
            'MacShop',
            '  ',
          ]);
        });

        expect(mounted1.store.isPttFavorites).toBe(true);
        expect(mounted1.store.pttFavoritesOwner).toBe('alice');
        expect(mounted1.store.favorites).toEqual(['Stock', 'C_Chat', 'MacShop']);
        // Hardcoded defaults NOT present unless actually in PTT list
        expect(mounted1.store.isFavorite('Gossiping')).toBe(false);
        expect(mounted1.store.guestFavorites).toEqual(savedGuest);

        flushStorage();
      } finally {
        mounted1.unmount();
      }

      // Cold launch: remounting immediately renders cached PTT favorites with zero flash of defaults
      const mounted2 = mountStore();
      try {
        expect(mounted2.store.isPttFavorites).toBe(true);
        expect(mounted2.store.pttFavoritesOwner).toBe('alice');
        expect(mounted2.store.favorites).toEqual(['Stock', 'C_Chat', 'MacShop']);
        expect(mounted2.store.isFavorite('Gossiping')).toBe(false);
      } finally {
        mounted2.unmount();
      }
    });

    it('supports genuine empty PTT favorites without falling back to fake defaults', () => {
      const mounted1 = mountStore();
      try {
        act(() => {
          mounted1.store.syncPttFavorites('minimalist', []);
        });
        expect(mounted1.store.isPttFavorites).toBe(true);
        expect(mounted1.store.pttFavoritesOwner).toBe('minimalist');
        expect(mounted1.store.favorites).toEqual([]);

        flushStorage();
      } finally {
        mounted1.unmount();
      }

      const mounted2 = mountStore();
      try {
        expect(mounted2.store.isPttFavorites).toBe(true);
        expect(mounted2.store.pttFavoritesOwner).toBe('minimalist');
        expect(mounted2.store.favorites).toEqual([]);
      } finally {
        mounted2.unmount();
      }
    });

    it('falls back cleanly to untouched guest favorites on logout (clearPttFavorites)', () => {
      const mounted = mountStore();
      try {
        act(() => {
          mounted.store.toggleFavorite('MyGuestOnlyBoard');
        });
        const expectedGuest = [...mounted.store.favorites];

        act(() => {
          mounted.store.syncPttFavorites('alice', ['NBA', 'Baseball']);
        });
        expect(mounted.store.favorites).toEqual(['NBA', 'Baseball']);

        act(() => {
          mounted.store.clearPttFavorites();
        });
        expect(mounted.store.isPttFavorites).toBe(false);
        expect(mounted.store.pttFavoritesOwner).toBeNull();
        expect(mounted.store.favorites).toEqual(expectedGuest);
        expect(mounted.store.isFavorite('MyGuestOnlyBoard')).toBe(true);
      } finally {
        mounted.unmount();
      }
    });

    it('optimistically adds & removes PTT favorites and rolls back cleanly with toast callback on rejection', async () => {
      let rejectAdd!: (err: Error) => void;
      let rejectRemove!: (err: Error) => void;
      const onError = vi.fn();

      const addFavoriteBoard = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectAdd = reject;
          }),
      );
      const removeFavoriteBoard = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectRemove = reject;
          }),
      );

      const mounted = mountStore({
        getAuthenticatedUser: () => 'alice',
        addFavoriteBoard,
        removeFavoriteBoard,
        onError,
      });

      try {
        const originalGuest = [...mounted.store.guestFavorites];
        act(() => {
          mounted.store.syncPttFavorites('alice', ['Gossiping', 'Stock', 'NBA']);
        });

        // 1) Optimistic add -> failure rolls back cleanly
        act(() => {
          mounted.store.toggleFavorite('Test');
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'Stock', 'NBA', 'Test']);
        expect(mounted.store.guestFavorites).toEqual(originalGuest);
        expect(addFavoriteBoard).toHaveBeenCalledWith('Test');

        await act(async () => {
          rejectAdd(new Error('PTT 拒絕加入'));
          await Promise.resolve();
        });

        expect(mounted.store.favorites).toEqual(['Gossiping', 'Stock', 'NBA']);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0]?.[0]).toContain('Test');
        expect(onError.mock.calls[0]?.[2]).toBe('add');

        // 2) Optimistic remove -> failure restores board at original index (index 1)
        act(() => {
          mounted.store.toggleFavorite('stock');
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'NBA']);
        expect(removeFavoriteBoard).toHaveBeenCalledWith('Stock');

        await act(async () => {
          rejectRemove(new Error('網路逾時'));
          await Promise.resolve();
        });

        expect(mounted.store.favorites).toEqual(['Gossiping', 'Stock', 'NBA']);
        expect(onError).toHaveBeenCalledTimes(2);
        expect(onError.mock.calls[1]?.[0]).toContain('Stock');
        expect(onError.mock.calls[1]?.[2]).toBe('remove');
      } finally {
        mounted.unmount();
      }
    });

    it('preserves in-flight optimistic star toggles when background syncPttFavorites resolves mid-flight', async () => {
      let resolveAdd!: () => void;
      const addFavoriteBoard = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveAdd = resolve;
          }),
      );

      const mounted = mountStore({
        getAuthenticatedUser: () => 'alice',
        addFavoriteBoard,
      });

      try {
        act(() => {
          mounted.store.syncPttFavorites('alice', ['Gossiping', 'C_Chat']);
        });

        // User stars 'Stock' while an earlier fetchFavorites is still returning stale data
        act(() => {
          mounted.store.toggleFavorite('Stock');
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'C_Chat', 'Stock']);

        // Earlier fetchFavorites returns without 'Stock'
        act(() => {
          mounted.store.syncPttFavorites('alice', ['Gossiping', 'C_Chat']);
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'C_Chat', 'Stock']);

        await act(async () => {
          resolveAdd();
          await Promise.resolve();
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'C_Chat', 'Stock']);
      } finally {
        mounted.unmount();
      }
    });

    it('ignores stale rollback if user toggles the same board again before earlier failure settles', async () => {
      let rejectFirstAdd!: (err: Error) => void;
      const addFavoriteBoard = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstAdd = reject;
          }),
      );
      const removeFavoriteBoard = vi.fn(async () => {});
      const onError = vi.fn();

      const mounted = mountStore({
        getAuthenticatedUser: () => 'alice',
        addFavoriteBoard,
        removeFavoriteBoard,
        onError,
      });

      try {
        act(() => {
          mounted.store.syncPttFavorites('alice', ['Gossiping']);
        });

        // Rapid toggle on then off before first add rejects
        act(() => {
          mounted.store.toggleFavorite('Stock');
        });
        expect(mounted.store.favorites).toEqual(['Gossiping', 'Stock']);

        act(() => {
          mounted.store.toggleFavorite('Stock');
        });
        expect(mounted.store.favorites).toEqual(['Gossiping']);

        await act(async () => {
          rejectFirstAdd(new Error('stale error'));
          await Promise.resolve();
        });

        // Stale rejection should not corrupt state or spam toast
        expect(mounted.store.favorites).toEqual(['Gossiping']);
        expect(onError).not.toHaveBeenCalled();
      } finally {
        mounted.unmount();
      }
    });

    it('recovers cleanly if persisted pttFavorites metadata is malformed', () => {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          pttFavoritesOwner: 'alice',
          pttFavorites: 'corrupted',
        }),
      );
      const mounted = mountStore();
      try {
        expect(mounted.store.isPttFavorites).toBe(false);
        expect(mounted.store.pttFavoritesOwner).toBeNull();
        expect(mounted.store.favorites).toEqual(DEFAULT_FAVORITES);
      } finally {
        mounted.unmount();
      }
    });
  });

  describe('BoardsPanel favorites UX, pull-to-refresh & horizontal swipe', () => {
    function dispatchTouch(el: Element, type: string, clientX: number, clientY: number) {
      const touch = { clientX, clientY } as Touch;
      const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
      Object.defineProperty(ev, 'touches', {
        value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
      });
      el.dispatchEvent(ev);
      return ev;
    }

    function mountBoardsPanel(props: {
      activeTab?: BoardTab;
      syncingFavorites?: boolean;
      onRefreshHot?: () => void | Promise<void>;
      onRefreshFavorites?: (opts?: { force?: boolean }) => void | Promise<void>;
      onTabChange?: (tab: BoardTab) => void;
    } = {}) {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root: Root = createRoot(container);

      const render = (overrideProps = props) => {
        act(() => {
          root.render(
            <AppStoreProvider>
              <BoardsPanel
                hotBoards={[
                  { name: 'Gossiping', className: '綜合', title: '八卦板', nuser: 8000, nuserRaw: '爆' },
                  { name: 'Stock', className: '學術', title: '股板', nuser: 2500, nuserRaw: '2500' },
                ]}
                loadingHot={false}
                hotError={null}
                syncingFavorites={overrideProps.syncingFavorites ?? false}
                selectedBoard="Gossiping"
                activeTab={overrideProps.activeTab}
                onTabChange={overrideProps.onTabChange}
                onSelectBoard={() => {}}
                onSelectBookmark={() => {}}
                onRefreshHot={overrideProps.onRefreshHot ?? (() => {})}
                onRefreshFavorites={overrideProps.onRefreshFavorites}
              />
            </AppStoreProvider>,
          );
        });
      };

      render();

      return {
        container,
        rerender: render,
        unmount() {
          act(() => {
            root.unmount();
          });
          container.remove();
        },
      };
    }

    it('removes manual PTT sync buttons and shows zero-shift hairline progress bar while syncing', () => {
      const mounted = mountBoardsPanel({ syncingFavorites: true });
      try {
        const text = mounted.container.textContent || '';
        expect(text).not.toContain('從 PTT 同步最愛');
        expect(text).not.toContain('登入同步 PTT 最愛');

        const progressBar = mounted.container.querySelector('[aria-label="正在同步 PTT 我的最愛"]');
        expect(progressBar).not.toBeNull();
        expect(progressBar?.className).toContain('h-0.5');

        mounted.rerender({ syncingFavorites: false });
        expect(
          mounted.container.querySelector('[aria-label="正在同步 PTT 我的最愛"]'),
        ).toBeNull();
      } finally {
        mounted.unmount();
      }
    });

    it('shows clean empty state for logged-in account with 0 PTT favorites instead of fake defaults', () => {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          pttFavoritesOwner: 'emptyAccount',
          pttFavorites: [],
        }),
      );
      mockState.bbsSnapshot = {
        ...mockState.bbsSnapshot,
        isAuthenticated: true,
        username: 'emptyAccount',
      };

      const mounted = mountBoardsPanel();
      try {
        const text = mounted.container.textContent || '';
        expect(text).toContain('PTT 我的最愛目前沒有看板');
        expect(text).not.toContain('Lifeismoney');
      } finally {
        mounted.unmount();
      }
    });

    it('pulls down on favorites tab to refresh both hotboards and force-refresh PTT favorites via Promise.allSettled', async () => {
      mockState.bbsSnapshot = {
        ...mockState.bbsSnapshot,
        isAuthenticated: true,
        username: 'alice',
      };
      let resolveHot!: () => void;
      let resolveFav!: () => void;
      const onRefreshHot = vi.fn(() => new Promise<void>((r) => { resolveHot = r; }));
      const onRefreshFavorites = vi.fn(() => new Promise<void>((r) => { resolveFav = r; }));

      const mounted = mountBoardsPanel({
        onRefreshHot,
        onRefreshFavorites,
      });

      try {
        const scrollEl = mounted.container.querySelector('.overflow-y-auto')!;
        expect(scrollEl).not.toBeNull();

        act(() => {
          dispatchTouch(scrollEl, 'touchstart', 180, 40);
          dispatchTouch(scrollEl, 'touchmove', 180, 180);
          dispatchTouch(scrollEl, 'touchend', 180, 180);
        });

        expect(onRefreshHot).toHaveBeenCalledTimes(1);
        expect(onRefreshFavorites).toHaveBeenCalledTimes(1);
        expect(onRefreshFavorites).toHaveBeenCalledWith({ force: true });

        await act(async () => {
          resolveHot();
          resolveFav();
          await Promise.resolve();
        });
      } finally {
        mounted.unmount();
      }
    });

    it('switches 最愛 ⇄ 熱門 ⇄ 收藏 ⇄ 紀錄 via horizontal left/right swipe', () => {
      const onTabChange = vi.fn();
      const mounted = mountBoardsPanel({ onTabChange });
      try {
        const scrollEl = mounted.container.querySelector('.overflow-y-auto')!;
        expect(scrollEl).not.toBeNull();

        // Swipe left: favorites -> hot
        act(() => {
          dispatchTouch(scrollEl, 'touchstart', 260, 200);
          dispatchTouch(scrollEl, 'touchmove', 230, 202);
          dispatchTouch(scrollEl, 'touchmove', 160, 204);
          dispatchTouch(scrollEl, 'touchend', 160, 204);
        });
        expect(onTabChange).toHaveBeenLastCalledWith('hot');

        // Swipe left: hot -> bookmarks
        act(() => {
          dispatchTouch(scrollEl, 'touchstart', 260, 200);
          dispatchTouch(scrollEl, 'touchmove', 230, 202);
          dispatchTouch(scrollEl, 'touchmove', 160, 204);
          dispatchTouch(scrollEl, 'touchend', 160, 204);
        });
        expect(onTabChange).toHaveBeenLastCalledWith('bookmarks');

        // Swipe right: bookmarks -> hot
        act(() => {
          dispatchTouch(scrollEl, 'touchstart', 100, 200);
          dispatchTouch(scrollEl, 'touchmove', 130, 202);
          dispatchTouch(scrollEl, 'touchmove', 200, 204);
          dispatchTouch(scrollEl, 'touchend', 200, 204);
        });
        expect(onTabChange).toHaveBeenLastCalledWith('hot');
      } finally {
        mounted.unmount();
      }
    });
  });
});
