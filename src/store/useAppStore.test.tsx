// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  isNative: false,
  platform: 'web',
  setStyle: vi.fn<(opts: { style: string }) => Promise<void>>(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockState.isNative,
    getPlatform: () => mockState.platform,
  },
  SystemBarsStyle: {
    Dark: 'DARK',
    Light: 'LIGHT',
    Default: 'DEFAULT',
  },
  SystemBars: {
    setStyle: (opts: { style: string }) => mockState.setStyle(opts),
  },
}));

import { AppStoreProvider, useAppStore } from './useAppStore';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const STORAGE_KEY = 'minptt_state_v1';

type StoreApi = ReturnType<typeof useAppStore>;

function mountStore() {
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
      <AppStoreProvider>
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
});
