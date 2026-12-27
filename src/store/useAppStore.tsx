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
  pttFavorites: string[] | null;
  pttFavoritesOwner: string | null;
  bookmarks: BookmarkedArticle[];
  history: ReadingHistoryEntry[];
  readIds: Record<string, number>;
  lastReadFloors: Record<string, number>;
  blockedAuthors: string[];
  blockedKeywords: string[];
  settings: AppSettings;
}

export interface FavoriteSyncDelegate {
  getAuthenticatedUser: () => string | null;
  addFavoriteBoard?: (board: string) => Promise<void>;
  removeFavoriteBoard?: (board: string) => Promise<void>;
  onError?: (message: string, board: string, action: 'add' | 'remove') => void;
}

interface PendingFavoriteOp {
  action: 'add' | 'remove';
  board: string;
  owner: string;
  seq: number;
}

const STORAGE_KEY = 'minptt_state_v1';

export const DEFAULT_FAVORITES = [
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
  pttFavorites: null,
  pttFavoritesOwner: null,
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

function dedupeCaseInsensitive(items: unknown): string[] {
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
}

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

    const rawPttOwner =
      typeof parsed.pttFavoritesOwner === 'string' && parsed.pttFavoritesOwner.trim().length > 0
        ? parsed.pttFavoritesOwner.trim()
        : null;
    const pttFavorites =
      rawPttOwner && Array.isArray(parsed.pttFavorites)
        ? dedupeCaseInsensitive(parsed.pttFavorites)
        : null;
    const pttFavoritesOwner = pttFavorites !== null ? rawPttOwner : null;

    return {
      favorites: Array.isArray(parsed.favorites)
        ? dedupeCaseInsensitive(parsed.favorites)
        : DEFAULT_FAVORITES,
      pttFavorites,
      pttFavoritesOwner,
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
  guestFavorites: string[];
  isPttFavorites: boolean;
  toggleFavorite: (board: string) => void;
  syncPttFavorites: (username: string, boards: string[]) => void;
  clearPttFavorites: () => void;
  setFavoriteSyncDelegate: (delegate: FavoriteSyncDelegate | null) => void;
  moveFavorite: (board: string, direction: -1 | 1) => void;
  reorderFavorite: (fromIndex: number, toIndex: number) => void;
  moveFavoriteToTop: (board: string) => void;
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

export function AppStoreProvider({
  children,
  favoriteSync,
}: {
  children: React.ReactNode;
  favoriteSync?: FavoriteSyncDelegate | null;
}) {
  const [state, setState] = useState<PersistedState>(() => loadState());
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const favoriteSyncRef = useRef<FavoriteSyncDelegate | null>(favoriteSync ?? null);
  if (favoriteSync !== undefined) {
    favoriteSyncRef.current = favoriteSync;
  }
  const favoriteOpSeqRef = useRef<Map<string, number>>(new Map());
  const pendingFavoriteOpsRef = useRef<Map<string, PendingFavoriteOp>>(new Map());

  const setFavoriteSyncDelegate = useCallback((delegate: FavoriteSyncDelegate | null) => {
    favoriteSyncRef.current = delegate;
  }, []);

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

  const isPttFavorites = state.pttFavorites !== null && state.pttFavoritesOwner !== null;
  const activeFavorites = useMemo(
    () => (isPttFavorites ? state.pttFavorites! : state.favorites),
    [isPttFavorites, state.pttFavorites, state.favorites],
  );

  const toggleFavorite = useCallback((board: string) => {
    const cleanBoard = board.trim();
    if (!cleanBoard) return;
    const lower = cleanBoard.toLowerCase();
    const delegate = favoriteSyncRef.current;
    const authUser = delegate?.getAuthenticatedUser()?.trim() || null;

    if (!authUser) {
      // Logged-out / guest mode: update local favorites only (never touch PTT)
      setState((prev) => {
        const usePtt = prev.pttFavorites !== null && prev.pttFavoritesOwner !== null;
        const list = usePtt ? prev.pttFavorites! : prev.favorites;
        const exists = list.some((b) => b.toLowerCase() === lower);
        const next = exists
          ? list.filter((b) => b.toLowerCase() !== lower)
          : [cleanBoard, ...list];
        return usePtt ? { ...prev, pttFavorites: next } : { ...prev, favorites: next };
      });
      return;
    }

    const ownerLower = authUser.toLowerCase();
    const curState = latestStateRef.current;
    const curBase =
      curState.pttFavorites !== null && curState.pttFavoritesOwner !== null
        ? curState.pttFavorites
        : curState.favorites;
    const baseIdx = curBase.findIndex((b) => b.toLowerCase() === lower);
    const pending = pendingFavoriteOpsRef.current.get(lower);
    const isCurrentlyFav =
      pending && pending.owner === ownerLower ? pending.action === 'add' : baseIdx >= 0;
    const action: 'add' | 'remove' = isCurrentlyFav ? 'remove' : 'add';
    const existingIdx = baseIdx >= 0 ? baseIdx : 0;
    const targetBoard = baseIdx >= 0 ? curBase[baseIdx] : cleanBoard;

    const seq = (favoriteOpSeqRef.current.get(lower) ?? 0) + 1;
    favoriteOpSeqRef.current.set(lower, seq);

    const remoteFn =
      action === 'add' ? delegate?.addFavoriteBoard : delegate?.removeFavoriteBoard;
    if (remoteFn) {
      pendingFavoriteOpsRef.current.set(lower, {
        action,
        board: targetBoard,
        owner: ownerLower,
        seq,
      });
    }

    // Optimistically update the logged-in user's PTT favorites without mutating guest favorites
    setState((prev) => {
      const base =
        prev.pttFavorites !== null && prev.pttFavoritesOwner !== null
          ? prev.pttFavorites
          : prev.favorites;
      const nextPtt =
        action === 'remove'
          ? base.filter((b) => b.toLowerCase() !== lower)
          : base.some((b) => b.toLowerCase() === lower)
            ? base
            : [...base, targetBoard];
      return {
        ...prev,
        pttFavorites: nextPtt,
        pttFavoritesOwner: authUser,
      };
    });

    if (!remoteFn) return;

    void remoteFn(targetBoard).then(
      () => {
        const activePending = pendingFavoriteOpsRef.current.get(lower);
        if (activePending && activePending.seq === seq) {
          pendingFavoriteOpsRef.current.delete(lower);
        }
      },
      (err: unknown) => {
        const activePending = pendingFavoriteOpsRef.current.get(lower);
        if (activePending && activePending.seq === seq) {
          pendingFavoriteOpsRef.current.delete(lower);
        }
        // Ignore rollback if a newer toggle superseded this op
        if (favoriteOpSeqRef.current.get(lower) !== seq) return;

        setState((prev) => {
          if (
            prev.pttFavorites === null ||
            !prev.pttFavoritesOwner ||
            prev.pttFavoritesOwner.toLowerCase() !== ownerLower
          ) {
            return prev;
          }
          if (action === 'add') {
            return {
              ...prev,
              pttFavorites: prev.pttFavorites.filter((b) => b.toLowerCase() !== lower),
            };
          }
          if (prev.pttFavorites.some((b) => b.toLowerCase() === lower)) {
            return prev;
          }
          const restored = [...prev.pttFavorites];
          const insertAt = Math.min(Math.max(0, existingIdx), restored.length);
          restored.splice(insertAt, 0, targetBoard);
          return {
            ...prev,
            pttFavorites: restored,
          };
        });

        const reason = err instanceof Error && err.message ? err.message : '請稍後重試';
        const toastMsg =
          action === 'add'
            ? `無法加入「${targetBoard}」至 PTT 最愛：${reason}`
            : `無法從 PTT 最愛移除「${targetBoard}」：${reason}`;
        delegate?.onError?.(toastMsg, targetBoard, action);
      },
    );
  }, []);

  const syncPttFavorites = useCallback((username: string, boards: string[]) => {
    const cleanUser = username.trim();
    if (!cleanUser) return;
    const ownerLower = cleanUser.toLowerCase();
    const deduped = dedupeCaseInsensitive(boards);

    let merged = deduped;
    if (pendingFavoriteOpsRef.current.size > 0) {
      merged = [...deduped];
      for (const [lower, op] of pendingFavoriteOpsRef.current.entries()) {
        if (op.owner !== ownerLower) continue;
        const idx = merged.findIndex((b) => b.toLowerCase() === lower);
        if (op.action === 'add' && idx < 0) {
          merged.push(op.board);
        } else if (op.action === 'remove' && idx >= 0) {
          merged.splice(idx, 1);
        }
      }
    }

    setState((prev) => ({
      ...prev,
      pttFavorites: merged,
      pttFavoritesOwner: cleanUser,
    }));
  }, []);

  const clearPttFavorites = useCallback(() => {
    pendingFavoriteOpsRef.current.clear();
    favoriteOpSeqRef.current.clear();
    setState((prev) => {
      if (prev.pttFavorites === null && prev.pttFavoritesOwner === null) {
        return prev;
      }
      return {
        ...prev,
        pttFavorites: null,
        pttFavoritesOwner: null,
      };
    });
  }, []);

  // Favorite ordering stays local with 0ms lag (updating pttFavorites when signed in or
  // guestFavorites when signed out) rather than driving PTT's `(M)移動位置`, because PTT's
  // top-level 1-based `.fav` indices interleave hidden folders/separators and depend on per-account
  // sort/article-count modes where blind index shifts risk corrupting a user's `.fav` layout.
  const reorderFavorite = useCallback((fromIndex: number, toIndex: number) => {
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex === toIndex
    ) {
      return;
    }
    setState((prev) => {
      const usePtt = prev.pttFavorites !== null && prev.pttFavoritesOwner !== null;
      const list = usePtt ? prev.pttFavorites! : prev.favorites;
      if (
        fromIndex < 0 ||
        fromIndex >= list.length ||
        toIndex < 0 ||
        toIndex >= list.length
      ) {
        return prev;
      }
      const next = [...list];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return usePtt ? { ...prev, pttFavorites: next } : { ...prev, favorites: next };
    });
  }, []);

  const moveFavoriteToTop = useCallback((board: string) => {
    const lower = board.trim().toLowerCase();
    if (!lower) return;
    setState((prev) => {
      const usePtt = prev.pttFavorites !== null && prev.pttFavoritesOwner !== null;
      const list = usePtt ? prev.pttFavorites! : prev.favorites;
      const idx = list.findIndex((b) => b.toLowerCase() === lower);
      if (idx <= 0) return prev;
      const next = [...list];
      const [moved] = next.splice(idx, 1);
      next.unshift(moved);
      return usePtt ? { ...prev, pttFavorites: next } : { ...prev, favorites: next };
    });
  }, []);

  const moveFavorite = useCallback((board: string, direction: -1 | 1) => {
    const lower = board.trim().toLowerCase();
    if (!lower) return;
    setState((prev) => {
      const usePtt = prev.pttFavorites !== null && prev.pttFavoritesOwner !== null;
      const list = usePtt ? prev.pttFavorites! : prev.favorites;
      const idx = list.findIndex((b) => b.toLowerCase() === lower);
      if (idx < 0) return prev;
      const target = idx + direction;
      if (target < 0 || target >= list.length) return prev;
      const next = [...list];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return usePtt ? { ...prev, pttFavorites: next } : { ...prev, favorites: next };
    });
  }, []);

  const isFavorite = useCallback(
    (board: string) => activeFavorites.some((b) => b.toLowerCase() === board.toLowerCase()),
    [activeFavorites],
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
      favorites: activeFavorites,
      guestFavorites: state.favorites,
      isPttFavorites,
      toggleFavorite,
      syncPttFavorites,
      clearPttFavorites,
      setFavoriteSyncDelegate,
      moveFavorite,
      reorderFavorite,
      moveFavoriteToTop,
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
      activeFavorites,
      isPttFavorites,
      toggleFavorite,
      syncPttFavorites,
      clearPttFavorites,
      setFavoriteSyncDelegate,
      moveFavorite,
      reorderFavorite,
      moveFavoriteToTop,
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
