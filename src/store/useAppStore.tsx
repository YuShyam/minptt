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
  appendPostSignature: boolean;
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

export type FavoriteSyncPhase = 'idle' | 'waiting_reconnect' | 'saving' | 'saved' | 'error';

export interface FavoriteSyncState {
  phase: FavoriteSyncPhase;
  action?: 'add' | 'remove' | 'move';
  message?: string;
  pendingCount: number;
}

export interface FavoriteSyncDelegate {
  /**
   * Returns the signed-in username whenever the user has an active or saved/reconnecting account
   * (`accountState !== 'logged_out'`, i.e. `connected | reconnecting | offline_ready`).
   * Falls back to `getAuthenticatedUser` if omitted for backwards compatibility.
   */
  getSignedInUser?: () => string | null;
  /** Legacy getter kept for backwards compatibility with existing callers/tests. */
  getAuthenticatedUser?: () => string | null;
  /**
   * Returns true ONLY when the live BBS socket is currently connected & authenticated,
   * so the store can distinguish `'waiting_reconnect'` from `'saving'`.
   */
  isConnected?: () => boolean;
  /**
   * Optional subscription callback (e.g. `pttBbsSession.subscribe`) for 0ms transitions
   * from `'waiting_reconnect'` -> `'saving'` as soon as auto-reconnect succeeds.
   */
  subscribeConnection?: (listener: () => void) => () => void;
  addFavoriteBoard?: (board: string) => Promise<void>;
  removeFavoriteBoard?: (board: string) => Promise<void>;
  moveBoard?: (board: string, toIndex: number) => Promise<string[] | void>;
  onError?: (message: string, board: string, action: 'add' | 'remove' | 'move') => void;
}

const IDLE_FAVORITE_SYNC_STATE: FavoriteSyncState = {
  phase: 'idle',
  pendingCount: 0,
};

const FAVORITE_SYNC_SAVED_RESET_MS = 2_000;
const FAVORITE_SYNC_ERROR_RESET_MS = 4_000;

function resolveSignedInUser(delegate: FavoriteSyncDelegate | null): string | null {
  if (!delegate) return null;
  if (typeof delegate.getSignedInUser === 'function') {
    return delegate.getSignedInUser()?.trim() || null;
  }
  return delegate.getAuthenticatedUser?.()?.trim() || null;
}

function resolveIsConnected(delegate: FavoriteSyncDelegate | null): boolean {
  if (!delegate) return false;
  if (typeof delegate.isConnected === 'function') {
    return Boolean(delegate.isConnected());
  }
  return Boolean(delegate.getAuthenticatedUser?.()?.trim());
}

function getSyncInProgressMessage(
  connected: boolean,
  action?: 'add' | 'remove' | 'move',
): string {
  if (!connected) {
    return '等待自動重連，連線後自動儲存至 PTT…';
  }
  return action === 'move' ? '正在儲存最愛排序至 PTT…' : '正在同步最愛變更至 PTT…';
}

interface PendingFavoriteOp {
  action: 'add' | 'remove';
  board: string;
  owner: string;
  seq: number;
}

interface PendingMoveOp {
  id: number;
  epoch: number;
  owner: string;
  board: string;
  fromIndex: number;
  toIndex: number;
  version: number;
  prevOrder: string[];
  hadToggleAfter: boolean;
}

interface FavSlice {
  favorites: string[];
  pttFavorites: string[] | null;
  pttFavoritesOwner: string | null;
}

function applyPendingToggleOps(
  boards: string[],
  ownerLower: string,
  pendingOps: Map<string, PendingFavoriteOp>,
): string[] {
  if (pendingOps.size === 0) return boards;
  const merged = [...boards];
  for (const [lower, op] of pendingOps.entries()) {
    if (op.owner !== ownerLower) continue;
    const idx = merged.findIndex((b) => b.toLowerCase() === lower);
    if (op.action === 'add' && idx < 0) {
      merged.push(op.board);
    } else if (op.action === 'remove' && idx >= 0) {
      merged.splice(idx, 1);
    }
  }
  return merged;
}

