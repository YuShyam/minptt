import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type AppTheme = 'dark' | 'oled' | 'light';
export type FontSizeScale = 'sm' | 'md' | 'lg' | 'xl';

function detectPlatformAttr(): 'ios' | 'android' | 'web' {
  try {
    const cap = Capacitor.getPlatform();
    if (cap === 'ios' || cap === 'android') return cap;
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent || '';
      if (
        /iPhone|iPad|iPod/i.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      ) {
        return 'ios';
      }
      if (/Android/i.test(ua)) return 'android';
    }
  } catch {
    // ignore
  }
  return 'web';
}

if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('data-platform', detectPlatformAttr());
}

export interface BookmarkedArticle {
  id: string;
  board: string;
  title: string;
  author: string;
  date: string;
  savedAt: number;
}

export interface ReadingHistoryEntry {
  id: string;
  board: string;
  title: string;
  author: string;
  date: string;
  visitedAt: number;
}

export interface AppSettings {
  theme: AppTheme;
  fontSize: FontSizeScale;
  autoLoadImages: boolean;
  compactList: boolean;
  over18Confirmed: boolean;
  pwaBannerDismissed: boolean;
}

interface PersistedState {
  favorites: string[];
  bookmarks: BookmarkedArticle[];
  history: ReadingHistoryEntry[];
  readIds: Record<string, number>;
  lastReadFloors: Record<string, number>;
  blockedAuthors: string[];
  blockedKeywords: string[];
  settings: AppSettings;
}

const STORAGE_KEY = 'minptt_state_v1';

const DEFAULT_FAVORITES = [
  'Gossiping',
  'C_Chat',
  'Stock',
  'Tech_Job',
  'Lifeismoney',
  'NBA',
  'Baseball',
  'iOS',
  'MobileComm',
  'Beauty',
  'Soft_Job',
];

const DEFAULT_STATE: PersistedState = {
  favorites: DEFAULT_FAVORITES,
  bookmarks: [],
  history: [],
  readIds: {},
  lastReadFloors: {},
  blockedAuthors: [],
  blockedKeywords: [],
  settings: {
    theme: 'dark',
    fontSize: 'md',
    autoLoadImages: true,
    compactList: false,
    over18Confirmed: false,
    pwaBannerDismissed: false,
  },
};

function makeArticleKey(board: string, id: string): string {
  return `${board.toLowerCase()}:${id}`;
}

