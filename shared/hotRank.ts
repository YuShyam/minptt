import type { ArticleSummary, BoardInfo, HotArticleItem, HotArticlesMode } from './types.js';
import { isValidBoardName } from './aid.js';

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
    case 'burst':
      return 'recommend:100';
    case 'favorites':
      return 'recommend:10';
    case 'all':
    default:
      return 'recommend:30';
  }
}

/**
 * Select which PTT boards to scan for a given hot-articles mode.
 * Deduplicates case-insensitively and preserves original board casing.
 */
export function selectHotScanBoards(params: {
  mode: HotArticlesMode;
  hotBoards?: BoardInfo[];
  favorites?: string[];
  maxBoards?: number;
}): string[] {
  const { mode, hotBoards = [], favorites = [] } = params;
  const maxBoards = params.maxBoards ?? (mode === 'favorites' ? 20 : 16);

  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || !isValidBoardName(trimmed)) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  };

  if (mode === 'favorites') {
    for (const fav of favorites) {
      if (result.length >= maxBoards) break;
      pushUnique(fav);
    }
    return result;
  }

  const hotNames = hotBoards.length > 0 ? hotBoards.map((b) => b.name) : DEFAULT_HOT_SCAN_BOARDS;
  for (const name of hotNames) {
    if (result.length >= maxBoards) break;
    pushUnique(name);
  }

  // In burst mode, also include up to 4 extra favorite boards if slots remain
  if (mode === 'burst' && favorites.length > 0) {
    const cap = Math.max(maxBoards, 20);
    for (const fav of favorites) {
      if (result.length >= cap) break;
      pushUnique(fav);
    }
  }

  return result;
}

export interface RankHotArticlesOptions {
  mode?: HotArticlesMode;
  nowSec?: number;
  maxAgeHours?: number;
  limit?: number;
  /** Per-board diminishing multiplier (e.g. 0.86) so one busy board cannot flood top ranks */
  diversityDecay?: number;
  /** Optional map of lowercase board name -> online user count */
  boardNuserMap?: Map<string, number>;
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
  const defaultMaxAge = mode === 'all' ? 36 : 72;
  const maxAgeHours = options.maxAgeHours ?? defaultMaxAge;
  const limit = options.limit ?? 80;
  const diversityDecay = options.diversityDecay ?? (mode === 'favorites' ? 0.9 : 0.86);
  const boardNuserMap = options.boardNuserMap;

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
    if (mode === 'burst' && art.pushRaw !== '爆' && art.pushScore < 100) continue;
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
    const gravity = mode === 'burst' ? 1.2 : 1.35;
    const baseScore = pushWeight / Math.pow(ageHours + 2.0, gravity);
    const boardNuser = boardNuserMap?.get(art.board.toLowerCase());

    allValid.push({
      article: art,
      createdAt,
      ageHours,
      baseScore,
      ...(boardNuser !== undefined ? { boardNuser } : {}),
    });
  }

  // Primary window filter; gracefully fall back to older items if a quiet favorite list has < 10 recent hits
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

  return ranked.slice(0, limit);
}