function applyBoardMove(list: readonly string[], board: string, toIndex: number): string[] {
  if (list.length <= 1) return [...list];
  const lower = board.toLowerCase();
  const curIdx = list.findIndex((b) => b.toLowerCase() === lower);
  if (curIdx < 0) return [...list];
  const clampedTo = Math.max(0, Math.min(list.length - 1, toIndex));
  if (curIdx === clampedTo) return [...list];
  const next = [...list];
  const [moved] = next.splice(curIdx, 1);
  next.splice(clampedTo, 0, moved);
  return next;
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
    appendPostSignature: true,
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
        appendPostSignature:
          typeof parsed.settings?.appendPostSignature === 'boolean'
            ? parsed.settings.appendPostSignature
            : DEFAULT_STATE.settings.appendPostSignature,
      },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

interface AppStoreValue extends PersistedState {
  guestFavorites: string[];
  isPttFavorites: boolean;
  favoriteSyncState: FavoriteSyncState;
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
  const favSliceRef = useRef<FavSlice | null>(null);
  if (favSliceRef.current === null) {
    favSliceRef.current = {
      favorites: state.favorites,
      pttFavorites: state.pttFavorites,
      pttFavoritesOwner: state.pttFavoritesOwner,
    };
  }
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [favoriteSyncState, setFavoriteSyncState] = useState<FavoriteSyncState>(
    IDLE_FAVORITE_SYNC_STATE,
  );
  const favoriteSyncRef = useRef<FavoriteSyncDelegate | null>(favoriteSync ?? null);
  if (favoriteSync !== undefined) {
    favoriteSyncRef.current = favoriteSync;
  }
  const favoriteOpSeqRef = useRef<Map<string, number>>(new Map());
  const pendingFavoriteOpsRef = useRef<Map<string, PendingFavoriteOp>>(new Map());
  const favoriteMutationVersionRef = useRef(0);
  const moveOpIdRef = useRef(0);
  const moveQueueEpochRef = useRef(0);
  const pendingMoveOpsRef = useRef<PendingMoveOp[]>([]);
  const isMoveQueueRunningRef = useRef(false);
  const inFlightToggleCountRef = useRef(0);
  const lastSyncActionRef = useRef<'add' | 'remove' | 'move' | undefined>(undefined);
  const favoriteSyncResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectionUnsubRef = useRef<(() => void) | null>(null);

  const clearFavoriteSyncResetTimer = useCallback(() => {
    if (favoriteSyncResetTimerRef.current) {
      clearTimeout(favoriteSyncResetTimerRef.current);
      favoriteSyncResetTimerRef.current = null;
    }
  }, []);

  const getActivePendingCount = useCallback(
    () => inFlightToggleCountRef.current + pendingMoveOpsRef.current.length,
    [],
  );

  const updateInProgressSyncState = useCallback(
    (action?: 'add' | 'remove' | 'move') => {
      if (!mountedRef.current) return;
      const pendingCount = getActivePendingCount();
      if (pendingCount <= 0) return;
      if (action) {
        lastSyncActionRef.current = action;
      }
      const effectiveAction = action ?? lastSyncActionRef.current;
      clearFavoriteSyncResetTimer();
      const connected = resolveIsConnected(favoriteSyncRef.current);
      const phase: FavoriteSyncPhase = connected ? 'saving' : 'waiting_reconnect';
      const message = getSyncInProgressMessage(connected, effectiveAction);
      setFavoriteSyncState((prev) => {
        if (
          prev.phase === phase &&
          prev.action === effectiveAction &&
          prev.message === message &&
          prev.pendingCount === pendingCount
        ) {
          return prev;
        }
        return {
          phase,
          action: effectiveAction,
          message,
          pendingCount,
        };
      });
    },
    [clearFavoriteSyncResetTimer, getActivePendingCount],
  );

