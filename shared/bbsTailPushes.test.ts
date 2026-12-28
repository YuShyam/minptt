import { describe, expect, it } from 'vitest';
import type { ArticleDetail, PushItem } from './types';
import {
  findMatchingRealPushIndex,
  mergeBbsTailPushes,
  parseBbsTailLines,
} from './bbsTailPushes';

function makeArticleDetail(pushes: PushItem[] = [], authorId = 'OPAuthor'): ArticleDetail {
  const push = pushes.filter((p) => p.tag === '推').length;
  const boo = pushes.filter((p) => p.tag === '噓').length;
  const arrow = pushes.filter((p) => p.tag === '→').length;
  return {
    id: 'M.1798359171.A.BD5',
    board: 'Test',
    aid: '#1hB--asE',
    author: `${authorId} (Demo)`,
    authorId,
    title: '[測試] Tail Sync Test',
    category: '測試',
    cleanTitle: 'Tail Sync Test',
    date: 'Sun Dec 27 22:30:00 2026',
    url: 'https://www.ptt.cc/bbs/Test/M.1798359171.A.BD5.html',
    lines: [{ segments: [{ type: 'text', text: 'Article body' }] }],
    pushes,
    media: [],
    stats: {
      total: pushes.length,
      push,
      boo,
      arrow,
      score: push - boo,
    },
  };
}

describe('parseBbsTailLines', () => {
  it('parses standard 80-col push rows with optional IP, rich segments, media, and case-insensitive isOp', () => {
    const screenLines = [
      '作者: OPAuthor (Demo) 看板: Test',
      '標題: [測試] Tail Sync Test',
      '時間: Sun Dec 27 22:30:00 2026',
      '',
      '內文第一行',
      '--',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 114.34.238.12 (臺灣)',
      '※ 文章網址: https://www.ptt.cc/bbs/Test/M.1798359171.A.BD5.html',
      '推 alice       : 看圖 https://i.imgur.com/abc1234.jpg 和 >>1              12/27 22:35',
      '噓 bob_99      : 影片 https://youtu.be/dQw4w9WgXcQ          114.34.238.12 12/27 22:36',
      '→ opauthor    : 單圖 https://imgur.com/XyZ9876 跟 https://example.com.    12/27 22:37',
      '→ carol       :                                                          12/27 22:38',
      '※ 編輯: OPAuthor (114.34.238.12 臺灣), 12/27/2026 22:39:00',
      '※ 轉錄者: someone (1.2.3.4 臺灣), 12/27/2026 22:39:30',
      '※ someone:轉錄至看板 Gossiping                                  12/27 22:40',
      '  瀏覽 第 1/1 頁 (100%)  目前顯示: 第 01~16 行  (y)回應(X%)推文(h)說明(←)離開',
    ];

    const pushes = parseBbsTailLines(screenLines, 'OPAuthor');
    expect(pushes).toHaveLength(4);

    expect(pushes[0]).toMatchObject({
      floor: 1,
      tag: '推',
      userId: 'alice',
      content: '看圖 https://i.imgur.com/abc1234.jpg 和 >>1',
      ipDatetime: '12/27 22:35',
      isOp: false,
    });
    expect(pushes[0].segments).toEqual([
      { type: 'text', text: '看圖 ' },
      {
        type: 'image',
        url: 'https://i.imgur.com/abc1234.jpg',
        originalUrl: 'https://i.imgur.com/abc1234.jpg',
      },
      { type: 'text', text: ' 和 ' },
      { type: 'floorRef', floor: 1, raw: '>>1' },
    ]);
    expect(pushes[0].media).toHaveLength(1);
    expect(pushes[0].media[0].url).toBe('https://i.imgur.com/abc1234.jpg');

    expect(pushes[1]).toMatchObject({
      floor: 2,
      tag: '噓',
      userId: 'bob_99',
      content: '影片 https://youtu.be/dQw4w9WgXcQ',
      ipDatetime: '114.34.238.12 12/27 22:36',
      isOp: false,
    });
    expect(pushes[1].segments).toContainEqual({
      type: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      url: 'https://youtu.be/dQw4w9WgXcQ',
    });

    // Case-insensitive isOp + Imgur single URL -> direct image + trailing punctuation preserved
    expect(pushes[2].isOp).toBe(true);
    expect(pushes[2].media).toHaveLength(1);
    expect(pushes[2].media[0]).toMatchObject({
      url: 'https://i.imgur.com/XyZ9876.jpg',
      originalUrl: 'https://imgur.com/XyZ9876',
    });
    expect(pushes[2].segments).toContainEqual({
      type: 'link',
      url: 'https://example.com',
      label: 'https://example.com',
    });

    // Empty push content + meta/footer/status lines never attached as inlineReplies
    expect(pushes[3]).toMatchObject({
      floor: 4,
      tag: '→',
      userId: 'carol',
      content: '',
      ipDatetime: '12/27 22:38',
    });
    expect(pushes[3].inlineReplies).toBeUndefined();
  });

  it('attaches OP inline replies between pushes and trims leading/trailing blanks while skipping meta lines', () => {
    const screenLines = [
      '推 alice       : 請問這張哪裡買的？                                      12/27 22:35',
      '',
      '  回樓上 >>1 官網買的 https://i.imgur.com/reply99.png',
      '  > 補充說明第二行',
      '',
      '推 bob         : 感謝分享！                                              12/27 22:36',
      '',
      '  原 PO 最後補充回覆',
      '--',
      '※ 編輯: OPAuthor (114.34.238.12 臺灣), 12/27/2026 22:37:00',
      '',
    ];

    const pushes = parseBbsTailLines(screenLines, 'OPAuthor');
    expect(pushes).toHaveLength(2);

    expect(pushes[0].inlineReplies).toHaveLength(2);
    expect(pushes[0].inlineReplies?.[0].segments).toContainEqual({
      type: 'floorRef',
      floor: 1,
      raw: '>>1',
    });
    expect(pushes[0].inlineReplies?.[0].segments).toContainEqual({
      type: 'image',
      url: 'https://i.imgur.com/reply99.png',
      originalUrl: 'https://i.imgur.com/reply99.png',
    });
    expect(pushes[0].media.map((m) => m.url)).toContain('https://i.imgur.com/reply99.png');

    expect(pushes[1].inlineReplies).toHaveLength(1);
    expect(pushes[1].inlineReplies?.[0].segments).toEqual([
      { type: 'text', text: '  原 PO 最後補充回覆' },
    ]);
  });
});

