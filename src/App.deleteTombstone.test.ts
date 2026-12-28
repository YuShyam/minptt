import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleSummary } from '../shared/types';
import {
  applyRecentlyDeletedSummaries,
  loadRecentlyDeletedMap,
  markOptimisticArticleDeleted,
  persistRecentlyDeletedMap,
  RECENTLY_DELETED_STORAGE_KEY,
  RECENTLY_DELETED_TTL_MS,
  RECENTLY_EDITED_TTL_MS,
  reconcileOptimisticArticles,
  type OptimisticPublishedArticle,
  type RecentlyDeletedEntry,
} from './App';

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

  it('matches articleId case-insensitively on both regular boards and Hot Feed', () => {
    const deletedAt = 1_700_000_000_000;
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.DF0', { deletedAt, author: 'Gorilla1234' }],
      ['test:M.1798265201.A.abc', { deletedAt, author: 'Gorilla1234' }],
    ]);
    const list: ArticleSummary[] = [
      makeSummary({ id: 'M.1798265200.A.df0', board: 'Test' }),
      makeSummary({ id: 'M.1798265201.A.abc', board: 'TEST' }),
      makeSummary({ id: 'M.1798265202.A.999', board: 'Test' }),
    ];

    const boardResult = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: false,
      now: deletedAt + 1_000,
    });
    expect(boardResult[0].isDeleted).toBe(true);
    expect(boardResult[0].title).toBe('(本文已被刪除) [Gorilla1234]');
    expect(boardResult[1].isDeleted).toBe(true);
    expect(boardResult[2].isDeleted).toBe(false);

    const hotResult = applyRecentlyDeletedSummaries(list, deletedMap, {
      isHotFeed: true,
      now: deletedAt + 1_000,
    });
    expect(hotResult.map((a) => a.id)).toEqual(['M.1798265202.A.999']);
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

