import { describe, expect, it } from 'vitest';
import {
  mergePagerPageLines,
  parseMailContent,
  parseMailListLines,
  parseMailPagerFooter,
} from './mailParser';

describe('PTT mailParser', () => {
  it('parses pttbbs mail list rows with unread, marked, replied, and normal flags', () => {
    const sampleRows = [
      '●  125 + 12/26 cmturtle     □ [通知] 測試站內信',
      '   124    1/05 SYSOP        ◇ 歡迎來到批踢踢實業坊',
      '   123 m 12/24 alice        R: 關於聚餐時間',
      '   122 r 12/23 bob          □ 剛剛寄出的檔案',
      '   121 D 12/22 spammer      □ 已刪除信件',
      '                                                                                ',
    ];

    const parsed = parseMailListLines(sampleRows);
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({
      index: 125,
      date: '12/26',
      author: 'cmturtle',
      title: '[通知] 測試站內信',
      isUnread: true,
      isReply: false,
    });
    expect(parsed[1]).toMatchObject({
      index: 124,
      date: '1/05',
      author: 'SYSOP',
      title: '歡迎來到批踢踢實業坊',
      isUnread: false,
    });
    expect(parsed[2]).toMatchObject({
      index: 123,
      isMarked: true,
      isReply: true,
      title: 'Re: 關於聚餐時間',
    });
    expect(parsed[3]).toMatchObject({
      index: 122,
      isReplied: true,
    });
  });

  it('parses pttbbs pager footer line range and completion percentage', () => {
    const mid = parseMailPagerFooter('  瀏覽 第 1/2 頁 ( 52%)  目前顯示: 第 01~23 行  (y)回應');
    expect(mid).toEqual({ startLine: 1, endLine: 23, percent: 52, isEnd: false });

    const end = parseMailPagerFooter('  瀏覽 第 2/2 頁 (100%)  目前顯示: 第 18~40 行  (y)回應');
    expect(end).toEqual({ startLine: 18, endLine: 40, percent: 100, isEnd: true });
  });

  it('merges overlapping pager pages cleanly without duplicating lines', () => {
    const page1 = ['L1', 'L2', 'L3', 'L4', 'L5'];
    const page2 = ['L4', 'L5', 'L6', 'L7', 'L8'];
    expect(mergePagerPageLines(page1, page2, 5, 4)).toEqual([
      'L1',
      'L2',
      'L3',
      'L4',
      'L5',
      'L6',
      'L7',
      'L8',
    ]);
  });

  it('extracts mail header metadata and trims blank padding around body', () => {
    const raw = [
      ' 作者  alice (愛麗絲)                                                         ',
      ' 標題  [詢問] 週末有空嗎                                                       ',
      ' 時間  Sat Dec 26 21:00:00 2026                                               ',
      '───────────────────────────────────────',
      '',
      '嗨！這週末要不要一起去吃飯？',
      'https://example.com/menu',
      '',
      '--                                                                            ',
      '※ 發信站: 批踢踢實業坊(ptt.cc)',
      '',
    ];
    const detail = parseMailContent(raw);
    expect(detail.author).toBe('alice (愛麗絲)');
    expect(detail.authorId).toBe('alice');
    expect(detail.title).toBe('[詢問] 週末有空嗎');
    expect(detail.date).toBe('Sat Dec 26 21:00:00 2026');
    expect(detail.bodyLines[0]).toBe('嗨！這週末要不要一起去吃飯？');
    expect(detail.bodyLines[1]).toBe('https://example.com/menu');
  });
});