describe('mergeBbsTailPushes', () => {
  it('merges overlapping suffix with zero duplication and appends only genuinely new pushes & media', () => {
    const initial = makeArticleDetail(
      parseBbsTailLines([
        '推 alice       : 第一推                                                  12/27 22:30',
        '噓 bob         : 第二噓                                                  12/27 22:31',
        '→ carol       : 第三箭頭                                                12/27 22:32',
      ]),
    );

    const tailPushes = parseBbsTailLines([
      '噓 bob         : 第二噓                                                  12/27 22:31',
      '→ carol       : 第三箭頭                                                12/27 22:32',
      '推 dave        : 第四推 https://i.imgur.com/newpic1.png                  12/27 22:33',
      '→ opauthor    : 原PO推文                                                12/27 22:34',
    ]);

    const res = mergeBbsTailPushes(initial, tailPushes);
    expect(res.addedCount).toBe(2);
    expect(res.updatedInlineReplies).toBe(0);
    expect(res.detail.pushes).toHaveLength(5);
    expect(res.detail.pushes.map((p) => [p.floor, p.userId, p.content])).toEqual([
      [1, 'alice', '第一推'],
      [2, 'bob', '第二噓'],
      [3, 'carol', '第三箭頭'],
      [4, 'dave', '第四推 https://i.imgur.com/newpic1.png'],
      [5, 'opauthor', '原PO推文'],
    ]);
    expect(res.detail.pushes[4].isOp).toBe(true);
    expect(res.detail.stats).toEqual({
      total: 5,
      push: 2,
      boo: 1,
      arrow: 2,
      score: 1,
    });
    expect(res.detail.media.map((m) => m.url)).toEqual(['https://i.imgur.com/newpic1.png']);

    // Re-running with the exact same tail produces 0 additions and preserves referential identity
    const rerun = mergeBbsTailPushes(res.detail, tailPushes);
    expect(rerun.addedCount).toBe(0);
    expect(rerun.updatedInlineReplies).toBe(0);
    expect(rerun.detail).toBe(res.detail);
  });

  it('attaches newly edited OP inlineReplies onto overlapping tail pushes and counts updatedInlineReplies', () => {
    const initial = makeArticleDetail(
      parseBbsTailLines([
        '推 alice       : 第一推                                                  12/27 22:30',
        '推 bob         : 第二推                                                  12/27 22:31',
      ]),
    );

    const tailWithReply = parseBbsTailLines(
      [
        '推 alice       : 第一推                                                  12/27 22:30',
        '推 bob         : 第二推                                                  12/27 22:31',
        '  原PO事後編輯插行回覆 https://i.imgur.com/inline1.jpg',
      ],
      'OPAuthor',
    );

    const res = mergeBbsTailPushes(initial, tailWithReply);
    expect(res.addedCount).toBe(0);
    expect(res.updatedInlineReplies).toBe(1);
    expect(res.detail.pushes).toHaveLength(2);
    expect(res.detail.pushes[1].inlineReplies).toHaveLength(1);
    expect(res.detail.media.map((m) => m.url)).toEqual(['https://i.imgur.com/inline1.jpg']);
    // Original detail remains unmutated
    expect(initial.pushes[1].inlineReplies).toBeUndefined();
  });

  it('matches 80-column truncated long URLs without duplicating, while not merging distinct short pushes', () => {
    const longUrl = 'https://www.example.com/very/long/article/path/that/gets/clipped-by-bbs-80col';
    const existingPush: PushItem = {
      floor: 1,
      tag: '推',
      userId: 'alice',
      content: longUrl,
      segments: [{ type: 'link', url: longUrl, label: longUrl }],
      ipDatetime: '114.34.238.12 12/27 22:30',
      isOp: false,
      media: [],
    };
    const initial = makeArticleDetail([existingPush]);

    // BBS clipped the long URL at column 80 and omitted the IP in some board views
    const tailPushes = parseBbsTailLines([
      '推 alice       : https://www.example.com/very/long/article/path/that/get 12/27 22:30',
      '推 bob         : 真的欸                                                  12/27 22:31',
    ]);

    const res = mergeBbsTailPushes(initial, tailPushes);
    expect(res.addedCount).toBe(1);
    expect(res.detail.pushes).toHaveLength(2);
    expect(res.detail.pushes[0].content).toBe(longUrl);
    expect(res.detail.pushes[1].userId).toBe('bob');

    // Distinct short pushes by same user in the same minute must NOT falsely match via prefix
    const shortInitial = makeArticleDetail(
      parseBbsTailLines([
        '推 alice       : 推                                                      12/27 22:35',
      ]),
    );
    const shortTail = parseBbsTailLines([
      '推 alice       : 推                                                      12/27 22:35',
      '推 alice       : 推爆                                                    12/27 22:35',
    ]);
    const shortRes = mergeBbsTailPushes(shortInitial, shortTail);
    expect(shortRes.addedCount).toBe(1);
    expect(shortRes.detail.pushes.map((p) => p.content)).toEqual(['推', '推爆']);
  });

  it('handles empty existing.pushes by appending all tailPushes cleanly', () => {
    const emptyArticle = makeArticleDetail([]);
    const tail = parseBbsTailLines([
      '推 alice       : 搶頭香                                                  12/27 22:35',
      '→ opauthor    : 歡迎                                                    12/27 22:36',
    ]);

    const res = mergeBbsTailPushes(emptyArticle, tail);
    expect(res.addedCount).toBe(2);
    expect(res.detail.pushes).toHaveLength(2);
    expect(res.detail.pushes[0].floor).toBe(1);
    expect(res.detail.pushes[1].floor).toBe(2);
    expect(res.detail.pushes[1].isOp).toBe(true);
  });

  it('handles zero-overlap safely with timestamp guard (including Dec->Jan rollover)', () => {
    const initial = makeArticleDetail(
      parseBbsTailLines([
        '推 alice       : 舊推文                                                  12/31 23:55',
      ]),
    );

    // Unrelated older screen -> rejected (0 appended)
    const olderUnrelated = parseBbsTailLines([
      '推 stranger    : 昨天推文                                                12/30 10:00',
      '推 stranger2   : 剛才之前                                                12/31 23:54',
    ]);
    const rejected = mergeBbsTailPushes(initial, olderUnrelated);
    expect(rejected.addedCount).toBe(0);
    expect(rejected.detail.pushes).toHaveLength(1);

    // Huge burst with 0 overlap crossing midnight into Jan 1 -> accepted!
    const rolloverTail = parseBbsTailLines([
      '推 old_one     : 較早                                                    12/31 23:50',
      '推 new_year_1  : 新年快樂 1                                              01/01 00:01',
      '推 new_year_2  : 新年快樂 2                                              01/01 00:02',
    ]);
    const accepted = mergeBbsTailPushes(initial, rolloverTail);
    expect(accepted.addedCount).toBe(2);
    expect(accepted.detail.pushes.map((p) => p.userId)).toEqual([
      'alice',
      'new_year_1',
      'new_year_2',
    ]);
  });

  it('prevents 1->2->3+ duplication across 3 repeated merges when an earlier push is missing/mismatched and tail shares the same minute', () => {
    const existing = makeArticleDetail(
      parseBbsTailLines([
        '推 u01         : 第一推                                                  12/28 07:40',
        '推 u02         : 會被編輯或遺失的推文                                    12/28 07:41',
        '推 u03         : 第三推                                                  12/28 07:45',
        '推 x740552     : 我剛剛發的推文                                          12/28 07:47',
      ]),
    );

    // Simulate a BBS tail capture where u02 was dropped/mismatched (breaking Step 1 & Step 2),
    // while u03 and x740552 (same minute 07:47) are present.
    const tailWithDroppedEarlier = parseBbsTailLines([
      '推 u01         : 第一推                                                  12/28 07:40',
      '推 u03         : 第三推                                                  12/28 07:45',
      '推 x740552     : 我剛剛發的推文                                          12/28 07:47',
    ]);

    let current = existing;
    for (let round = 1; round <= 3; round++) {
      const res = mergeBbsTailPushes(current, tailWithDroppedEarlier);
      expect(res.addedCount).toBe(0);
      expect(res.detail.pushes).toHaveLength(4);
      expect(res.detail.pushes.filter((p) => p.userId === 'x740552')).toHaveLength(1);
      current = res.detail;
    }
  });

  it('recovers via Step 2.5 tail-anchor (2-push pair & unique single match), syncs inlineReplies, and appends only genuinely new pushes', () => {
    const existing = makeArticleDetail(
      parseBbsTailLines([
        '推 u01         : 第一推                                                  12/28 07:40',
        '推 u02         : 舊版內容                                                12/28 07:41',
        '推 u03         : 錨點一                                                  12/28 07:45',
        '推 u04         : 錨點二                                                  12/28 07:46',
      ]),
    );

    // Earlier push u02 differs, but (u03, u04) form a 2-push anchor + u04 gained an OP inline reply + u05 is new
    const tailWithPairAnchor = parseBbsTailLines(
      [
        '推 u01         : 第一推                                                  12/28 07:40',
        '推 u02         : 被修改過的內容                                          12/28 07:41',
        '推 u03         : 錨點一                                                  12/28 07:45',
        '推 u04         : 錨點二                                                  12/28 07:46',
        '  原PO回覆錨點二',
        '推 u05         : 全新第五推                                              12/28 07:47',
      ],
      'OPAuthor',
    );

    const pairRes = mergeBbsTailPushes(existing, tailWithPairAnchor);
    expect(pairRes.addedCount).toBe(1);
    expect(pairRes.updatedInlineReplies).toBe(1);
    expect(pairRes.detail.pushes).toHaveLength(5);
    expect(pairRes.detail.pushes[3].inlineReplies).toHaveLength(1);
    expect(pairRes.detail.pushes[4]).toMatchObject({ userId: 'u05', content: '全新第五推' });

    // Single unique anchor recovery when only the final push matches (u02, u03, u04 dropped)
    const tailWithSingleAnchor = parseBbsTailLines([
      '推 u05         : 全新第五推                                              12/28 07:47',
      '推 u06         : 全新第六推                                              12/28 07:47',
    ]);
    // Step 1 matches u05 directly; also test with an unmatched prefix before u05 so Step 1 & 2 fail and Step 2.5 single anchor runs
    const tailSingleAnchorWithMismatchPrefix = parseBbsTailLines([
      '推 ghost       : 不存在的推文                                            12/28 07:44',
      '推 u05         : 全新第五推                                              12/28 07:47',
      '推 u06         : 全新第六推                                              12/28 07:47',
    ]);
    const singleRes = mergeBbsTailPushes(pairRes.detail, tailSingleAnchorWithMismatchPrefix);
    expect(singleRes.addedCount).toBe(1);
    expect(singleRes.detail.pushes).toHaveLength(6);
    expect(singleRes.detail.pushes.map((p) => p.userId)).toEqual([
      'u01',
      'u02',
      'u03',
      'u04',
      'u05',
      'u06',
    ]);
    // Re-merging clean tail stays idempotent
    const idem = mergeBbsTailPushes(singleRes.detail, tailWithSingleAnchor);
    expect(idem.addedCount).toBe(0);
    expect(idem.detail.pushes).toHaveLength(6);
  });

  it('multiset-deduplicates same-minute pushes in Step 3 zero-overlap fallback and never appends isOptimistic entries', () => {
    // Existing has two identical "推" pushes at 07:47 (not unique for single-anchor)
    const existing = makeArticleDetail(
      parseBbsTailLines([
        '推 alice       : 推                                                      12/28 07:47',
        '推 alice       : 推                                                      12/28 07:47',
      ]),
    );

    // Zero-overlap tail with an older unrelated push + 1 already-existing same-minute "推" + 1 genuinely new same-minute push
    const zeroOverlapTail = parseBbsTailLines([
      '推 oldUser     : 舊推文                                                  12/28 07:40',
      '推 alice       : 推                                                      12/28 07:47',
      '推 bob         : 同分鐘新推文                                            12/28 07:47',
    ]);

    const res1 = mergeBbsTailPushes(existing, zeroOverlapTail);
    expect(res1.addedCount).toBe(1);
    expect(res1.detail.pushes.map((p) => `${p.userId}:${p.content}`)).toEqual([
      'alice:推',
      'alice:推',
      'bob:同分鐘新推文',
    ]);

    // Repeating the same zero-overlap tail appends 0 duplicates
    const res2 = mergeBbsTailPushes(res1.detail, zeroOverlapTail);
    expect(res2.addedCount).toBe(0);
    expect(res2.detail.pushes).toHaveLength(3);

    // Optimistic entries in tailPushes are never transferred or appended
    const tailWithOptimistic: PushItem[] = [
      ...res2.detail.pushes.slice(-1),
      {
        floor: 4,
        tag: '推',
        userId: 'me',
        content: '樂觀推文不該被合併',
        segments: [{ type: 'text', text: '樂觀推文不該被合併' }],
        ipDatetime: '12/28 07:48',
        isOp: false,
        media: [],
        isOptimistic: true,
      },
    ];
    const optRes = mergeBbsTailPushes(res2.detail, tailWithOptimistic);
    expect(optRes.addedCount).toBe(0);
    expect(optRes.detail.pushes).toHaveLength(3);
  });

  it('preserves legitimate repeated same-minute identical pushes (x2 Pass B and x3 Pass A) when an earlier push differs', () => {
    // Repro A (Pass B): 1 existing "推" + tail has 2 same-minute "推" while earlier push changed
    const existingA = makeArticleDetail(
      parseBbsTailLines([
        '推 u01         : 舊內容                                                  12/28 07:40',
        '推 alice       : 推                                                      12/28 07:47',
      ]),
    );
    const tailA = parseBbsTailLines([
      '推 u01         : 新內容                                                  12/28 07:40',
      '推 alice       : 推                                                      12/28 07:47',
      '推 alice       : 推                                                      12/28 07:47',
    ]);
    const resA1 = mergeBbsTailPushes(existingA, tailA);
    expect(resA1.addedCount).toBe(1);
    expect(resA1.detail.pushes.filter((p) => p.userId === 'alice')).toHaveLength(2);
    // Repeated merge stays idempotent (0 duplicates)
    const resA2 = mergeBbsTailPushes(resA1.detail, tailA);
    expect(resA2.addedCount).toBe(0);
    expect(resA2.detail.pushes.filter((p) => p.userId === 'alice')).toHaveLength(2);

    // Repro B (Pass A): 2 existing "推" + tail has 3 same-minute "推" while earlier push changed
    const existingB = makeArticleDetail(
      parseBbsTailLines([
        '推 u01         : 舊內容                                                  12/28 07:40',
        '推 alice       : 推                                                      12/28 07:47',
        '推 alice       : 推                                                      12/28 07:47',
      ]),
    );
    const tailB = parseBbsTailLines([
      '推 u01         : 新內容                                                  12/28 07:40',
      '推 alice       : 推                                                      12/28 07:47',
      '推 alice       : 推                                                      12/28 07:47',
      '推 alice       : 推                                                      12/28 07:47',
    ]);
    const resB1 = mergeBbsTailPushes(existingB, tailB);
    expect(resB1.addedCount).toBe(1);
    expect(resB1.detail.pushes.filter((p) => p.userId === 'alice')).toHaveLength(3);
    const resB2 = mergeBbsTailPushes(resB1.detail, tailB);
    expect(resB2.addedCount).toBe(0);
    expect(resB2.detail.pushes.filter((p) => p.userId === 'alice')).toHaveLength(3);
  });
});

