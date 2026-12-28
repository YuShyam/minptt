import { describe, expect, it } from 'vitest';
import {
  FLOOR_REF_REGEX,
  getUtf8ByteLength,
  NEST_COMMENT_LINE_COLS,
  NEST_COMMENT_MAX_BYTES,
  NEST_COMMENT_MAX_ROWS,
  isNestRsLine,
  parseNestRsComments,
  tokenizeFloorRefs,
  wrapCommentForNest,
} from './nestComments.js';
import { appendPushesToArticleDetail, shouldReloadArticleOnPollDelta } from './polling.js';
import type { ArticleDetail, PushItem, RichSegment } from './types.js';
import { tokenizeTextWithUrls } from '../server/pttParser.js';

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

describe('nestComments constants & wrapCommentForNest', () => {
  it('exports upstream pttbbs limits and floor reference regex', () => {
    expect(NEST_COMMENT_LINE_COLS).toBe(60);
    expect(NEST_COMMENT_MAX_ROWS).toBe(15);
    expect(NEST_COMMENT_MAX_BYTES).toBe(1000);
    expect(FLOOR_REF_REGEX.source).toBe('>>([1-9]\\d*)(?![A-Za-z_])');
  });

  it('handles empty text and single-line ASCII / CJK exact 60-col boundaries', () => {
    expect(wrapCommentForNest('')).toEqual({
      paragraphs: [],
      rows: [],
      rowCount: 0,
      byteLength: 0,
      truncated: false,
    });

    const ascii60 = 'a'.repeat(60);
    expect(wrapCommentForNest(ascii60)).toEqual({
      paragraphs: [ascii60],
      rows: [ascii60],
      rowCount: 1,
      byteLength: 60,
      truncated: false,
    });

    const ascii61 = 'a'.repeat(61);
    expect(wrapCommentForNest(ascii61)).toEqual({
      paragraphs: [ascii61],
      rows: ['a'.repeat(60), 'a'],
      rowCount: 2,
      byteLength: 61,
      truncated: false,
    });

    // 30 CJK chars = 60 display cols = 1 row; 31 CJK chars wraps to 2 rows
    const cjk30 = '中'.repeat(30);
    expect(wrapCommentForNest(cjk30)).toMatchObject({
      rows: [cjk30],
      rowCount: 1,
      byteLength: 90,
      truncated: false,
    });

    // 59 ASCII + 1 CJK (2 cols) = 61 cols -> CJK must wrap intact to row 2
    const boundary = `${'x'.repeat(59)}中`;
    expect(wrapCommentForNest(boundary)).toEqual({
      paragraphs: [boundary],
      rows: ['x'.repeat(59), '中'],
      rowCount: 2,
      byteLength: 62,
      truncated: false,
    });
  });

  it('normalizes CRLF/CR line endings and preserves blank paragraphs', () => {
    const res = wrapCommentForNest('line1\r\n\r\nline2\rline3');
    expect(res).toEqual({
      paragraphs: ['line1', '', 'line2', 'line3'],
      rows: ['line1', '', 'line2', 'line3'],
      rowCount: 4,
      byteLength: utf8Bytes('line1\n\nline2\nline3'),
      truncated: false,
    });
  });

  it('enforces maxRows (15) across paragraphs and long single paragraphs', () => {
    const sixteenParas = Array.from({ length: 16 }, (_, i) => `p${i + 1}`).join('\n');
    const paraRes = wrapCommentForNest(sixteenParas);
    expect(paraRes.rowCount).toBe(15);
    expect(paraRes.paragraphs).toHaveLength(15);
    expect(paraRes.paragraphs[14]).toBe('p15');
    expect(paraRes.truncated).toBe(true);
    expect(paraRes.byteLength).toBe(utf8Bytes(paraRes.paragraphs.join('\n')));

    // 950 ASCII chars -> capped at 15 rows * 60 cols = 900 chars
    const longAscii = 'a'.repeat(950);
    const wrapRes = wrapCommentForNest(longAscii);
    expect(wrapRes.rowCount).toBe(15);
    expect(wrapRes.rows).toHaveLength(15);
    expect(wrapRes.paragraphs).toEqual(['a'.repeat(900)]);
    expect(wrapRes.byteLength).toBe(900);
    expect(wrapRes.truncated).toBe(true);
  });

  it('enforces maxBytes (1000 UTF-8/Big5-safe bytes) without splitting multibyte chars or leaving dangling newlines', () => {
    // 400 CJK chars = 1200 UTF-8 bytes -> capped at 333 chars = 999 bytes <= 1000
    const longCjk = '一'.repeat(400);
    const res = wrapCommentForNest(longCjk);
    expect(res.byteLength).toBe(999);
    expect(res.paragraphs).toEqual(['一'.repeat(333)]);
    expect(res.rowCount).toBe(12); // 11 rows of 30 + 1 row of 3
    expect(res.truncated).toBe(true);

    // Emoji (4 UTF-8 bytes, 2 display cols) never splits surrogate pairs
    const emojiRes = wrapCommentForNest('😀😀😀', 60, 15, 10);
    expect(emojiRes.paragraphs).toEqual(['😀😀']);
    expect(emojiRes.byteLength).toBe(8);
    expect(emojiRes.truncated).toBe(true);

    // If the next non-empty paragraph cannot fit even 1 character, newline byte is rolled back
    const rollbackRes = wrapCommentForNest('a\nb', 60, 15, 2);
    expect(rollbackRes).toEqual({
      paragraphs: ['a'],
      rows: ['a'],
      rowCount: 1,
      byteLength: 1,
      truncated: true,
    });
  });
});

