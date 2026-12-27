import { describe, expect, it } from 'vitest';
import type { ArticleDetail, PushItem } from './types';
import { mergeBbsTailPushes, parseBbsTailLines } from './bbsTailPushes';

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
});
