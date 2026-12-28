import { describe, expect, it } from 'vitest';
import type { ArticleLine } from '../../shared/types';
import { extractEditableBody, findOriginFooterStartIndex } from './articleEditUtils';

function toArticleLines(rawLines: readonly string[]): ArticleLine[] {
  return rawLines.map((text) => ({
    segments: text ? [{ type: 'text', text }] : [],
  }));
}

describe('articleEditUtils', () => {
  it('strips standard trailing origin footer and preceding -- separator', () => {
    const lines = [
      '第一行內文',
      '第二行內文',
      '',
      '--',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 114.34.238.12 (臺灣)',
      '※ 文章網址: https://www.ptt.cc/bbs/Test/M.1700000000.A.001.html',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(3);
    expect(extractEditableBody(toArticleLines(lines))).toBe('第一行內文\n第二行內文');
  });

  it('strips crossposted article footers (※ user:轉錄至看板 ...) cleanly', () => {
    const lines = [
      '原文內容',
      '--',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4',
      '※ 文章網址: https://www.ptt.cc/bbs/Test/M.1700000000.A.001.html',
      '※ alice_99:轉錄至看板 Gossiping                                 12/27 10:00',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(1);
    expect(extractEditableBody(toArticleLines(lines))).toBe('原文內容');
  });

  it('strips edited and forwarded footer lines (※ 編輯:, ※ 轉錄者:)', () => {
    const lines = [
      '轉錄文章內容',
      '--',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4',
      '※ 轉錄者: bob (1.2.3.5 臺灣), 12/27/2026 11:00:00',
      '※ 編輯: bob (1.2.3.5 臺灣), 12/27/2026 11:05:00',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(1);
    expect(extractEditableBody(toArticleLines(lines))).toBe('轉錄文章內容');
  });

  it('tolerates blank lines inside the footer block and between -- and origin meta', () => {
    const lines = [
      '內文',
      '',
      '--',
      '',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4',
      '',
      '※ 文章網址: https://www.ptt.cc/bbs/Test/M.1700000000.A.001.html',
      '',
      '※ carol:轉錄至看板 Baseball                                    12/27 12:00',
      '',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(2);
    expect(extractEditableBody(toArticleLines(lines))).toBe('內文');
  });

  it('does not consume an earlier body -- divider when separated by non-blank text', () => {
    const lines = [
      '段落一',
      '--',
      '段落二',
      '',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(4);
    expect(extractEditableBody(toArticleLines(lines))).toBe('段落一\n--\n段落二');
  });

  it('returns -1 and preserves full text when no footer is present', () => {
    const lines = ['純文字第一行', '純文字第二行', ''];
    expect(findOriginFooterStartIndex(lines)).toBe(-1);
    expect(extractEditableBody(toArticleLines(lines))).toBe('純文字第一行\n純文字第二行\n');
  });

  it('preserves quoted ※ 發信站: inside the article body', () => {
    const lines = [
      '這篇引用了原文：',
      '※ 引述《alice》之銘言：',
      ': ※ 發信站: 批踢踢實業坊(ptt.cc)',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 9.9.9.9',
      '上面是引用的，這行才是結語。',
      '',
      '--',
      '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4',
      '※ 文章網址: https://www.ptt.cc/bbs/Test/M.1700000000.A.001.html',
    ];
    expect(findOriginFooterStartIndex(lines)).toBe(6);
    expect(extractEditableBody(toArticleLines(lines))).toBe(
      [
        '這篇引用了原文：',
        '※ 引述《alice》之銘言：',
        ': ※ 發信站: 批踢踢實業坊(ptt.cc)',
        '※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 9.9.9.9',
        '上面是引用的，這行才是結語。',
      ].join('\n'),
    );
  });
});