describe('tokenizeFloorRefs', () => {
  it('tokenizes valid >>N floor refs while rejecting invalid suffixes, zero, and URLs', () => {
    const input: RichSegment[] = [
      { type: 'text', text: '>>1 同意 >>12, >>5-8 還有 >>0 >>01 >>1a >>2_b', colorClass: 'f3 hl' },
      { type: 'link', url: 'https://example.com/>>99', label: 'https://example.com/>>99' },
      { type: 'text', text: ' 結尾 >>3', colorClass: 'f2' },
    ];
    expect(tokenizeFloorRefs(input)).toEqual([
      { type: 'floorRef', floor: 1, raw: '>>1' },
      { type: 'text', text: ' 同意 ', colorClass: 'f3 hl' },
      { type: 'floorRef', floor: 12, raw: '>>12' },
      { type: 'text', text: ', ', colorClass: 'f3 hl' },
      { type: 'floorRef', floor: 5, raw: '>>5' },
      { type: 'text', text: '-8 還有 >>0 >>01 >>1a >>2_b', colorClass: 'f3 hl' },
      { type: 'link', url: 'https://example.com/>>99', label: 'https://example.com/>>99' },
      { type: 'text', text: ' 結尾 ', colorClass: 'f2' },
      { type: 'floorRef', floor: 3, raw: '>>3' },
    ]);
  });
});

describe('parseNestRsComments (mbbsd/comments.c \\x1e format)', () => {
  it('parses headers, OP star, edited ~, hard newline +, soft wrap \\, pipes in text, deleted -, and removed !', () => {
    const rawLines = [
      'ignored normal body line',
      '\x1e+orphan|should be ignored',
      '\x1e*alice|1|12/27/2026 21:00|114.34.238.12|第一行 | 含管線 >>2',
      '\x1e*\\alice|接續軟換行',
      '\x1e*+alice|第二段附圖 https://imgur.com/AbCdE12',
      '\x1ebob|~2|12/27/2026 21:05||已編輯回覆 >>1',
      '\x1e-charlie|3|12/27/2026 21:10||',
      '\x1e!troll|4|12/27/2026 21:12||違反板規二',
      '\x1e*-alice|5|12/27/2026 21:15||',
    ];

    expect(isNestRsLine(rawLines[0])).toBe(false);
    expect(isNestRsLine(rawLines[2])).toBe(true);

    const comments = parseNestRsComments(rawLines, 'alice', tokenizeTextWithUrls);
    expect(comments).toHaveLength(5);

    // 1F: OP multiline with soft-wrap rejoined and hard newline separated
    expect(comments[0]).toMatchObject({
      floor: 1,
      tag: '→',
      userId: 'alice',
      isOp: true,
      mode: 'nest',
      ipDatetime: '114.34.238.12 12/27/2026 21:00',
      content: '第一行 | 含管線 >>2接續軟換行\n第二段附圖 https://imgur.com/AbCdE12',
    });
    expect(comments[0].commentLines).toHaveLength(2);
    expect(comments[0].commentLines?.[0].segments).toEqual([
      { type: 'text', text: '第一行 | 含管線 ' },
      { type: 'floorRef', floor: 2, raw: '>>2' },
      { type: 'text', text: '接續軟換行' },
    ]);
    expect(comments[0].commentLines?.[1].segments).toContainEqual({
      type: 'image',
      url: 'https://i.imgur.com/AbCdE12.jpg',
      originalUrl: 'https://imgur.com/AbCdE12',
    });
    expect(comments[0].media).toHaveLength(1);
    expect(comments[0].media[0].floor).toBe(1);

    // 2F: Edited comment without IP
    expect(comments[1]).toMatchObject({
      floor: 2,
      userId: 'bob',
      isOp: false,
      isEdited: true,
      ipDatetime: '12/27/2026 21:05',
      mode: 'nest',
    });
    expect(comments[1].segments).toContainEqual({ type: 'floorRef', floor: 1, raw: '>>1' });

    // 3F: Self-deleted tombstone
    expect(comments[2]).toMatchObject({
      floor: 3,
      userId: 'charlie',
      isDeleted: true,
      content: '',
      segments: [],
      mode: 'nest',
    });
    expect(comments[2].commentLines).toBeUndefined();

    // 4F: Mod-removed tombstone with reason
    expect(comments[3]).toMatchObject({
      floor: 4,
      userId: 'troll',
      isRemoved: true,
      removalReason: '違反板規二',
      content: '',
      segments: [],
      mode: 'nest',
    });

    // 5F: OP self-deleted
    expect(comments[4]).toMatchObject({
      floor: 5,
      userId: 'alice',
      isOp: true,
      isDeleted: true,
      mode: 'nest',
    });
  });
});

