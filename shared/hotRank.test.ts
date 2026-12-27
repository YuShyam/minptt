import { describe, expect, it } from 'vitest';
import type { ArticleSummary, BoardInfo } from './types';
import {
  extractArticleTimestamp,
  formatRelativeAge,
  getBoardHotSearchQuery,
  getHotSearchQuery,
  prioritizeFavoriteBoards,
  rankHotArticles,
  selectHotScanBoards,
  selectUnifiedHotScanBoards,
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

  it('deduplicates identical board:id articles cleanly', () => {
    const burst = makeArticle({
      id: `M.${nowSec - 3600}.A.111`,
      board: 'NBA',
      pushRaw: '爆',
      pushScore: 100,
    });
    const ranked = rankHotArticles([burst, burst], { mode: 'all', nowSec });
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

  it('retains mid-sized favorite boards inside the unified pool even when mega boards dominate top ranks', () => {
    const megaArticles = Array.from({ length: 260 }, (_, i) =>
      makeArticle({
        id: `M.${nowSec - 600 - i * 10}.A.${(0x100 + i).toString(16).toUpperCase().slice(-3)}`,
        board: i % 2 === 0 ? 'Gossiping' : 'C_Chat',
        pushRaw: '爆',
        pushScore: 100,
      }),
    );
    const favMidArticles = Array.from({ length: 6 }, (_, i) =>
      makeArticle({
        id: `M.${nowSec - 3600 * 10 - i * 60}.A.F0${i}`,
        board: 'iOS',
        pushRaw: '15',
        pushScore: 15,
      }),
    );

    const ranked = rankHotArticles([...megaArticles, ...favMidArticles], {
      mode: 'unified',
      nowSec,
      limit: 240,
      favoriteBoards: ['iOS'],
    });

    const iosItems = ranked.filter((a) => a.board === 'iOS');
    expect(iosItems).toHaveLength(6);
    expect(ranked[0].pushScore).toBe(100);
  });

  it('prioritizes favorites by live nuser desc and adapts search threshold per board traffic', () => {
    const hotBoards: BoardInfo[] = [
      { name: 'Gossiping', nuser: 10000, nuserRaw: '10000', className: '綜合', title: '' },
      { name: 'Stock', nuser: 4500, nuserRaw: '4500', className: '學術', title: '' },
      { name: 'iOS', nuser: 600, nuserRaw: '600', className: '資訊', title: '' },
    ];
    expect(prioritizeFavoriteBoards(['Quiet1', 'iOS', 'Quiet2', 'Stock', 'Gossiping'], hotBoards)).toEqual([
      'Gossiping',
      'Stock',
      'iOS',
      'Quiet1',
      'Quiet2',
    ]);
    expect(
      selectUnifiedHotScanBoards({
        hotBoards,
        favorites: ['Quiet1', 'iOS', 'Stock'],
        maxGlobalBoards: 2,
        maxFavoriteBoards: 3,
        maxTotalBoards: 5,
      }),
    ).toEqual(['Stock', 'iOS', 'Quiet1', 'Gossiping']);

    // Batch-1 priority: top 6 live-nuser favorites come first even when disjoint from global top boards
    const manyHot: BoardInfo[] = [
      { name: 'Gossiping', nuser: 12000, nuserRaw: '12000', className: '綜合', title: '' },
      { name: 'C_Chat', nuser: 7000, nuserRaw: '7000', className: '閒談', title: '' },
      { name: 'HatePolitics', nuser: 4000, nuserRaw: '4000', className: '政治', title: '' },
      { name: 'iOS', nuser: 900, nuserRaw: '900', className: '資訊', title: '' },
      { name: 'Japan_Travel', nuser: 850, nuserRaw: '850', className: '旅遊', title: '' },
      { name: 'MacShop', nuser: 600, nuserRaw: '600', className: '買賣', title: '' },
      { name: 'Soft_Job', nuser: 420, nuserRaw: '420', className: '工作', title: '' },
      { name: 'Coffee', nuser: 200, nuserRaw: '200', className: '飲食', title: '' },
      { name: 'Audio', nuser: 150, nuserRaw: '150', className: '視聽', title: '' },
    ];
    const batchOrder = selectUnifiedHotScanBoards({
      hotBoards: manyHot,
      favorites: ['Audio', 'Coffee', 'Soft_Job', 'MacShop', 'Japan_Travel', 'iOS'],
      maxGlobalBoards: 3,
      maxFavoriteBoards: 6,
      maxTotalBoards: 9,
    });
    expect(batchOrder.slice(0, 6)).toEqual([
      'iOS',
      'Japan_Travel',
      'MacShop',
      'Soft_Job',
      'Coffee',
      'Audio',
    ]);
    expect(batchOrder.slice(6)).toEqual(['Gossiping', 'C_Chat', 'HatePolitics']);

    const nuserMap = new Map(hotBoards.map((b) => [b.name.toLowerCase(), b.nuser]));
    expect(getBoardHotSearchQuery('Gossiping', nuserMap, true)).toBe('recommend:30');
    expect(getBoardHotSearchQuery('iOS', nuserMap, true)).toBe('recommend:10');
    expect(getBoardHotSearchQuery('Quiet1', nuserMap, true)).toBe('recommend:5');
  });
});