  const markSyncSavedIfIdle = useCallback(
    (action?: 'add' | 'remove' | 'move') => {
      if (!mountedRef.current) return;
      const pendingCount = getActivePendingCount();
      if (pendingCount > 0) {
        updateInProgressSyncState();
        return;
      }
      clearFavoriteSyncResetTimer();
      const effectiveAction = action ?? lastSyncActionRef.current;
      setFavoriteSyncState({
        phase: 'saved',
        action: effectiveAction,
        message: '已同步至 PTT',
        pendingCount: 0,
      });
      favoriteSyncResetTimerRef.current = setTimeout(() => {
        favoriteSyncResetTimerRef.current = null;
        if (!mountedRef.current) return;
        if (getActivePendingCount() === 0) {
          setFavoriteSyncState(IDLE_FAVORITE_SYNC_STATE);
        }
      }, FAVORITE_SYNC_SAVED_RESET_MS);
    },
    [clearFavoriteSyncResetTimer, getActivePendingCount, updateInProgressSyncState],
  );

  const markSyncError = useCallback(
    (action: 'add' | 'remove' | 'move', errorMessage: string) => {
      if (!mountedRef.current) return;
      const pendingCount = getActivePendingCount();
      if (pendingCount > 0) {
        updateInProgressSyncState();
        return;
      }
      clearFavoriteSyncResetTimer();
      setFavoriteSyncState({
        phase: 'error',
        action,
        message: errorMessage,
        pendingCount: 0,
      });
      favoriteSyncResetTimerRef.current = setTimeout(() => {
        favoriteSyncResetTimerRef.current = null;
        if (!mountedRef.current) return;
        if (getActivePendingCount() === 0) {
          setFavoriteSyncState(IDLE_FAVORITE_SYNC_STATE);
        }
      }, FAVORITE_SYNC_ERROR_RESET_MS);
    },
    [clearFavoriteSyncResetTimer, getActivePendingCount, updateInProgressSyncState],
  );

  const attachConnectionSubscription = useCallback(
    (delegate: FavoriteSyncDelegate | null) => {
      connectionUnsubRef.current?.();
      connectionUnsubRef.current = null;
      if (delegate?.subscribeConnection) {
        connectionUnsubRef.current = delegate.subscribeConnection(() => {
          updateInProgressSyncState();
        });
      }
    },
    [updateInProgressSyncState],
  );

  useEffect(() => {
    if (favoriteSync !== undefined) {
      attachConnectionSubscription(favoriteSync);
    }
    return () => {
      connectionUnsubRef.current?.();
      connectionUnsubRef.current = null;
    };
  }, [favoriteSync, attachConnectionSubscription]);

  useEffect(() => {
    return () => {
      clearFavoriteSyncResetTimer();
      connectionUnsubRef.current?.();
      connectionUnsubRef.current = null;
    };
  }, [clearFavoriteSyncResetTimer]);

  // Fallback transition watcher when a delegate provides isConnected() without subscribeConnection()
  useEffect(() => {
    if (favoriteSyncState.phase !== 'waiting_reconnect') return;
    if (favoriteSyncRef.current?.subscribeConnection) return;
    const timer = setInterval(() => {
      updateInProgressSyncState();
    }, 120);
    return () => clearInterval(timer);
  }, [favoriteSyncState.phase, updateInProgressSyncState]);

  const commitFavSlice = useCallback((next: FavSlice) => {
    favSliceRef.current = next;
    setState((prev) => {
      if (
        prev.favorites === next.favorites &&
        prev.pttFavorites === next.pttFavorites &&
        prev.pttFavoritesOwner === next.pttFavoritesOwner
      ) {
        return prev;
      }
      return {
        ...prev,
        favorites: next.favorites,
        pttFavorites: next.pttFavorites,
        pttFavoritesOwner: next.pttFavoritesOwner,
      };
    });
  }, []);

  const setFavoriteSyncDelegate = useCallback(
    (delegate: FavoriteSyncDelegate | null) => {
      favoriteSyncRef.current = delegate;
      attachConnectionSubscription(delegate);
    },
    [attachConnectionSubscription],
  );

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