describe('polling Nest compatibility', () => {
  it('preserves all Nest PushItem & ArticleDetail fields in appendPushesToArticleDetail', () => {
    const baseDetail: ArticleDetail = {
      id: 'M.1798372886.A.FE7',
      board: 'Test',
      aid: '#1hC12345',
      author: 'alice',
      authorId: 'alice',
      title: '[測試] Nest 留言',
      category: '測試',
      cleanTitle: 'Nest 留言',
      date: 'Sun Dec 27 21:00:00 2026',
      url: 'https://www.ptt.cc/bbs/Test/M.1798372886.A.FE7.html',
      lines: [],
      pushes: [
        {
          floor: 1,
          tag: '→',
          userId: 'alice',
          content: '1F',
          segments: [{ type: 'text', text: '1F' }],
          ipDatetime: '12/27/2026 21:00',
          isOp: true,
          media: [],
          mode: 'nest',
          commentLines: [{ segments: [{ type: 'text', text: '1F' }] }],
        },
      ],
      media: [],
      stats: { total: 1, push: 0, boo: 0, arrow: 1, score: 0 },
      commentMode: 'nest',
      rating: { enabled: true, upvotes: 10, downvotes: 2, score: 8, myVote: 1, commentCount: 1 },
    };

    const deltaPushes: PushItem[] = [
      {
        floor: 3, // non-contiguous authoritative Nest floor (e.g. 2F deleted/merged)
        tag: '→',
        userId: 'bob',
        content: 'line1\nline2',
        segments: [
          { type: 'text', text: 'line1' },
          { type: 'text', text: '\n' },
          { type: 'text', text: 'line2' },
        ],
        commentLines: [
          { segments: [{ type: 'text', text: 'line1' }] },
          { segments: [{ type: 'text', text: 'line2' }] },
        ],
        ipDatetime: '12/27/2026 21:05',
        isOp: false,
        isEdited: true,
        mode: 'nest',
        media: [],
      },
      {
        floor: 4,
        tag: '→',
        userId: 'troll',
        content: '',
        segments: [],
        ipDatetime: '12/27/2026 21:06',
        isOp: false,
        isRemoved: true,
        removalReason: '離題',
        mode: 'nest',
        media: [],
      },
    ];

    const merged = appendPushesToArticleDetail(baseDetail, deltaPushes, []);
    expect(merged.commentMode).toBe('nest');
    expect(merged.rating).toEqual({
      enabled: true,
      upvotes: 10,
      downvotes: 2,
      score: 8,
      myVote: 1,
      commentCount: 3,
    });
    expect(merged.pushes).toHaveLength(3);
    expect(merged.pushes[1]).toMatchObject({
      floor: 3,
      isEdited: true,
      mode: 'nest',
    });
    expect(merged.pushes[1].commentLines).toHaveLength(2);
    expect(merged.pushes[2]).toMatchObject({
      floor: 4,
      isRemoved: true,
      removalReason: '離題',
      mode: 'nest',
    });
  });

  it('signals full article reload on poll delta failure or byte-size shrink', () => {
    expect(shouldReloadArticleOnPollDelta({ success: false })).toBe(true);
    expect(shouldReloadArticleOnPollDelta({ success: true }, 2048, 1800)).toBe(true);
    expect(shouldReloadArticleOnPollDelta({ success: true }, 2048, 2200)).toBe(false);
    expect(shouldReloadArticleOnPollDelta(null, 1000, 1000)).toBe(false);
  });
});

describe('getUtf8ByteLength', () => {
  it('computes normalized UTF-8 byte length for empty, ASCII, CRLF, CJK, and emoji', () => {
    expect(getUtf8ByteLength('')).toBe(0);
    expect(getUtf8ByteLength('hello')).toBe(5);
    expect(getUtf8ByteLength('a\r\nb\rc')).toBe(5);
    expect(getUtf8ByteLength('中'.repeat(333))).toBe(999);
    expect(getUtf8ByteLength('中'.repeat(334))).toBe(1002);
    expect(getUtf8ByteLength('😀')).toBe(4);
  });
});