describe('findMatchingRealPushIndex', () => {
  it('enforces ±2 min timestamp proximity in -5 lookback (including midnight & Dec->Jan rollover) and anchored Big5 ? matching', () => {
    const oldPush: PushItem = {
      floor: 1,
      tag: '推',
      userId: 'myuser',
      content: '推',
      segments: [{ type: 'text', text: '推' }],
      ipDatetime: '114.34.1.2 12/28 07:27',
      isOp: false,
      media: [],
    };
    const recentPush: PushItem = {
      floor: 2,
      tag: '推',
      userId: 'bob',
      content: '別人的推文',
      segments: [{ type: 'text', text: '別人的推文' }],
      ipDatetime: '114.34.1.3 12/28 07:46',
      isOp: false,
      media: [],
    };

    // Stale refresh: 20-min-old identical "推" at baseCount - 2 must NOT false-match new push at 07:47
    expect(
      findMatchingRealPushIndex(
        [oldPush, recentPush],
        { userId: 'myuser', content: '推', ipDatetime: '12/28 07:47', baseCount: 2 },
        new Set(),
      ),
    ).toBe(-1);

    // Same for placeholder userId === '你' against 20-min-old push
    expect(
      findMatchingRealPushIndex(
        [oldPush, recentPush],
        { userId: '你', content: '推', ipDatetime: '12/28 07:47', baseCount: 2 },
        new Set(),
      ),
    ).toBe(-1);

    // Within ±2 min across Dec->Jan rollover matches in Pass 2 lookback
    const newYearReal: PushItem = {
      ...oldPush,
      content: '新年快樂推',
      ipDatetime: '114.34.1.2 01/01 00:01',
    };
    expect(
      findMatchingRealPushIndex(
        [newYearReal],
        { userId: 'myuser', content: '新年快樂推', ipDatetime: '12/31 23:59', baseCount: 2 },
        new Set(),
      ),
    ).toBe(0);

    // Anchored Big5 ? substitution: "這是真的嗎?" must NOT match "前面一大堆字這是真的嗎" or "這是真的嗎!"
    // (and leading "?這是真的嗎" must NOT match "這是真的嗎後面一大堆字")
    const questionReal: PushItem = {
      ...oldPush,
      content: '這是真的嗎?',
      ipDatetime: '114.34.1.2 12/28 07:47',
    };
    expect(
      findMatchingRealPushIndex(
        [questionReal],
        { userId: 'myuser', content: '前面一大堆字這是真的嗎', ipDatetime: '12/28 07:47', baseCount: 0 },
        new Set(),
      ),
    ).toBe(-1);
    expect(
      findMatchingRealPushIndex(
        [{ ...questionReal, content: '?這是真的嗎' }],
        { userId: 'myuser', content: '這是真的嗎後面一大堆字', ipDatetime: '12/28 07:47', baseCount: 0 },
        new Set(),
      ),
    ).toBe(-1);
    expect(
      findMatchingRealPushIndex(
        [questionReal],
        { userId: 'myuser', content: '這是真的嗎!', ipDatetime: '12/28 07:47', baseCount: 0 },
        new Set(),
      ),
    ).toBe(-1);
    // Genuine trailing non-Big5 emoji replaced by `?` DOES match
    expect(
      findMatchingRealPushIndex(
        [questionReal],
        { userId: 'myuser', content: '這是真的嗎🤔', ipDatetime: '12/28 07:47', baseCount: 0 },
        new Set(),
      ),
    ).toBe(0);

    // Middle non-Big5 emoji replaced by `?` DOES match
    const emojiReal: PushItem = {
      ...oldPush,
      content: '這篇超讚?感謝分享',
      ipDatetime: '114.34.1.2 12/28 07:47',
    };
    expect(
      findMatchingRealPushIndex(
        [emojiReal],
        { userId: 'myuser', content: '這篇超讚👍感謝分享', ipDatetime: '12/28 07:47', baseCount: 0 },
        new Set(),
      ),
    ).toBe(0);
  });
});