describe('recently deleted persistence & optimistic tombstone reconciliation', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: mem });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists, normalizes, prunes expired entries, caps to 50 newest entries, and tolerates corrupt storage', () => {
    const now = 1_700_000_000_000;
    const map = new Map<string, RecentlyDeletedEntry>();
    // 1 expired entry + 55 fresh entries (oldest 5 should be trimmed)
    map.set('Test:M.100.A.exp', { deletedAt: now - RECENTLY_DELETED_TTL_MS - 1, author: 'old' });
    for (let i = 1; i <= 55; i++) {
      map.set(`Test:M.${1000 + i}.A.ab${i.toString(16)}`, {
        deletedAt: now - (60 - i) * 1_000,
        author: `user${i}`,
      });
    }

    persistRecentlyDeletedMap(map, now);
    const loaded = loadRecentlyDeletedMap(now);
    expect(loaded.size).toBe(50);
    expect(loaded.has('test:M.100.A.EXP')).toBe(false);
    expect(loaded.has('test:M.1005.A.AB5')).toBe(false);
    expect(loaded.get('test:M.1006.A.AB6')?.author).toBe('user6');
    expect(loaded.get('test:M.1055.A.AB37')?.author).toBe('user55');

    // Past TTL: load drops all entries and persist removes the storage key
    expect(loadRecentlyDeletedMap(now + RECENTLY_DELETED_TTL_MS + 1).size).toBe(0);
    persistRecentlyDeletedMap(loaded, now + RECENTLY_DELETED_TTL_MS + 1);
    expect(window.localStorage.getItem(RECENTLY_DELETED_STORAGE_KEY)).toBeNull();

    // Malformed JSON and invalid values recover cleanly to an empty map
    window.localStorage.setItem(RECENTLY_DELETED_STORAGE_KEY, '{not-json');
    expect(loadRecentlyDeletedMap(now).size).toBe(0);
    window.localStorage.setItem(RECENTLY_DELETED_STORAGE_KEY, JSON.stringify({ bad: 'x', 'a:b': { deletedAt: 'nope' } }));
    expect(loadRecentlyDeletedMap(now).size).toBe(0);
  });

  it('keeps a deleted optimistic post visible across stale loads and deduplicates cleanly against masked stale rows or real deleted-0-0 rows', () => {
    const t0 = 1_700_000_000_000;
    const oldRealTombstone = makeSummary({
      id: 'deleted-0-0',
      title: '(本文已被刪除) [Gorilla1234]',
      cleanTitle: '(本文已被刪除) [Gorilla1234]',
      category: null,
      author: '-',
      pushRaw: '',
      pushScore: 0,
      aid: null,
      url: '',
      isDeleted: true,
    });
    const otherPost = makeSummary({ id: 'M.1798265100.A.111', title: '[閒聊] 其他人', author: 'other' });
    const optSummary = makeSummary({
      id: 'M.1798265200.A.DF0',
      aid: '#1bcdefgh',
      title: '[測試] 剛發的文',
      author: 'Gorilla1234',
    });
    const optimistic: OptimisticPublishedArticle[] = [
      { summary: optSummary, body: '內文', createdAt: t0 },
    ];
    const currentArticles = [optSummary, oldRealTombstone, otherPost];

    const converted = markOptimisticArticleDeleted(
      optimistic,
      currentArticles,
      'Test',
      'M.1798265200.A.df0',
      'Gorilla1234',
      t0 + 2_000,
    );
    expect(converted).toHaveLength(1);
    expect(converted[0].body).toBeUndefined();
    expect(converted[0].priorRealTombstoneCount).toBe(1);
    expect(converted[0].deletedAuthor).toBe('Gorilla1234');
    expect(converted[0].summary).toMatchObject({
      id: 'M.1798265200.A.DF0',
      isDeleted: true,
      title: '(本文已被刪除) [Gorilla1234]',
      author: '-',
      aid: null,
      url: '',
    });

    // 1. Stale loadBoard where www.ptt.cc hasn't listed the post yet (only oldRealTombstone exists)
    const staleMissing = reconcileOptimisticArticles(
      [oldRealTombstone, otherPost],
      converted,
      'Test',
      t0 + 4_000,
    );
    expect(staleMissing.remainingOptimistic).toHaveLength(1);
    expect(staleMissing.mergedArticles.map((a) => a.id)).toEqual([
      'M.1798265200.A.DF0',
      'deleted-0-0',
      'M.1798265100.A.111',
    ]);
    expect(staleMissing.mergedArticles[0].isDeleted).toBe(true);

    // 2. Stale loadBoard returns the pre-delete alive row (mixed-case ID), masked by applyRecentlyDeletedSummaries
    const deletedMap = new Map<string, RecentlyDeletedEntry>([
      ['test:M.1798265200.A.DF0', { deletedAt: t0 + 2_000, author: 'Gorilla1234' }],
    ]);
    const maskedAlive = applyRecentlyDeletedSummaries(
      [makeSummary({ id: 'M.1798265200.A.df0', author: 'Gorilla1234' }), oldRealTombstone, otherPost],
      deletedMap,
      { isHotFeed: false, now: t0 + 5_000 },
    );
    const afterMasked = reconcileOptimisticArticles(
      maskedAlive,
      staleMissing.remainingOptimistic,
      'Test',
      t0 + 5_000,
    );
    expect(afterMasked.remainingOptimistic).toHaveLength(0);
    expect(afterMasked.mergedArticles).toHaveLength(3);
    expect(afterMasked.mergedArticles[0].isDeleted).toBe(true);

    // 3. Alternatively, www.ptt.cc jumps straight to a 2nd real tombstone (exceeds priorRealTombstoneCount=1)
    const newRealTombstone = makeSummary({
      ...oldRealTombstone,
      id: 'deleted-0-1',
    });
    const afterNewTombstone = reconcileOptimisticArticles(
      [newRealTombstone, oldRealTombstone, otherPost],
      staleMissing.remainingOptimistic,
      'Test',
      t0 + 6_000,
    );
    expect(afterNewTombstone.remainingOptimistic).toHaveLength(0);
    expect(afterNewTombstone.mergedArticles.map((a) => a.id)).toEqual([
      'deleted-0-1',
      'deleted-0-0',
      'M.1798265100.A.111',
    ]);

    // 4. Expires cleanly past OPTIMISTIC_ARTICLE_TTL_MS (120_000ms)
    const afterTtl = reconcileOptimisticArticles(
      [oldRealTombstone, otherPost],
      staleMissing.remainingOptimistic,
      'Test',
      t0 + 2_000 + 120_001,
    );
    expect(afterTtl.remainingOptimistic).toHaveLength(0);
    expect(afterTtl.mergedArticles.map((a) => a.id)).toEqual(['deleted-0-0', 'M.1798265100.A.111']);
  });

  it('matches exact-ID masked rows before tombstone-count slots when two optimistic posts are deleted', () => {
    const t0 = 1_700_000_000_000;
    const post1 = makeSummary({ id: 'M.1798265201.A.001', author: 'Gorilla1234' });
    const post2 = makeSummary({ id: 'M.1798265202.A.002', author: 'Gorilla1234' });
    let opt: OptimisticPublishedArticle[] = [
      { summary: post1, createdAt: t0 },
      { summary: post2, createdAt: t0 },
    ];
    opt = markOptimisticArticleDeleted(opt, [post1, post2], 'Test', post1.id, 'Gorilla1234', t0 + 100);
    opt = markOptimisticArticleDeleted(opt, [opt[0].summary, post2], 'Test', post2.id, 'Gorilla1234', t0 + 200);
    expect(opt[0].priorRealTombstoneCount).toBe(0);
    expect(opt[1].priorRealTombstoneCount).toBe(0);

    // Only post2 appears (masked by applyRecentlyDeletedSummaries); post1 must stay pending!
    const maskedPost2 = makeSummary({
      id: post2.id,
      title: '(本文已被刪除) [Gorilla1234]',
      author: '-',
      isDeleted: true,
    });
    const res = reconcileOptimisticArticles([maskedPost2], opt, 'Test', t0 + 1_000);
    expect(res.remainingOptimistic.map((e) => e.summary.id)).toEqual([post1.id]);
    expect(res.mergedArticles.map((a) => a.id)).toEqual([post1.id, post2.id]);
  });
});
