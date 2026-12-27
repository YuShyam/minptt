// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { HOT_ARTICLES_BOARD, type ArticleDetail } from '../shared/types';
import {
  applyRecentlyPushedArticle,
  parseHashRoute,
  preserveSyncedPushesOnRefresh,
  RECENTLY_PUSHED_TTL_MS,
  stripOptimisticTailPushes,
  type RecentlyPushedRecord,
} from './App';

describe('parseHashRoute', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '#');
  });

  it('defaults to Hot Articles feed on empty, root, or whitespace hashes', () => {
    expect(parseHashRoute('')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute('#')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute('#/')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute('#/   ')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });

    window.history.replaceState(null, '', '#');
    expect(parseHashRoute()).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
  });

  it('parses /_hot and internal HOT_ARTICLES_BOARD routes without an article', () => {
    expect(parseHashRoute('#/_hot')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute('#/_hot/')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute(`#/${HOT_ARTICLES_BOARD}`)).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
  });

  it('parses /_hot/:board/:id with and without .html suffix', () => {
    expect(parseHashRoute('#/_hot/NBA/M.1798265140.A.C62')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: { board: 'NBA', id: 'M.1798265140.A.C62' },
    });
    expect(parseHashRoute('#/_hot/Tech_Job/M.1419434423.A.DF0.html')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: { board: 'Tech_Job', id: 'M.1419434423.A.DF0' },
    });
    expect(parseHashRoute('#/_hot/Gossiping/M.1419434423.A.DF0.HTML')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: { board: 'Gossiping', id: 'M.1419434423.A.DF0' },
    });
  });

  it('drops invalid article or board segments under /_hot while staying on Hot Feed', () => {
    expect(parseHashRoute('#/_hot/NBA')).toEqual({ board: HOT_ARTICLES_BOARD, article: null });
    expect(parseHashRoute('#/_hot/NBA/not-an-article-id')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
    expect(parseHashRoute('#/_hot/bad$board/M.1419434423.A.DF0')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
  });

  it('parses /:board and /:board/:id routes including .html stripping and valid board punctuation', () => {
    expect(parseHashRoute('#/Gossiping')).toEqual({ board: 'Gossiping', article: null });
    expect(parseHashRoute('#/C_Chat/')).toEqual({ board: 'C_Chat', article: null });
    expect(parseHashRoute('#/Stock/M.1798265140.A.C62')).toEqual({
      board: 'Stock',
      article: { board: 'Stock', id: 'M.1798265140.A.C62' },
    });
    expect(parseHashRoute('#/NBA/M.1798265140.A.C62.html')).toEqual({
      board: 'NBA',
      article: { board: 'NBA', id: 'M.1798265140.A.C62' },
    });
    expect(parseHashRoute('#/iOS/M.1798265140.A.C62.HTML')).toEqual({
      board: 'iOS',
      article: { board: 'iOS', id: 'M.1798265140.A.C62' },
    });
    expect(parseHashRoute('#/e-shopping/M.1798265140.A.C62')).toEqual({
      board: 'e-shopping',
      article: { board: 'e-shopping', id: 'M.1798265140.A.C62' },
    });
  });

  it('keeps a valid board when article ID is invalid, and falls back to Hot Feed when board is invalid', () => {
    expect(parseHashRoute('#/NBA/invalid-id')).toEqual({ board: 'NBA', article: null });
    expect(parseHashRoute('#/bad board!/M.1798265140.A.C62')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
    expect(parseHashRoute('#/../etc/passwd')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
  });

  it('decodes valid URI-encoded segments and safely handles malformed URI encoding without throwing', () => {
    expect(parseHashRoute('#/Tech%5FJob/M.1798265140.A.C62%2Ehtml')).toEqual({
      board: 'Tech_Job',
      article: { board: 'Tech_Job', id: 'M.1798265140.A.C62' },
    });

    // Malformed percent-encoding in board -> invalid board name -> graceful fallback to Hot Feed
    expect(() => parseHashRoute('#/%E0%A4%A')).not.toThrow();
    expect(parseHashRoute('#/%E0%A4%A')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });

    // Malformed percent-encoding in article ID -> keeps valid board, drops invalid article
    expect(() => parseHashRoute('#/NBA/%E0%A4%A')).not.toThrow();
    expect(parseHashRoute('#/NBA/%E0%A4%A')).toEqual({
      board: 'NBA',
      article: null,
    });

    // Malformed percent-encoding under /_hot -> graceful fallback
    expect(() => parseHashRoute('#/_hot/%ZZ/%E0%A4%A')).not.toThrow();
    expect(parseHashRoute('#/_hot/%ZZ/%E0%A4%A')).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: null,
    });
  });

  it('reads window.location.hash when called without arguments', () => {
    window.history.replaceState(null, '', '#/Baseball/M.1419434423.A.DF0.html');
    expect(parseHashRoute()).toEqual({
      board: 'Baseball',
      article: { board: 'Baseball', id: 'M.1419434423.A.DF0' },
    });

    window.history.replaceState(null, '', '#/_hot/Stock/M.1798265140.A.C62');
    expect(parseHashRoute()).toEqual({
      board: HOT_ARTICLES_BOARD,
      article: { board: 'Stock', id: 'M.1798265140.A.C62' },
    });
  });
});