describe('parseBbsTailLines edge cases', () => {
  it('extracts 0-space IPv4, IPv6, and country labels cleanly without leaking into content or corrupting URLs/short comments', () => {
    const lines = [
      '推 alice       : 這段推文剛好零空格緊貼IP114.34.238.12 12/28 07:47',
      '推 bob         : 支援IPv6無空格2001:b011:380a::1 12/28 07:47',
      '推 carol       : 有IP加國別                    114.34.238.12 臺灣 12/28 07:48',
      '推 dave        : 有IP加括號國別               114.34.238.12 (臺灣) 12/28 07:48',
      '推 eve         : 只有國別標籤                                臺灣 12/28 07:49',
      '推 frank       : 看主機 http://114.34.238.12 12/28 07:49',
      '推 grace       : 加油 12/28 07:50',
    ];

    const pushes = parseBbsTailLines(lines);
    expect(pushes).toHaveLength(7);
    expect(pushes[0]).toMatchObject({
      userId: 'alice',
      content: '這段推文剛好零空格緊貼IP',
      ipDatetime: '114.34.238.12 12/28 07:47',
    });
    expect(pushes[1]).toMatchObject({
      userId: 'bob',
      content: '支援IPv6無空格',
      ipDatetime: '2001:b011:380a::1 12/28 07:47',
    });
    expect(pushes[2]).toMatchObject({
      userId: 'carol',
      content: '有IP加國別',
      ipDatetime: '114.34.238.12 臺灣 12/28 07:48',
    });
    expect(pushes[3]).toMatchObject({
      userId: 'dave',
      content: '有IP加括號國別',
      ipDatetime: '114.34.238.12 (臺灣) 12/28 07:48',
    });
    expect(pushes[4]).toMatchObject({
      userId: 'eve',
      content: '只有國別標籤',
      ipDatetime: '臺灣 12/28 07:49',
    });
    expect(pushes[5]).toMatchObject({
      userId: 'frank',
      content: '看主機 http://114.34.238.12',
      ipDatetime: '12/28 07:49',
    });
    expect(pushes[6]).toMatchObject({
      userId: 'grace',
      content: '加油',
      ipDatetime: '12/28 07:50',
    });
  });

  it('reconstructs wrapped long-URL push rows and does not misclassify URL continuation lines as OP inlineReplies', () => {
    const lines = [
      '推 alice       : 第一推                                                  12/28 07:45',
      '推 bob         : https://www.example.com/very/long/url/that/wraps/across/80cols',
      '/part2/image.jpg                                           114.34.238.12 12/28 07:46',
      '推 carol       : https://www.example.com/clipped/without/timestamp/part1',
      'part2/continuation/path.html',
      '推 dave        : 最後一推                                                12/28 07:47',
    ];

    const pushes = parseBbsTailLines(lines, 'OPAuthor');
    expect(pushes).toHaveLength(3);
    expect(pushes[0].inlineReplies).toBeUndefined();
    expect(pushes[1]).toMatchObject({
      userId: 'bob',
      content: 'https://www.example.com/very/long/url/that/wraps/across/80cols/part2/image.jpg',
      ipDatetime: '114.34.238.12 12/28 07:46',
    });
    // carol's clipped wrapped push + its URL continuation must NOT leak onto bob as OP inlineReplies
    expect(pushes[1].inlineReplies).toBeUndefined();
    expect(pushes[2]).toMatchObject({
      userId: 'dave',
      content: '最後一推',
      ipDatetime: '12/28 07:47',
    });

    // Digit-ending URL wrapped before an indented timestamp must preserve whitespace (not glue 123 + 12/28 -> 12312/28)
    const digitUrlLines = [
      '推 bob         : https://example.com/very/long/url/p/123',
      '   12/28 07:47',
    ];
    const digitUrlPushes = parseBbsTailLines(digitUrlLines);
    expect(digitUrlPushes).toHaveLength(1);
    expect(digitUrlPushes[0]).toMatchObject({
      userId: 'bob',
      content: 'https://example.com/very/long/url/p/123',
      ipDatetime: '12/28 07:47',
    });
  });

  it('deduplicates CONFIG_NEST items strictly by floor instead of collapsing identical same-minute text', () => {
    const existing: ArticleDetail = {
      ...makeArticleDetail([
        {
          floor: 1,
          tag: '→',
          userId: 'alice',
          content: '+1',
          segments: [{ type: 'text', text: '+1' }],
          ipDatetime: '12/28/2026 07:47',
          isOp: false,
          media: [],
          mode: 'nest',
        },
      ]),
      commentMode: 'nest',
    };
    const merged = mergeBbsTailPushes(existing, [
      {
        floor: 1,
        tag: '→',
        userId: 'alice',
        content: '+1',
        segments: [{ type: 'text', text: '+1' }],
        ipDatetime: '12/28/2026 07:47',
        isOp: false,
        media: [],
        mode: 'nest',
      },
      {
        floor: 2,
        tag: '→',
        userId: 'alice',
        content: '+1',
        segments: [{ type: 'text', text: '+1' }],
        ipDatetime: '12/28/2026 07:47',
        isOp: false,
        media: [],
        mode: 'nest',
      },
    ]);
    expect(merged.addedCount).toBe(1);
    expect(merged.detail.pushes.map((p) => p.floor)).toEqual([1, 2]);
  });
});
