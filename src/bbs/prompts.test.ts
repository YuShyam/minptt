import { describe, expect, it } from 'vitest';
import {
  choosePushOptionKey,
  detectBbsRestriction,
  isBoardListScreen,
  isPushConfirmPrompt,
  isPushTextInputPrompt,
} from './prompts';

function makeScreen(overrides: Record<number, string>): string[] {
  const lines = Array.from({ length: 24 }, () => '');
  for (const [row, text] of Object.entries(overrides)) {
    lines[Number(row)] = text;
  }
  return lines;
}

describe('PTT 24x80 bottom-line prompt detection (no article-title false positives)', () => {
  it('does NOT trigger water-bucket or confirm false positives from board article titles', () => {
    const testBoardScreen = makeScreen({
      0: '【板主:TestMod】測試看板                                        看板《Test》',
      1: '[←]離開 [→]閱讀 [Ctrl-P]發表文章 [d]刪除 [z]精華區 [i]看板資訊/設定 [h]說明',
      2: '   編號   日 期 作  者       文  章  標  題',
      4: '  12345   12/26 user1        [公告] 水桶名單與退文規定',
      5: '  12346   12/26 user2        [新聞] 確定參戰！禁止推薦測試',
      23: '文章選讀  (y)回應(X)推文(^X)轉錄 (=[]<>)相關主題(/?a)找標題/作者 (b)進板畫面',
    });

    expect(isBoardListScreen(testBoardScreen)).toBe(true);
    expect(detectBbsRestriction(testBoardScreen)).toBeNull();
    expect(isPushConfirmPrompt(testBoardScreen)).toBe(false);
  });

  it('detects real official PTT posting/pushing restriction prompts accurately', () => {
    const bannedScreen = makeScreen({
      23: '使用者不可發言  [按任意鍵繼續]',
    });
    expect(detectBbsRestriction(bannedScreen)).toContain('無法在此看板發言');

    const cooldownScreen = makeScreen({
      23: '◆ 禁止快速連續推文，請稍後再試 [按任意鍵繼續]',
    });
    expect(detectBbsRestriction(cooldownScreen)).toBe('RATE_LIMIT');

    const noPermScreen = makeScreen({
      10: '無法發文: 未達看板要求權限',
      23: '請按任意鍵繼續',
    });
    expect(detectBbsRestriction(noPermScreen)).toContain('權限不足');
  });

  it('detects real push confirm and comment input prompts only on bottom lines', () => {
    const inputPrompt = makeScreen({
      23: '推 cmturtle: ',
    });
    expect(isPushTextInputPrompt(inputPrompt)).toBe(true);
    expect(isPushConfirmPrompt(inputPrompt)).toBe(false);

    const confirmPrompt = makeScreen({
      23: '確定[y/N]? ',
    });
    expect(isPushConfirmPrompt(confirmPrompt)).toBe(true);

    const multilineConfirm = makeScreen({
      23: '確定要送出嗎？(y/N) ',
    });
    expect(isPushConfirmPrompt(multilineConfirm)).toBe(true);
  });

  it('chooses valid push option keys including boards that disable boo or use 只留言', () => {
    const fullLine = '您覺得這篇文章 1.值得推薦 2.給它噓聲 3.只加→註解 [1]:';
    expect(choosePushOptionKey('push', fullLine)).toBe('1');
    expect(choosePushOptionKey('boo', fullLine)).toBe('2');
    expect(choosePushOptionKey('arrow', fullLine)).toBe('3');

    const noBooLine = '您覺得這篇文章 1.值得推薦 3.只加→註解 [1]:';
    expect(choosePushOptionKey('boo', noBooLine)).toBe('1');
    expect(choosePushOptionKey('arrow', noBooLine)).toBe('3');

    const newRatingLine = '您覺得這篇文章 1.值得推薦 2.給它噓聲 3.只留言 [1]:';
    expect(choosePushOptionKey('arrow', newRatingLine)).toBe('3');
  });
});
