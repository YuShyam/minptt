import { describe, expect, it } from 'vitest';
import type { ArticleSummary, BoardInfo } from './types';
import {
  extractArticleTimestamp,
  formatRelativeAge,
  getHotSearchQuery,
  rankHotArticles,
  selectHotScanBoards,
} from './hotRank';

function makeArticle(overrides: Partial<ArticleSummary> = {}): ArticleSummary {
  return {
    id: 'M.1798280000.A.123',
    board: 'Stock',
    title: '[新聞] 測試標題',
    category: '新聞',
    cleanTitle: '測試標題',
    isReply: false,
    author: 'tester',
    date: '12/26',
    pushRaw: '50',
    pushScore: 50,
    url: 'https://www.ptt.cc/bbs/Stock/M.1798280000.A.123.html',
    aid: '#1dL0004Z',
    isPinned: false,
    isDeleted: false,
    ...overrides,
  };
}

describe('hotRank helpers', () => {
  it('extracts Unix timestamp from valid PTT article IDs', () => {
    expect(extractArticleTimestamp('M.1798289938.A.0B7')).toBe(1798289938);
    expect(extractArticleTimestamp('deleted-0-0')).toBeNull();
    expect(extractArticleTimestamp('M.123.A.000')).toBeNull();
  });

  it('formats relative age cleanly', () => {
    const now = 1798290000;
    expect(formatRelativeAge(now - 20, now)).toBe('剛剛');
    expect(formatRelativeAge(now - 900, now)).toBe('15 分鐘前');
    expect(formatRelativeAge(now - 7200, now)).toBe('2 小時前');
    expect(formatRelativeAge(now - 86400 * 3, now)).toBe('3 天前');
  });

  it('maps modes to expected native PTT recommend queries', () => {
    expect(getHotSearchQuery('all')).toBe('recommend:30');
    expect(getHotSearchQuery('favorites')).toBe('recommend:10');
    expect(getHotSearchQuery('burst')).toBe('recommend:100');
  });

  it('selects deduplicated boards per mode', () => {
    const hotBoards: BoardInfo[] = [
      { name: 'Gossiping', nuser: 9000, nuserRaw: '9000', className: '綜合', title: '' },
      { name: 'C_Chat', nuser: 5000, nuserRaw: '5000', className: '閒談', title: '' },
      { name: 'Stock', nuser: 4000, nuserRaw: '4000', className: '學術', title: '' },
    ];
    expect(selectHotScanBoards({ mode: 'all', hotBoards, maxBoards: 2 })).toEqual([
      'Gossiping',
      'C_Chat',
    ]);
    expect(
      selectHotScanBoards({
        mode: 'favorites',
        hotBoards,
        favorites: ['Stock', 'stock', 'iOS', 'bad/name'],
      }),
    ).toEqual(['Stock', 'iOS']);
    expect(
      selectHotScanBoards({
        mode: 'burst',
        hotBoards,
        favorites: ['Stock', 'Coffee'],
        maxBoards: 2,
      }),
    ).toEqual(['Gossiping', 'C_Chat', 'Stock', 'Coffee']);
  });
});

describe('rankHotArticles', () => {
  const nowSec = 1798290000;

  it('ranks recent high-push articles above older ones and filters deleted/pinned', () => {
    const recentBurst = makeArticle({
      id: `M.${nowSec - 1800}.A.AAA`, // 0.5h ago
      board: 'C_Chat',
      pushRaw: '爆',
      pushScore: 100,
    });
    const oldBurst = makeArticle({
      id: `M.${nowSec - 3600 * 18}.A.BBB`, // 18h ago
      board: 'Stock',
      pushRaw: '爆',
      pushScore: 100,
    });
    const deleted = makeArticle({
      id: `M.${nowSec - 600}.A.CCC`,
      isDeleted: true,
    });
    const pinned = makeArticle({
      id: `M.${nowSec - 600}.A.DDD`,
      isPinned: true,
    });

    const ranked = rankHotArticles([oldBurst, deleted, pinned, recentBurst], {
      mode: 'all',
      nowSec,
    });

    expect(ranked).toHaveLength(2);
    expect(ranked[0].id).toBe(recentBurst.id);
    expect(ranked[1].id).toBe(oldBurst.id);
    expect(ranked[0].hotScore).toBeGreaterThan(ranked[1].hotScore);
  });

  it('applies per-board diversity decay so one busy board cannot monopolize top spots', () => {
    const candidates = [
      makeArticle({ id: `M.${nowSec - 3600}.A.001`, board: 'C_Chat', pushRaw: '95', pushScore: 95 }),
      makeArticle({ id: `M.${nowSec - 3600}.A.002`, board: 'C_Chat', pushRaw: '94', pushScore: 94 }),
      makeArticle({ id: `M.${nowSec - 3600}.A.003`, board: 'C_Chat', pushRaw: '93', pushScore: 93 }),
      makeArticle({ id: `M.${nowSec - 3600}.A.004`, board: 'Stock', pushRaw: '90', pushScore: 90 }),
    ];

    const ranked = rankHotArticles(candidates, { mode: 'all', nowSec, diversityDecay: 0.85 });
    expect(ranked[0].board).toBe('C_Chat');
    expect(ranked[1].board).toBe('Stock'); // boosted ahead of 2nd C_Chat article (94 * 0.85 = 79.9 < 90)
  });

  it('enforces burst-only filtering in burst mode and deduplicates identical board:id', () => {
    const burst = makeArticle({
      id: `M.${nowSec - 3600}.A.111`,
      board: 'NBA',
      pushRaw: '爆',
      pushScore: 100,
    });
    const nonBurst = makeArticle({
      id: `M.${nowSec - 1200}.A.222`,
      board: 'NBA',
      pushRaw: '75',
      pushScore: 75,
    });

    const ranked = rankHotArticles([burst, burst, nonBurst], { mode: 'burst', nowSec });
    expect(ranked).toHaveLength(1);
    expect(ranked[0].id).toBe(burst.id);
  });

  it('falls back gracefully to older articles when a quiet favorites list has few recent hits', () => {
    const fiveDaysAgo = makeArticle({
      id: `M.${nowSec - 86400 * 5}.A.555`,
      board: 'Coffee',
      pushRaw: '25',
      pushScore: 25,
    });

    const ranked = rankHotArticles([fiveDaysAgo], { mode: 'favorites', nowSec, maxAgeHours: 48 });
    expect(ranked).toHaveLength(1);
    expect(ranked[0].board).toBe('Coffee');
  });
});
