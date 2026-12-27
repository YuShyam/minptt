import type { ArticleSummary, BoardInfo, HotArticleItem, HotArticlesMode } from './types.js';
import { isValidBoardName } from './aid.js';

export type HotScanMode = HotArticlesMode | 'unified';

export const DEFAULT_HOT_SCAN_BOARDS = [
  'Gossiping',
  'C_Chat',
  'Stock',
  'NBA',
  'Baseball',
  'Lifeismoney',
  'HatePolitics',
  'BaseballXXXX',
  'movie',
  'LoL',
  'PC_Shopping',
  'MobileComm',
  'Tech_Job',
  'Beauty',
  'car',
  'WomenTalk',
];

const MEGA_FALLBACK_BOARDS = new Set([
  'gossiping',
  'c_chat',
  'stock',
  'nba',
  'baseball',
  'hatepolitics',
  'baseballxxxx',
]);

const DEFAULT_HOT_RANK_INDEX = new Map(
  DEFAULT_HOT_SCAN_BOARDS.map((name, idx) => [name.toLowerCase(), idx]),
);

const ARTICLE_TS_REGEX = /^M\.(\d{9,12})\.A\.[0-9A-Za-z]+$/;

/**
 * Extract the Unix epoch timestamp (in seconds) embedded in a PTT article ID
 * (format: M.<unix_seconds>.A.<hex>). Returns null for deleted or invalid IDs.
 */
export function extractArticleTimestamp(articleId: string): number | null {
  const m = ARTICLE_TS_REGEX.exec(articleId.trim());
  if (!m) return null;
  const ts = parseInt(m[1], 10);
  if (!Number.isFinite(ts) || ts < 1_000_000_000) return null;
  return ts;
}

/**
 * Human-readable relative age label for hot article rows.
 */
export function formatRelativeAge(
  createdAtSec: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const diffSec = Math.max(0, nowSec - createdAtSec);
  if (diffSec < 60) return '剛剛';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小時前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} 天前`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths} 個月前`;
}

/**
 * Query string used with PTT native `/bbs/<board>/search?q=...` for each hot mode.
 */
export function getHotSearchQuery(mode: HotArticlesMode): string {
  switch (mode) {
    case 'favorites':
      return 'recommend:10';
    case 'all':
    default:
      return 'recommend:30';
  }
}

/**
 * Adaptive per-board PTT search query based on live online traffic (`nuser`):
 * - Mega boards (nuser >= 2000): `recommend:30` so fast boards cover hours of high-push bursts
 *   instead of filling page 1 with 10-push posts from the last 15 minutes.
 * - Mid-sized active boards (300 <= nuser < 2000): `recommend:10` so boards like
 *   Lifeismoney / PC_Shopping / MobileComm / iOS surface rich daily discussions.
 * - Quieter / unlisted favorite boards (nuser < 300): `recommend:5` so smaller favorite
 *   communities aren't starved out of the Hot Articles pool.
 */
export function getBoardHotSearchQuery(
  board: string,
  boardNuserMap: Map<string, number>,
  isFavorite = false,
): string {
  const key = board.trim().toLowerCase();
  const nuser = boardNuserMap.get(key);
  if (typeof nuser === 'number' && Number.isFinite(nuser)) {
    if (nuser >= 2000) return 'recommend:30';
    if (nuser >= 300) return 'recommend:10';
    return 'recommend:5';
  }
  if (MEGA_FALLBACK_BOARDS.has(key)) return 'recommend:30';
  return isFavorite ? 'recommend:5' : 'recommend:10';
}

/**
 * Sort a user's favorite boards by live online popularity (`hotBoards` nuser descending)
 * so high-traffic favorites (e.g. Gossiping, Stock, NBA, C_Chat, iOS) later in a 50+ `.fav`
 * list are ALWAYS scanned ahead of quiet/dormant boards near index 0.
 *
 * Preserves original `.fav` ordering as a stable tie-breaker, deduplicates case-insensitively,
 * and filters out invalid board names.
 */