  const toggleFavorite = useCallback(
    (board: string) => {
      const cleanBoard = board.trim();
      if (!cleanBoard) return;
      const lower = cleanBoard.toLowerCase();
      const delegate = favoriteSyncRef.current;
      const authUser = resolveSignedInUser(delegate);
      const cur = favSliceRef.current!;

      if (!authUser) {
        // Logged-out / guest mode: update local favorites only (never touch PTT)
        const usePtt = cur.pttFavorites !== null && cur.pttFavoritesOwner !== null;
        const list = usePtt ? cur.pttFavorites! : cur.favorites;
        const exists = list.some((b) => b.toLowerCase() === lower);
        const next = exists
          ? list.filter((b) => b.toLowerCase() !== lower)
          : [cleanBoard, ...list];
        commitFavSlice(usePtt ? { ...cur, pttFavorites: next } : { ...cur, favorites: next });
        return;
      }

      const ownerLower = authUser.toLowerCase();
      const curBase =
        cur.pttFavorites !== null && cur.pttFavoritesOwner !== null
          ? cur.pttFavorites
          : cur.favorites;
      const baseIdx = curBase.findIndex((b) => b.toLowerCase() === lower);
      const pending = pendingFavoriteOpsRef.current.get(lower);
      const isCurrentlyFav =
        pending && pending.owner === ownerLower ? pending.action === 'add' : baseIdx >= 0;
      const action: 'add' | 'remove' = isCurrentlyFav ? 'remove' : 'add';
      const existingIdx = baseIdx >= 0 ? baseIdx : 0;
      const targetBoard = baseIdx >= 0 ? curBase[baseIdx] : cleanBoard;

      const seq = (favoriteOpSeqRef.current.get(lower) ?? 0) + 1;
      favoriteOpSeqRef.current.set(lower, seq);
      favoriteMutationVersionRef.current += 1;
      for (const moveOp of pendingMoveOpsRef.current) {
        if (moveOp.owner === ownerLower) {
          moveOp.hadToggleAfter = true;
        }
      }

      const opEpoch = moveQueueEpochRef.current;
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
      const nextPtt =
        action === 'remove'
          ? curBase.filter((b) => b.toLowerCase() !== lower)
          : curBase.some((b) => b.toLowerCase() === lower)
            ? curBase
            : [...curBase, targetBoard];
      commitFavSlice({
        ...cur,
        pttFavorites: nextPtt,
        pttFavoritesOwner: authUser,
      });

      if (!remoteFn) return;

      inFlightToggleCountRef.current += 1;
      updateInProgressSyncState(action);

      void remoteFn(targetBoard).then(
        () => {
          if (opEpoch === moveQueueEpochRef.current) {
            inFlightToggleCountRef.current = Math.max(0, inFlightToggleCountRef.current - 1);
          }
          const activePending = pendingFavoriteOpsRef.current.get(lower);
          if (activePending && activePending.seq === seq) {
            pendingFavoriteOpsRef.current.delete(lower);
          }
          if (opEpoch === moveQueueEpochRef.current) {
            markSyncSavedIfIdle(action);
          }
        },
        (err: unknown) => {
          if (opEpoch === moveQueueEpochRef.current) {
            inFlightToggleCountRef.current = Math.max(0, inFlightToggleCountRef.current - 1);
          }
          const activePending = pendingFavoriteOpsRef.current.get(lower);
          if (activePending && activePending.seq === seq) {
            pendingFavoriteOpsRef.current.delete(lower);
          }
          if (opEpoch !== moveQueueEpochRef.current) return;
          // Ignore rollback if a newer toggle superseded this op
          if (favoriteOpSeqRef.current.get(lower) !== seq) {
            if (getActivePendingCount() > 0) {
              updateInProgressSyncState();
            }
            return;
          }
          if (!mountedRef.current) return;

          const latest = favSliceRef.current!;
          if (
            latest.pttFavorites !== null &&
            latest.pttFavoritesOwner &&
            latest.pttFavoritesOwner.toLowerCase() === ownerLower
          ) {
            if (action === 'add') {
              commitFavSlice({
                ...latest,
                pttFavorites: latest.pttFavorites.filter((b) => b.toLowerCase() !== lower),
              });
            } else if (!latest.pttFavorites.some((b) => b.toLowerCase() === lower)) {
              const restored = [...latest.pttFavorites];
              const insertAt = Math.min(Math.max(0, existingIdx), restored.length);
              restored.splice(insertAt, 0, targetBoard);
              commitFavSlice({
                ...latest,
                pttFavorites: restored,
              });
            }
          }

          const reason = err instanceof Error && err.message ? err.message : '請稍後重試';
          const toastMsg =
            action === 'add'
              ? `無法加入「${targetBoard}」至 PTT 最愛：${reason}`
              : `無法從 PTT 最愛移除「${targetBoard}」：${reason}`;
          markSyncError(action, toastMsg);
          delegate?.onError?.(toastMsg, targetBoard, action);
        },
      );
    },
    [
      commitFavSlice,
      getActivePendingCount,
      markSyncError,
      markSyncSavedIfIdle,
      updateInProgressSyncState,
    ],
  );