function makeArticleDetail(overrides: Partial<ArticleDetail> = {}): ArticleDetail {
  return {
    id: 'M.1798265140.A.C62',
    board: 'NBA',
    aid: '#1abcdefg',
    author: 'opAuthor (原PO)',
    authorId: 'opAuthor',
    title: '[討論] 測試文章',
    category: '討論',
    cleanTitle: '測試文章',
    date: 'Sun Dec 27 09:00:00 2026',
    url: 'https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html',
    lines: [{ segments: [{ type: 'text', text: '內文' }] }],
    pushes: [
      {
        floor: 1,
        tag: '推',
        userId: 'otherUser',
        content: '頭推',
        segments: [{ type: 'text', text: '頭推' }],
        ipDatetime: '1.2.3.4 12/27 10:00',
        isOp: false,
        media: [],
      },
    ],
    media: [],
    stats: { total: 1, push: 1, boo: 0, arrow: 0, score: 1 },
    ...overrides,
  };
}

describe('applyRecentlyPushedArticle', () => {
  it('preserves a user just-sent push across leaving and re-opening stale HTTP HTML', () => {
    const now = 1_700_000_000_000;
    const record: RecentlyPushedRecord = {
      updatedAt: now,
      entries: [
        {
          id: 'opt-1',
          tag: '推',
          userId: 'myuser',
          content: '剛剛自己推的內容',
          ipDatetime: '12/27 10:05',
          baseCount: 1,
        },
      ],
    };

    const staleDetail = makeArticleDetail();
    const res = applyRecentlyPushedArticle(staleDetail, record, now + 5_000);

    expect(res.applied).toBe(true);
    expect(res.remainingEntries).toHaveLength(1);
    expect(res.detail.pushes).toHaveLength(2);
    expect(res.detail.pushes[1]).toMatchObject({
      floor: 2,
      tag: '推',
      userId: 'myuser',
      content: '剛剛自己推的內容',
      ipDatetime: '12/27 10:05',
      isOp: false,
    });
    expect(res.detail.stats).toEqual({ total: 2, push: 2, boo: 0, arrow: 0, score: 2 });
  });

  it('deduplicates cleanly with zero duplicates once real HTML or BBS tail sync catches up', () => {
    const now = 1_700_000_000_000;
    const record: RecentlyPushedRecord = {
      updatedAt: now,
      entries: [
        {
          id: 'opt-1',
          tag: '推',
          userId: 'myuser',
          content: '剛剛自己推的內容',
          ipDatetime: '12/27 10:05',
          baseCount: 1,
        },
      ],
    };

    const caughtUpDetail = makeArticleDetail({
      pushes: [
        {
          floor: 1,
          tag: '推',
          userId: 'otherUser',
          content: '頭推',
          segments: [{ type: 'text', text: '頭推' }],
          ipDatetime: '1.2.3.4 12/27 10:00',
          isOp: false,
          media: [],
        },
        {
          floor: 2,
          tag: '推',
          userId: 'MyUser',
          content: '剛剛自己推的內容',
          segments: [{ type: 'text', text: '剛剛自己推的內容' }],
          ipDatetime: '114.34.1.2 12/27 10:06',
          isOp: false,
          media: [],
        },
      ],
      stats: { total: 2, push: 2, boo: 0, arrow: 0, score: 2 },
    });

    const res = applyRecentlyPushedArticle(caughtUpDetail, record, now + 30_000);
    expect(res.applied).toBe(false);
    expect(res.remainingEntries).toHaveLength(0);
    expect(res.detail).toBe(caughtUpDetail);
    expect(res.detail.pushes).toHaveLength(2);
  });

  it('supports repeated identical pushes and expires after RECENTLY_PUSHED_TTL_MS', () => {
    const now = 1_700_000_000_000;
    const record: RecentlyPushedRecord = {
      updatedAt: now,
      entries: [
        {
          id: 'opt-1',
          tag: '推',
          userId: 'myuser',
          content: '推',
          ipDatetime: '12/27 10:05',
          baseCount: 1,
        },
        {
          id: 'opt-2',
          tag: '→',
          userId: 'myuser',
          content: '推',
          ipDatetime: '12/27 10:06',
          baseCount: 2,
        },
      ],
    };

    // Only the first identical push has reached real HTML so far
    const partiallyCaughtUp = makeArticleDetail({
      pushes: [
        ...makeArticleDetail().pushes,
        {
          floor: 2,
          tag: '推',
          userId: 'myuser',
          content: '推',
          segments: [{ type: 'text', text: '推' }],
          ipDatetime: '1.2.3.5 12/27 10:05',
          isOp: false,
          media: [],
        },
      ],
      stats: { total: 2, push: 2, boo: 0, arrow: 0, score: 2 },
    });

    const partialRes = applyRecentlyPushedArticle(partiallyCaughtUp, record, now + 10_000);
    expect(partialRes.applied).toBe(true);
    expect(partialRes.remainingEntries).toHaveLength(1);
    expect(partialRes.detail.pushes).toHaveLength(3);
    expect(partialRes.detail.pushes[2].floor).toBe(3);
    expect(partialRes.detail.stats).toEqual({ total: 3, push: 2, boo: 0, arrow: 1, score: 2 });

    // Expired past 15 minutes -> no-op
    const expiredRes = applyRecentlyPushedArticle(
      makeArticleDetail(),
      record,
      now + RECENTLY_PUSHED_TTL_MS + 1,
    );
    expect(expiredRes.applied).toBe(false);
    expect(expiredRes.detail.pushes).toHaveLength(1);
  });

  it('strips optimistic tail pushes before preserveSyncedPushesOnRefresh to prevent minute-rollover and interleaved-push duplicates', () => {
    const now = 1_700_000_000_000;
    const baseReal = makeArticleDetail();
    const record: RecentlyPushedRecord = {
      updatedAt: now,
      entries: [
        {
          id: 'opt-1',
          tag: '推',
          userId: 'myuser',
          content: '第一則樂觀推文',
          ipDatetime: '12/27 10:00',
          baseCount: 1,
        },
        {
          id: 'opt-2',
          tag: '→',
          userId: 'myuser',
          content: '第二則樂觀推文',
          ipDatetime: '12/27 10:00',
          baseCount: 1,
        },
      ],
    };

    // Prev UI state has [head, opt1, opt2] (3 pushes)
    const prevWithOptimistic = applyRecentlyPushedArticle(baseReal, record, now).detail;
    expect(prevWithOptimistic.pushes).toHaveLength(3);

    // Scenario A: Refresh returns [head, bob] (2 pushes, same minute) — another user pushed before ours landed
    const fetchedWithBob = makeArticleDetail({
      pushes: [
        ...baseReal.pushes,
        {
          floor: 2,
          tag: '推',
          userId: 'bob',
          content: '插隊推文',
          segments: [{ type: 'text', text: '插隊推文' }],
          ipDatetime: '2.3.4.5 12/27 10:00',
          isOp: false,
          media: [],
        },
      ],
      stats: { total: 2, push: 2, boo: 0, arrow: 0, score: 2 },
    });

    const cleanPrevA = stripOptimisticTailPushes(prevWithOptimistic, record, now + 1_000);
    expect(cleanPrevA.pushes).toHaveLength(1);
    const preservedA = preserveSyncedPushesOnRefresh(cleanPrevA, fetchedWithBob);
    expect(preservedA.preserved).toBe(false);
    expect(preservedA.detail.pushes).toHaveLength(2); // Real cached detail stays clean (no optimistic pushes!)
    const displayA = applyRecentlyPushedArticle(preservedA.detail, record, now + 1_000).detail;
    expect(displayA.pushes.map((p) => `${p.userId}:${p.content}`)).toEqual([
      'otherUser:頭推',
      'bob:插隊推文',
      'myuser:第一則樂觀推文',
      'myuser:第二則樂觀推文',
    ]);

    // Scenario B: Refresh returns [head, real_opt1] with minute rollover (10:01 vs optimistic 10:00)
    const fetchedRollover = makeArticleDetail({
      pushes: [
        ...baseReal.pushes,
        {
          floor: 2,
          tag: '推',
          userId: 'myuser',
          content: '第一則樂觀推文',
          segments: [{ type: 'text', text: '第一則樂觀推文' }],
          ipDatetime: '114.34.1.2 12/27 10:01',
          isOp: false,
          media: [],
        },
      ],
      stats: { total: 2, push: 2, boo: 0, arrow: 0, score: 2 },
    });

    const cleanPrevB = stripOptimisticTailPushes(prevWithOptimistic, record, now + 2_000);
    const preservedB = preserveSyncedPushesOnRefresh(cleanPrevB, fetchedRollover);
    expect(preservedB.preserved).toBe(false);
    expect(preservedB.detail.pushes).toHaveLength(2);
    const displayB = applyRecentlyPushedArticle(preservedB.detail, record, now + 2_000).detail;
    expect(displayB.pushes.map((p) => `${p.userId}:${p.content}`)).toEqual([
      'otherUser:頭推',
      'myuser:第一則樂觀推文',
      'myuser:第二則樂觀推文',
    ]);
    // Real push keeps its real IP + timestamp, zero duplication of 第一則樂觀推文!
    expect(displayB.pushes[1].ipDatetime).toBe('114.34.1.2 12/27 10:01');
  });
});