export function prioritizeFavoriteBoards(
  favorites: string[],
  hotBoards: BoardInfo[] = [],
): string[] {
  const nuserMap = new Map<string, number>();
  const canonicalNameMap = new Map<string, string>();
  for (const b of hotBoards) {
    const clean = b.name.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    const prev = nuserMap.get(key);
    if (prev === undefined || b.nuser > prev) {
      nuserMap.set(key, b.nuser);
      canonicalNameMap.set(key, clean);
    }
  }

  const seen = new Set<string>();
  const entries: Array<{
    name: string;
    nuser: number;
    defaultRank: number;
    origIdx: number;
  }> = [];

  for (let i = 0; i < favorites.length; i++) {
    const trimmed = favorites[i]?.trim();
    if (!trimmed || !isValidBoardName(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const nuser = nuserMap.has(key) ? nuserMap.get(key)! : -1;
    const defaultRank = DEFAULT_HOT_RANK_INDEX.get(key) ?? Number.POSITIVE_INFINITY;
    entries.push({
      name: canonicalNameMap.get(key) ?? trimmed,
      nuser,
      defaultRank,
      origIdx: i,
    });
  }

  const hasLivePopularity = nuserMap.size > 0;
  entries.sort((a, b) => {
    if (a.nuser !== b.nuser) return b.nuser - a.nuser;
    if (!hasLivePopularity && a.defaultRank !== b.defaultRank) {
      return a.defaultRank - b.defaultRank;
    }
    return a.origIdx - b.origIdx;
  });

  return entries.map((e) => e.name);
}

export interface UnifiedHotScanBoardsParams {
  hotBoards?: BoardInfo[];
  favorites?: string[];
  maxGlobalBoards?: number;
  maxFavoriteBoards?: number;
  maxTotalBoards?: number;
}

/**
 * Build ONE unified, deduplicated scan list combining:
 * - User's top active favorite boards sorted by live `hotBoards` online count descending (default top 18), AND
 * - Top global hot boards (default top 16 by live online count)
 *
 * Places the user's top 6 live-traffic favorite boards at the very front so batch 1 immediately
 * fills the default「我的最愛」landing screen on cold start, then interleaves global hot boards
 * and remaining favorites cleanly up to `maxTotalBoards` (default 32).
 */
export function selectUnifiedHotScanBoards(params: UnifiedHotScanBoardsParams): string[] {
  const {
    hotBoards = [],
    favorites = [],
    maxGlobalBoards = 16,
    maxFavoriteBoards = 18,
    maxTotalBoards = 32,
  } = params;

  const sortedHotBoards =
    hotBoards.length > 0
      ? [...hotBoards].sort((a, b) => b.nuser - a.nuser)
      : [];

  const globalRaw =
    sortedHotBoards.length > 0
      ? sortedHotBoards.map((b) => b.name)
      : DEFAULT_HOT_SCAN_BOARDS;

  const globalList: string[] = [];
  const globalSeen = new Set<string>();
  for (const name of globalRaw) {
    if (globalList.length >= maxGlobalBoards) break;
    const trimmed = name.trim();
    if (!trimmed || !isValidBoardName(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (globalSeen.has(key)) continue;
    globalSeen.add(key);
    globalList.push(trimmed);
  }

  const favoriteList = prioritizeFavoriteBoards(favorites, sortedHotBoards).slice(
    0,
    maxFavoriteBoards,
  );

  const seen = new Set<string>();
  const result: string[] = [];
  const pushUnique = (name: string) => {
    if (result.length >= maxTotalBoards) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(name);
  };

  // Batch-1 priority: front-load top 6 live-popularity favorite boards so the default
  //「我的最愛」view populates on the very first parallel batch.
  const batch1FavCount = Math.min(6, favoriteList.length);
  for (let i = 0; i < batch1FavCount && result.length < maxTotalBoards; i++) {
    pushUnique(favoriteList[i]);
  }

  const remainingFavorites = favoriteList.slice(batch1FavCount);
  const maxLen = Math.max(globalList.length, remainingFavorites.length);
  for (let i = 0; i < maxLen && result.length < maxTotalBoards; i++) {
    if (i < globalList.length) pushUnique(globalList[i]);
    if (i < remainingFavorites.length) pushUnique(remainingFavorites[i]);
  }

  return result;
}

/**
 * Determine which top active favorite boards are missing from an existing hot scan
 * (e.g. right after PTT favorites finish auto-syncing on login).
 */
export function getMissingActiveFavoriteBoards(params: {
  favorites: string[];
  hotBoards?: BoardInfo[];
  scannedBoards?: string[];
  skippedOver18Boards?: string[];
  maxFavoriteBoards?: number;
}): string[] {
  const {
    favorites,
    hotBoards = [],
    scannedBoards = [],
    skippedOver18Boards = [],
    maxFavoriteBoards = 18,
  } = params;

  const covered = new Set<string>();
  for (const b of scannedBoards) covered.add(b.trim().toLowerCase());
  for (const b of skippedOver18Boards) covered.add(b.trim().toLowerCase());

  const topFavorites = prioritizeFavoriteBoards(favorites, hotBoards).slice(0, maxFavoriteBoards);
  return topFavorites.filter((b) => !covered.has(b.toLowerCase()));
}

/**
 * Select which PTT boards to scan for a given hot-articles mode.
 * Deduplicates case-insensitively and prioritizes favorites by live online user count.
 */
export function selectHotScanBoards(params: {
  mode: HotScanMode;
  hotBoards?: BoardInfo[];
  favorites?: string[];
  maxBoards?: number;
  maxGlobalBoards?: number;
  maxFavoriteBoards?: number;
}): string[] {
  const { mode, hotBoards = [], favorites = [] } = params;

  if (mode === 'unified') {
    return selectUnifiedHotScanBoards({
      hotBoards,
      favorites,
      maxGlobalBoards: params.maxGlobalBoards ?? 16,
      maxFavoriteBoards: params.maxFavoriteBoards ?? 18,
      maxTotalBoards: params.maxBoards ?? 32,
    });
  }

  const maxBoards = params.maxBoards ?? (mode === 'favorites' ? 20 : 16);

  if (mode === 'favorites') {
    return prioritizeFavoriteBoards(favorites, hotBoards).slice(0, maxBoards);
  }

  const seen = new Set<string>();
  const result: string[] = [];
  const hotNames =
    hotBoards.length > 0
      ? [...hotBoards].sort((a, b) => b.nuser - a.nuser).map((b) => b.name)
      : DEFAULT_HOT_SCAN_BOARDS;

  for (const name of hotNames) {
    if (result.length >= maxBoards) break;
    const trimmed = name.trim();
    if (!trimmed || !isValidBoardName(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  return result;
}

export interface RankHotArticlesOptions {
  mode?: HotScanMode;
  nowSec?: number;
  maxAgeHours?: number;
  limit?: number;
  /** Per-board diminishing multiplier (e.g. 0.86) so one busy board cannot flood top ranks */
  diversityDecay?: number;
  /** Optional map of lowercase board name -> online user count */
  boardNuserMap?: Map<string, number>;
  /** Ensure each represented board retains at least N items in unified pool */
  minPerBoard?: number;
  /** Optional favorite board list for guaranteed pool representation */
  favoriteBoards?: string[];
  /** Ensure each represented favorite board retains at least N items in unified pool */
  minPerFavoriteBoard?: number;
}

/**
 * Pure client-side hotness ranking for articles aggregated across multiple PTT boards.
 *
 * Uses a time-decayed score derived directly from push count and the Unix timestamp
 * embedded in PTT's `M.<ts>.A.<hex>` filename, followed by greedy per-board diversity
 * decay so high-volume boards (e.g. C_Chat / Gossiping) do not monopolize every top slot.
 */
export function rankHotArticles(
  candidates: ArticleSummary[],
  options: RankHotArticlesOptions = {},
): HotArticleItem[] {
  const mode = options.mode ?? 'all';
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const maxAgeHours = options.maxAgeHours ?? 72;
  const limit = options.limit ?? (mode === 'unified' ? 240 : 120);
  const diversityDecay = options.diversityDecay ?? (mode === 'favorites' ? 0.9 : 0.86);
  const boardNuserMap = options.boardNuserMap;
  const minPerBoard = options.minPerBoard ?? (mode === 'unified' ? 4 : 0);
  const minPerFavoriteBoard = options.minPerFavoriteBoard ?? (mode === 'unified' ? 8 : 0);
  const favSet = new Set(
    (options.favoriteBoards ?? []).map((b) => b.trim().toLowerCase()).filter(Boolean),
  );

  const seen = new Set<string>();
  interface ScoredCandidate {
    article: ArticleSummary;
    createdAt: number;
    ageHours: number;
    baseScore: number;
    boardNuser?: number;
  }

  const allValid: ScoredCandidate[] = [];

  for (const art of candidates) {
    if (art.isDeleted || art.isPinned) continue;
    if (art.pushScore <= 0 && art.pushRaw !== '爆') continue;

    const createdAt = extractArticleTimestamp(art.id);
    if (createdAt === null) continue;
    // Ignore bogus far-future timestamps (> 10 min ahead)
    if (createdAt > nowSec + 600) continue;

    const dedupeKey = `${art.board.toLowerCase()}:${art.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const ageHours = Math.max(0.2, (nowSec - createdAt) / 3600);
    const isBurst = art.pushRaw === '爆' || art.pushScore >= 100;
    const pushWeight = isBurst ? 125 : Math.max(1, art.pushScore);
    const baseScore = pushWeight / Math.pow(ageHours + 2.0, 1.35);
    const boardNuser = boardNuserMap?.get(art.board.toLowerCase());

    allValid.push({
      article: art,
      createdAt,
      ageHours,
      baseScore,
      ...(boardNuser !== undefined ? { boardNuser } : {}),
    });
  }

  // Primary window filter; gracefully fall back to older items if a quiet list has < 10 recent hits
  let pool = allValid.filter((c) => c.ageHours <= maxAgeHours);
  if (pool.length < 10 && allValid.length > pool.length) {
    const extended = allValid.filter((c) => c.ageHours <= Math.max(maxAgeHours, 168));
    pool = extended.length >= 10 ? extended : allValid;
  }

  // Sort by raw baseScore first so the strongest article per board keeps 1.0x weight
  pool.sort((a, b) => {
    if (b.baseScore !== a.baseScore) return b.baseScore - a.baseScore;
    return b.createdAt - a.createdAt;
  });

  const boardCounts = new Map<string, number>();
  const ranked: HotArticleItem[] = pool.map((c) => {
    const boardKey = c.article.board.toLowerCase();
    const count = boardCounts.get(boardKey) ?? 0;
    boardCounts.set(boardKey, count + 1);

    const penalty = Math.max(0.38, Math.pow(diversityDecay, count));
    const hotScore = Number((c.baseScore * penalty).toFixed(3));

    return {
      ...c.article,
      createdAt: c.createdAt,
      ageHours: Number(c.ageHours.toFixed(2)),
      hotScore,
      ...(c.boardNuser !== undefined ? { boardNuser: c.boardNuser } : {}),
    };
  });

  ranked.sort((a, b) => {
    if (b.hotScore !== a.hotScore) return b.hotScore - a.hotScore;
    return b.createdAt - a.createdAt;
  });

  if (ranked.length <= limit || (minPerBoard <= 0 && (minPerFavoriteBoard <= 0 || favSet.size === 0))) {
    return ranked.slice(0, limit);
  }

  // Retain top `limit` global items, then ensure mid-sized & favorite boards aren't
  // evicted from the unified pool so switching to "我的最愛" or a single board stays rich.
  const selected = ranked.slice(0, limit);
  const includedCounts = new Map<string, number>();
  for (const item of selected) {
    const key = item.board.toLowerCase();
    includedCounts.set(key, (includedCounts.get(key) ?? 0) + 1);
  }

  const maxExpanded = limit + 160;
  for (let i = limit; i < ranked.length && selected.length < maxExpanded; i++) {
    const item = ranked[i];
    const key = item.board.toLowerCase();
    const quota = favSet.has(key) ? Math.max(minPerBoard, minPerFavoriteBoard) : minPerBoard;
    if (quota <= 0) continue;
    const count = includedCounts.get(key) ?? 0;
    if (count < quota) {
      selected.push(item);
      includedCounts.set(key, count + 1);
    }
  }

  return selected;
}