  const syncPttFavorites = useCallback(
    (username: string, boards: string[]) => {
      const cleanUser = username.trim();
      if (!cleanUser) return;
      const ownerLower = cleanUser.toLowerCase();
      const deduped = dedupeCaseInsensitive(boards);
      const cur = favSliceRef.current!;

      const sameOwner =
        cur.pttFavorites !== null &&
        cur.pttFavoritesOwner !== null &&
        cur.pttFavoritesOwner.toLowerCase() === ownerLower;

      // Account switch: discard stale pending moves belonging to a previous account
      const switchedFromAnotherOwner = cur.pttFavoritesOwner !== null && !sameOwner;
      if (switchedFromAnotherOwner && (pendingMoveOpsRef.current.length > 0 || inFlightToggleCountRef.current > 0)) {
        clearFavoriteSyncResetTimer();
        moveQueueEpochRef.current += 1;
        pendingMoveOpsRef.current = [];
        inFlightToggleCountRef.current = 0;
        lastSyncActionRef.current = undefined;
        if (mountedRef.current) {
          setFavoriteSyncState(IDLE_FAVORITE_SYNC_STATE);
        }
      }

      // Do not clobber an in-flight drag reorder with an overlapping background sync
      const hasInFlightMoveForOwner =
        sameOwner &&
        pendingMoveOpsRef.current.some(
          (op) => op.epoch === moveQueueEpochRef.current && op.owner === ownerLower,
        );
      if (hasInFlightMoveForOwner) {
        return;
      }

      const merged = applyPendingToggleOps(deduped, ownerLower, pendingFavoriteOpsRef.current);
      commitFavSlice({
        ...cur,
        pttFavorites: merged,
        pttFavoritesOwner: cleanUser,
      });
    },
    [commitFavSlice],
  );

  const clearPttFavorites = useCallback(() => {
    clearFavoriteSyncResetTimer();
    pendingFavoriteOpsRef.current.clear();
    favoriteOpSeqRef.current.clear();
    pendingMoveOpsRef.current = [];
    inFlightToggleCountRef.current = 0;
    lastSyncActionRef.current = undefined;
    moveQueueEpochRef.current += 1;
    favoriteMutationVersionRef.current += 1;
    if (mountedRef.current) {
      setFavoriteSyncState(IDLE_FAVORITE_SYNC_STATE);
    }
    const cur = favSliceRef.current!;
    if (cur.pttFavorites === null && cur.pttFavoritesOwner === null) {
      return;
    }
    commitFavSlice({
      ...cur,
      pttFavorites: null,
      pttFavoritesOwner: null,
    });
  }, [clearFavoriteSyncResetTimer, commitFavSlice]);