function loadState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;

    // Normalize legacy mixed-case readIds keys to lowercase board keys
    const normalizedReadIds: Record<string, number> = {};
    if (parsed.readIds && typeof parsed.readIds === 'object') {
      for (const [k, v] of Object.entries(parsed.readIds)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        const sep = k.indexOf(':');
        const key = sep > 0 ? `${k.slice(0, sep).toLowerCase()}:${k.slice(sep + 1)}` : k;
        normalizedReadIds[key] = Math.max(normalizedReadIds[key] ?? 0, v);
      }
    }

    const normalizedFloors: Record<string, number> = {};
    if (parsed.lastReadFloors && typeof parsed.lastReadFloors === 'object') {
      for (const [k, v] of Object.entries(parsed.lastReadFloors)) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
        const sep = k.indexOf(':');
        const key = sep > 0 ? `${k.slice(0, sep).toLowerCase()}:${k.slice(sep + 1)}` : k;
        normalizedFloors[key] = Math.max(normalizedFloors[key] ?? 0, v);
      }
    }

    const dedupeCaseInsensitive = (items: unknown): string[] => {
      if (!Array.isArray(items)) return [];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of items) {
        if (typeof item !== 'string') continue;
        const clean = item.trim();
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(clean);
      }
      return out;
    };

    return {
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : DEFAULT_FAVORITES,
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks.slice(0, 200) : [],
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
      readIds: normalizedReadIds,
      lastReadFloors: normalizedFloors,
      blockedAuthors: dedupeCaseInsensitive(parsed.blockedAuthors),
      blockedKeywords: dedupeCaseInsensitive(parsed.blockedKeywords),
      settings: {
        ...DEFAULT_STATE.settings,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

interface AppStoreValue extends PersistedState {
  toggleFavorite: (board: string) => void;
  mergeFavorites: (boards: string[]) => void;
  moveFavorite: (board: string, direction: -1 | 1) => void;
  isFavorite: (board: string) => boolean;
  toggleBookmark: (item: Omit<BookmarkedArticle, 'savedAt'>) => void;
  isBookmarked: (board: string, id: string) => boolean;
  recordHistory: (item: Omit<ReadingHistoryEntry, 'visitedAt'>) => void;
  recordArticleVisit: (item: Omit<ReadingHistoryEntry, 'visitedAt'>) => void;
  removeHistoryItem: (board: string, id: string) => void;
  clearHistory: () => void;
  markRead: (board: string, id: string) => void;
  isRead: (board: string, id: string) => boolean;
  getLastReadFloor: (board: string, id: string) => number;
  setLastReadFloor: (board: string, id: string, floor: number) => void;
  addBlockedAuthor: (author: string) => void;
  removeBlockedAuthor: (author: string) => void;
  isBlockedAuthor: (author: string) => boolean;
  addBlockedKeyword: (kw: string) => void;
  removeBlockedKeyword: (kw: string) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  clearReadHistory: () => void;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState>(() => loadState());
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  // Debounced localStorage persistence (avoids main-thread jank on rapid navigation)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStateRef.current));
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [state]);

  // Flush immediately if app is backgrounded or closed before debounce completes
  useEffect(() => {
    const flush = () => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStateRef.current));
      } catch {
        // ignore
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-platform', detectPlatformAttr());
    root.setAttribute('data-theme', state.settings.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const color =
        state.settings.theme === 'oled'
          ? '#000000'
          : state.settings.theme === 'light'
            ? '#ffffff'
            : '#0b0f17';
      metaTheme.setAttribute('content', color);
    }
    if (Capacitor.isNativePlatform()) {
      try {
        void SystemBars.setStyle({
          style:
            state.settings.theme === 'light'
              ? SystemBarsStyle.Light
              : SystemBarsStyle.Dark,
        }).catch(() => {});
      } catch {
        // Ignore on unsupported web/test environments
      }
    }
  }, [state.settings.theme]);

  const toggleFavorite = useCallback((board: string) => {
    setState((prev) => {
      const exists = prev.favorites.some((b) => b.toLowerCase() === board.toLowerCase());
      const favorites = exists
        ? prev.favorites.filter((b) => b.toLowerCase() !== board.toLowerCase())
        : [board, ...prev.favorites];
      return { ...prev, favorites };
    });
  }, []);

  const mergeFavorites = useCallback((boards: string[]) => {
    setState((prev) => {
      const seen = new Set(prev.favorites.map((b) => b.toLowerCase()));
      const additions = boards.filter((b) => !seen.has(b.toLowerCase()));
      return { ...prev, favorites: [...additions, ...prev.favorites] };
    });
  }, []);

  const moveFavorite = useCallback((board: string, direction: -1 | 1) => {
    setState((prev) => {
      const idx = prev.favorites.indexOf(board);
      if (idx < 0) return prev;
      const target = idx + direction;
      if (target < 0 || target >= prev.favorites.length) return prev;
      const next = [...prev.favorites];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, favorites: next };
    });
  }, []);

  const isFavorite = useCallback(
    (board: string) => state.favorites.some((b) => b.toLowerCase() === board.toLowerCase()),
    [state.favorites],
  );

  const toggleBookmark = useCallback((item: Omit<BookmarkedArticle, 'savedAt'>) => {
    setState((prev) => {
      const exists = prev.bookmarks.some(
        (b) => b.board.toLowerCase() === item.board.toLowerCase() && b.id === item.id,
      );
      const bookmarks = exists
        ? prev.bookmarks.filter(
            (b) => !(b.board.toLowerCase() === item.board.toLowerCase() && b.id === item.id),
          )
        : [{ ...item, savedAt: Date.now() }, ...prev.bookmarks].slice(0, 200);
      return { ...prev, bookmarks };
    });
  }, []);

  const isBookmarked = useCallback(
    (board: string, id: string) =>
      state.bookmarks.some((b) => b.board.toLowerCase() === board.toLowerCase() && b.id === id),
    [state.bookmarks],
  );

  const recordHistory = useCallback((item: Omit<ReadingHistoryEntry, 'visitedAt'>) => {
    const key = makeArticleKey(item.board, item.id);
    setState((prev) => {
      const rest = prev.history.filter((h) => makeArticleKey(h.board, h.id) !== key);
      const nextEntry: ReadingHistoryEntry = {
        ...item,
        visitedAt: Date.now(),
      };
      return {
        ...prev,
        history: [nextEntry, ...rest].slice(0, 100),
      };
    });
  }, []);

  const recordArticleVisit = useCallback((item: Omit<ReadingHistoryEntry, 'visitedAt'>) => {
    const key = makeArticleKey(item.board, item.id);
    setState((prev) => {
      const now = Date.now();
      const rest = prev.history.filter((h) => makeArticleKey(h.board, h.id) !== key);
      const nextEntry: ReadingHistoryEntry = {
        ...item,
        visitedAt: now,
      };
      let nextReadIds = prev.readIds;
      if (!prev.readIds[key]) {
        const entries = Object.entries(prev.readIds);
        const trimmed = entries.length > 600 ? Object.fromEntries(entries.slice(-400)) : prev.readIds;
        nextReadIds = { ...trimmed, [key]: now };
      }
      return {
        ...prev,
        readIds: nextReadIds,
        history: [nextEntry, ...rest].slice(0, 100),
      };
    });
  }, []);

  const removeHistoryItem = useCallback((board: string, id: string) => {
    const key = makeArticleKey(board, id);
    setState((prev) => ({
      ...prev,
      history: prev.history.filter((h) => makeArticleKey(h.board, h.id) !== key),
    }));
  }, []);

  const clearHistory = useCallback(() => {
    setState((prev) => ({ ...prev, history: [] }));
  }, []);

  const markRead = useCallback((board: string, id: string) => {
    const key = makeArticleKey(board, id);
    setState((prev) => {
      if (prev.readIds[key]) return prev;
      const entries = Object.entries(prev.readIds);
      const trimmed = entries.length > 600 ? Object.fromEntries(entries.slice(-400)) : prev.readIds;
      return { ...prev, readIds: { ...trimmed, [key]: Date.now() } };
    });
  }, []);

  const isRead = useCallback(
    (board: string, id: string) => Boolean(state.readIds[makeArticleKey(board, id)]),
    [state.readIds],
  );

  const getLastReadFloor = useCallback(
    (board: string, id: string) =>
      latestStateRef.current.lastReadFloors[makeArticleKey(board, id)] ?? 0,
    [],
  );

  const setLastReadFloor = useCallback((board: string, id: string, floor: number) => {
    if (floor <= 0) return;
    const key = makeArticleKey(board, id);
    setState((prev) => {
      const cur = prev.lastReadFloors[key] ?? 0;
      if (floor <= cur) return prev;
      const entries = Object.entries(prev.lastReadFloors);
      const trimmed =
        entries.length > 350 ? Object.fromEntries(entries.slice(-240)) : prev.lastReadFloors;
      return { ...prev, lastReadFloors: { ...trimmed, [key]: floor } };
    });
  }, []);

  const addBlockedAuthor = useCallback((author: string) => {
    const clean = author.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    setState((prev) => {
      if (prev.blockedAuthors.some((a) => a.toLowerCase() === lower)) return prev;
      return { ...prev, blockedAuthors: [clean, ...prev.blockedAuthors] };
    });
  }, []);

  const removeBlockedAuthor = useCallback((author: string) => {
    const lower = author.trim().toLowerCase();
    setState((prev) => ({
      ...prev,
      blockedAuthors: prev.blockedAuthors.filter((a) => a.toLowerCase() !== lower),
    }));
  }, []);

  const isBlockedAuthor = useCallback(
    (author: string) => {
      const lower = author.trim().toLowerCase();
      return lower.length > 0 && state.blockedAuthors.some((a) => a.toLowerCase() === lower);
    },
    [state.blockedAuthors],
  );

  const addBlockedKeyword = useCallback((kw: string) => {
    const clean = kw.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    setState((prev) => {
      if (prev.blockedKeywords.some((k) => k.toLowerCase() === lower)) return prev;
      return { ...prev, blockedKeywords: [clean, ...prev.blockedKeywords] };
    });
  }, []);

  const removeBlockedKeyword = useCallback((kw: string) => {
    const lower = kw.trim().toLowerCase();
    setState((prev) => ({
      ...prev,
      blockedKeywords: prev.blockedKeywords.filter((k) => k.toLowerCase() !== lower),
    }));
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const clearReadHistory = useCallback(() => {
    setState((prev) => ({ ...prev, readIds: {}, lastReadFloors: {}, history: [] }));
  }, []);

  const value = useMemo<AppStoreValue>(
    () => ({
      ...state,
      toggleFavorite,
      mergeFavorites,
      moveFavorite,
      isFavorite,
      toggleBookmark,
      isBookmarked,
      recordHistory,
      recordArticleVisit,
      removeHistoryItem,
      clearHistory,
      markRead,
      isRead,
      getLastReadFloor,
      setLastReadFloor,
      addBlockedAuthor,
      removeBlockedAuthor,
      isBlockedAuthor,
      addBlockedKeyword,
      removeBlockedKeyword,
      updateSettings,
      clearReadHistory,
    }),
    [
      state,
      toggleFavorite,
      mergeFavorites,
      moveFavorite,
      isFavorite,
      toggleBookmark,
      isBookmarked,
      recordHistory,
      recordArticleVisit,
      removeHistoryItem,
      clearHistory,
      markRead,
      isRead,
      getLastReadFloor,
      setLastReadFloor,
      addBlockedAuthor,
      removeBlockedAuthor,
      isBlockedAuthor,
      addBlockedKeyword,
      removeBlockedKeyword,
      updateSettings,
      clearReadHistory,
    ],
  );

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppStoreProvider');
  return ctx;
}
