import { describe, expect, it } from 'vitest';
import type { ArticleSummary } from '../shared/types';
import {
  applyRecentlyDeletedSummaries,
  RECENTLY_DELETED_TTL_MS,
  RECENTLY_EDITED_TTL_MS,
  type RecentlyDeletedEntry,
} from './App';

function makeSummary(overrides: Partial<ArticleSummary> = {}): ArticleSummary {
  return {
    id: 'M.1798265200.A.111',
    board: 'Test',
    title: '[測試] 測試發文',
    category: '測試',
    cleanTitle: '測試發文',
    isReply: false,
    author: 'Gorilla1234',
    date: '12/27',
    pushRaw: '12',
    pushScore: 12,
    url: 'https://www.ptt.cc/bbs/Test/M.1798265200.A.111.html',
    aid: '#1bcdefgh',
    isPinned: false,
    isDeleted: false,
    ...overrides,
  };
}

describe('applyRecentlyDeletedSummaries', () => {
  it('uses a 15-minute TTL matching RECENTLY_EDITED_TTL_MS', () => {
    expect(RECENTLY_DELETED_TTL_MS).toBe(15 * 60_000);
    expect(RECENTLY_DELETED_TTL_MS).toBe(RECENTLY_EDITED_TTL_MS);
  });

  it('transforms a deleted item in-place into a PTT tombstone on a regular board', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.111', { deletedAt, author: 'Gorilla1234' }],
    ]);
    const list: ArticleSummary[] = [
      makeSummary({ id: 'M.1798265300.A.222', title: '[討論] 另一篇', author: 'otheruser' }),
      makeSummary({
        id: 'M.1798265200.A.111',
        board: 'Test',
        title: 'Re: [測試] 測試發文',
        category: '測試',
        cleanTitle: '測試發文',
        isReply: true,
        author: 'Gorilla1234',
        pushRaw: '爆',
        pushScore: 100,
      }),
    ];

    const result = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 5_000,
    });

    expect(result).toHaveLength(2);
    expect(result[0]).toBe(list[0]);
    expect(result[1]).toEqual({
      ...list[1],
      aid: null,
      title: '(本文已被刪除) [Gorilla1234]',
      cleanTitle: '(本文已被刪除) [Gorilla1234]',
      category: null,
      isReply: false,
      author: '-',
      pushRaw: '',
      pushScore: 0,
      isDeleted: true,
      url: '',
    });
  });

  it('falls back to item author or generic tombstone when entry author is empty', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1.A.1', { deletedAt, author: '' }],
      ['test:M.2.A.2', { deletedAt, author: '' }],
    ]);
    const list: ArticleSummary[] = [
      makeSummary({ id: 'M.1.A.1', author: 'FallbackUser' }),
      makeSummary({ id: 'M.2.A.2', author: '-' }),
    ];

    const result = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 1_000,
    });

    expect(result[0].title).toBe('(本文已被刪除) [FallbackUser]');
    expect(result[0].isDeleted).toBe(true);
    expect(result[1].title).toBe('(本文已被刪除)');
    expect(result[1].isDeleted).toBe(true);
  });

  it('survives stale HTTP board refreshes across the 15-minute window and does not duplicate once PTT returns a real deleted-0-0 row', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.111', { deletedAt, author: 'Gorilla1234' }],
    ]);

    // 14 minutes later, www.ptt.cc CDN still serves the stale pre-delete row
    const staleRefresh = [makeSummary({ id: 'M.1798265200.A.111', author: 'Gorilla1234' })];
    const afterStaleRefresh = applyRecentlyDeletedSummaries(staleRefresh, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 14 * 60_000,
    });
    expect(afterStaleRefresh).toHaveLength(1);
    expect(afterStaleRefresh[0].title).toBe('(本文已被刪除) [Gorilla1234]');
    expect(afterStaleRefresh[0].isDeleted).toBe(true);

    // Re-applying to an already transformed tombstone is a no-op
    const idempotent = applyRecentlyDeletedSummaries(afterStaleRefresh, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 14 * 60_000 + 500,
    });
    expect(idempotent).toBe(afterStaleRefresh);

    // Once www.ptt.cc CDN catches up, it replaces the item with a real `deleted-0-0` row
    const freshCdnList: ArticleSummary[] = [
      makeSummary({
        id: 'deleted-0-0',
        title: '(本文已被刪除) [Gorilla1234]',
        cleanTitle: '(本文已被刪除) [Gorilla1234]',
        category: null,
        isReply: false,
        author: '-',
        pushRaw: '',
        pushScore: 0,
        aid: null,
        url: '',
        isDeleted: true,
      }),
    ];
    const afterCdnCatchesUp = applyRecentlyDeletedSummaries(freshCdnList, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 14 * 60_000 + 1_000,
    });
    expect(afterCdnCatchesUp).toBe(freshCdnList);
    expect(afterCdnCatchesUp).toHaveLength(1);
    expect(afterCdnCatchesUp[0].id).toBe('deleted-0-0');
  });

  it('removes deleted items cleanly from Hot Feed instead of showing tombstones', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.111', { deletedAt, author: 'Gorilla1234' }],
    ]);
    const hotList: ArticleSummary[] = [
      makeSummary({ id: 'M.1798265200.A.111', board: 'Test' }),
      makeSummary({ id: 'M.1798265300.A.222', board: 'NBA', title: '[Live] 熱門文章' }),
    ];

    const result = applyRecentlyDeletedSummaries(hotList, deletedMap, {
      isHotFeed: true,
      now: deletedAt + 10_000,
    });

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('M.1798265300.A.222');
    expect(result.some((a) => a.isDeleted)).toBe(false);
  });

  it('ignores expired entries past the 15-minute TTL on both regular boards and Hot Feed', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.111', { deletedAt, author: 'Gorilla1234' }],
    ]);
    const list: ArticleSummary[] = [makeSummary({ id: 'M.1798265200.A.111', board: 'Test' })];

    // Exactly at TTL boundary: still active
    const atBoundary = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: false,
      now: deletedAt + RECENTLY_DELETED_TTL_MS,
    });
    expect(atBoundary[0].isDeleted).toBe(true);

    // 1ms past TTL: expired, item is untouched on both regular board and Hot Feed
    const afterExpiryBoard = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: false,
      now: deletedAt + RECENTLY_DELETED_TTL_MS + 1,
    });
    expect(afterExpiryBoard).toBe(list);
    expect(afterExpiryBoard[0].isDeleted).toBe(false);

    const afterExpiryHot = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: true,
      now: deletedAt + RECENTLY_DELETED_TTL_MS + 1,
    });
    expect(afterExpiryHot).toBe(list);
    expect(afterExpiryHot).toHaveLength(1);
  });
});