  const pumpMoveQueue = useCallback(() => {
    if (isMoveQueueRunningRef.current) return;
    if (pendingMoveOpsRef.current.length === 0) return;

    isMoveQueueRunningRef.current = true;

    const runLoop = async () => {
      try {
        while (pendingMoveOpsRef.current.length > 0) {
          const op = pendingMoveOpsRef.current[0];
          if (!op) break;

          if (!mountedRef.current || op.epoch !== moveQueueEpochRef.current) {
            pendingMoveOpsRef.current.shift();
            continue;
          }

          const delegate = favoriteSyncRef.current;
          const authUser = resolveSignedInUser(delegate);
          const moveBoardFn = delegate?.moveBoard;
          if (!authUser || authUser.toLowerCase() !== op.owner || !moveBoardFn) {
            pendingMoveOpsRef.current.shift();
            if (mountedRef.current && getActivePendingCount() === 0) {
              setFavoriteSyncState(IDLE_FAVORITE_SYNC_STATE);
            }
            continue;
          }

          updateInProgressSyncState('move');

          try {
            const canonical = await moveBoardFn(op.board, op.toIndex);
            if (pendingMoveOpsRef.current[0]?.id === op.id) {
              pendingMoveOpsRef.current.shift();
            }

            if (!mountedRef.current || op.epoch !== moveQueueEpochRef.current) {
              continue;
            }

            const cur = favSliceRef.current!;
            if (
              cur.pttFavorites === null ||
              !cur.pttFavoritesOwner ||
              cur.pttFavoritesOwner.toLowerCase() !== op.owner
            ) {
              markSyncSavedIfIdle('move');
              continue;
            }

            if (Array.isArray(canonical)) {
              const deduped = dedupeCaseInsensitive(canonical);
              const merged = applyPendingToggleOps(
                deduped,
                op.owner,
                pendingFavoriteOpsRef.current,
              );
              if (pendingMoveOpsRef.current.length > 0) {
                const nextOp = pendingMoveOpsRef.current[0];
                if (nextOp && nextOp.epoch === op.epoch && !op.hadToggleAfter) {
                  nextOp.prevOrder = merged;
                }
              }
              if (
                favoriteMutationVersionRef.current === op.version &&
                pendingMoveOpsRef.current.length === 0
              ) {
                commitFavSlice({
                  ...cur,
                  pttFavorites: merged,
                });
              }
            }
            markSyncSavedIfIdle('move');
          } catch (err: unknown) {
            if (pendingMoveOpsRef.current[0]?.id === op.id) {
              pendingMoveOpsRef.current.shift();
            }

            if (!mountedRef.current || op.epoch !== moveQueueEpochRef.current) {
              continue;
            }

            const cur = favSliceRef.current!;
            if (
              cur.pttFavorites !== null &&
              cur.pttFavoritesOwner &&
              cur.pttFavoritesOwner.toLowerCase() === op.owner
            ) {
              const remainingForOwner = pendingMoveOpsRef.current.filter(
                (m) => m.epoch === op.epoch && m.owner === op.owner,
              );

              if (
                favoriteMutationVersionRef.current === op.version &&
                remainingForOwner.length === 0
              ) {
                commitFavSlice({
                  ...cur,
                  pttFavorites: [...op.prevOrder],
                });
              } else if (!op.hadToggleAfter) {
                let replayed = [...op.prevOrder];
                for (const nextOp of remainingForOwner) {
                  nextOp.prevOrder = [...replayed];
                  replayed = applyBoardMove(replayed, nextOp.board, nextOp.toIndex);
                }
                commitFavSlice({
                  ...cur,
                  pttFavorites: replayed,
                });
              } else {
                const restored = applyBoardMove(cur.pttFavorites, op.board, op.fromIndex);
                commitFavSlice({
                  ...cur,
                  pttFavorites: restored,
                });
              }
            }

            const reason = err instanceof Error && err.message ? err.message : '請稍後重試';
            const toastMsg = `同步最愛排序至 PTT 失敗：${reason}`;
            markSyncError('move', toastMsg);
            favoriteSyncRef.current?.onError?.(toastMsg, op.board, 'move');
          }
        }
      } finally {
        isMoveQueueRunningRef.current = false;
        if (mountedRef.current && pendingMoveOpsRef.current.length > 0) {
          pumpMoveQueue();
        }
      }
    };

    void runLoop();
  }, [
    commitFavSlice,
    getActivePendingCount,
    markSyncError,
    markSyncSavedIfIdle,
    updateInProgressSyncState,
  ]);

  // Optimistically reorder favorites with 0ms UI lag. When signed in with synced PTT favorites
  // and a moveBoard delegate, serialize background PTT `(M)移動位置` writes in order, protect
  // in-flight reorders from overlapping syncs, and roll back cleanly on failure.
  const performReorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        !Number.isInteger(fromIndex) ||
        !Number.isInteger(toIndex) ||
        fromIndex === toIndex
      ) {
        return;
      }

      const cur = favSliceRef.current!;
      const usePtt = cur.pttFavorites !== null && cur.pttFavoritesOwner !== null;
      const list = usePtt ? cur.pttFavorites! : cur.favorites;
      if (
        fromIndex < 0 ||
        fromIndex >= list.length ||
        toIndex < 0 ||
        toIndex >= list.length
      ) {
        return;
      }

      const clampedToIndex = Math.max(0, Math.min(list.length - 1, toIndex));
      const prevOrder = [...list];
      const next = [...list];
      const [movedBoard] = next.splice(fromIndex, 1);
      next.splice(clampedToIndex, 0, movedBoard);

      if (!usePtt) {
        commitFavSlice({
          ...cur,
          favorites: next,
        });
        return;
      }

      commitFavSlice({
        ...cur,
        pttFavorites: next,
      });

      const delegate = favoriteSyncRef.current;
      const authUser = resolveSignedInUser(delegate);
      const ownerLower = cur.pttFavoritesOwner!.toLowerCase();
      if (!authUser || authUser.toLowerCase() !== ownerLower || !delegate?.moveBoard) {
        return;
      }

      const version = ++favoriteMutationVersionRef.current;
      const id = ++moveOpIdRef.current;
      pendingMoveOpsRef.current.push({
        id,
        epoch: moveQueueEpochRef.current,
        owner: ownerLower,
        board: movedBoard,
        fromIndex,
        toIndex: clampedToIndex,
        version,
        prevOrder,
        hadToggleAfter: false,
      });
      updateInProgressSyncState('move');
      pumpMoveQueue();
    },
    [commitFavSlice, pumpMoveQueue, updateInProgressSyncState],
  );

  const reorderFavorite = useCallback(
    (fromIndex: number, toIndex: number) => {
      performReorder(fromIndex, toIndex);
    },
    [performReorder],
  );

  const moveFavoriteToTop = useCallback(
    (board: string) => {
      const lower = board.trim().toLowerCase();
      if (!lower) return;
      const cur = favSliceRef.current!;
      const usePtt = cur.pttFavorites !== null && cur.pttFavoritesOwner !== null;
      const list = usePtt ? cur.pttFavorites! : cur.favorites;
      const idx = list.findIndex((b) => b.toLowerCase() === lower);
      if (idx <= 0) return;
      performReorder(idx, 0);
    },
    [performReorder],
  );

  const moveFavorite = useCallback(
    (board: string, direction: -1 | 1) => {
      const lower = board.trim().toLowerCase();
      if (!lower) return;
      const cur = favSliceRef.current!;
      const usePtt = cur.pttFavorites !== null && cur.pttFavoritesOwner !== null;
      const list = usePtt ? cur.pttFavorites! : cur.favorites;
      const idx = list.findIndex((b) => b.toLowerCase() === lower);
      if (idx < 0) return;
      const target = idx + direction;
      if (target < 0 || target >= list.length) return;
      performReorder(idx, target);
    },
    [performReorder],
  );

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
      favoriteSyncState,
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
      favoriteSyncState,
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
