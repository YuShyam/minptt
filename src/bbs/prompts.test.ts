import { describe, expect, it } from 'vitest';
import {
  choosePushOptionKey,
  detectBbsRestriction,
  isBoardListScreen,
  isPagerScreen,
  isPostCategoryPrompt,
  isPostFormScreen,
  isPostTitlePrompt,
  isPushConfirmPrompt,
  isPushTextInputPrompt,
  isReplyAdoptTitlePrompt,
  isReplyDestPrompt,
  isReplyQuotePrompt,
} from './prompts';

function makeScreen(overrides: Record<number, string>): string[] {
  const lines = Array.from({ length: 24 }, () => '');
  for (const [k, v] of Object.entries(overrides)) {
    lines[Number(k)] = v;
  }
  return lines;
}

describe('BBS 24x80 bottom-line prompt detection', () => {
  it('never triggers false water-bucket or confirm errors from board article titles', () => {
    const testBoard = makeScreen({
      0: '【板主:SYSOP】 測試專用看板                              看板《Test》',
      1: '[←]離開 [→]閱讀 [Ctrl-P]發表文章 [d]刪除 [z]精華區 [i]看板資訊/設定 [h]說明',
      2: '   編號   日 期 作  者       文  章  標  題                        人氣:12',
      5: '   101   12/26 tester       □ [公告] 水桶名單與禁止推薦說明',
      6: '   102   12/26 tester2      □ [測試] 確定要送出嗎？登入次數不足測試',
      23: '文章選讀  (y)回應(X)推文(^X)轉錄 (=[]<>)相關主題(/?a)找標題/作者 (b)進板畫面',
    });

    expect(isBoardListScreen(testBoard)).toBe(true);
    expect(detectBbsRestriction(testBoard)).toBeNull();
    expect(isPushConfirmPrompt(testBoard)).toBe(false);
    expect(isPushTextInputPrompt(testBoard)).toBe(false);
  });

  it('recognizes 2026 pttbbs board list layout with 文章列表 footer and compact cmd bar', () => {
    const board2026 = makeScreen({
      0: '【板主:SYSOP】 測試板                                     看板《Test》',
      1: '[←]離開 [→]閱讀 [z]精華區 [Tab]文摘 [s]選擇看板 [b]進板 [i]看板設定',
      2: '  編號      日 期 作  者        文  章  標  題                       人氣:5',
      23: '文章列表  [^P]發表 [y]回應 [X]留言 [d]刪除 [h]說明',
    });

    expect(isBoardListScreen(board2026)).toBe(true);
  });

  it('detects multi-page welcome screen pagers (more_doc)', () => {
    const pager = makeScreen({
      0: '歡迎來到 Test 板 進板畫面',
      23: '  瀏覽 第 1/2 頁 (50%)  目前顯示: 第 01~23 行  (y)回應(X%)推文(h)說明(←)離開',
    });
    expect(isPagerScreen(pager)).toBe(true);
    expect(isBoardListScreen(pager)).toBe(false);
  });

  it('matches post category & title prompts strictly on bottom rows (ignoring board rules)', () => {
    const postCategoryStep = makeScreen({
      5: '※ 板規提醒：發文時請務必填寫正確的標題：格式，違者刪文。',
      19: '發表文章於【 Test 】 測試看板',
      21: '種類：1.閒聊 2.測試 3.心得 (1-3或不選)',
    });
    expect(isPostCategoryPrompt(postCategoryStep)).toBe(true);
    expect(isPostTitlePrompt(postCategoryStep)).toBe(false);

    const postTitleStep = makeScreen({
      19: '發表文章於【 Test 】 測試看板',
      21: '種類：1.閒聊 2.測試 3.心得 (1-3或不選)',
      22: '標題：',
    });
    expect(isPostFormScreen(postTitleStep)).toBe(true);
    expect(isPostTitlePrompt(postTitleStep)).toBe(true);
  });

  it('detects reply adopt-title, custom title (without matching 原標題:), and quote prompts on rows 19..23', () => {
    const adoptScreen = makeScreen({
      19: '發表文章於【 Test 】 [測試] 每週定期清除本板文章 看板',
      20: '原標題: Re: [測試] MinPtt e2e',
      21: '採用原標題[Y/n]?',
    });
    expect(isReplyAdoptTitlePrompt(adoptScreen)).toBe(true);
    // CRITICAL: `原標題:` on row 20 must NOT falsely match `isPostTitlePrompt`
    expect(isPostTitlePrompt(adoptScreen)).toBe(false);
    expect(isReplyQuotePrompt(adoptScreen)).toBe(false);

    const customTitleScreen = makeScreen({
      19: '發表文章於【 Test 】 看板',
      20: '原標題: Re: [測試] MinPtt e2e',
      21: '採用原標題[Y/n]? n',
      22: '標題：',
    });
    expect(isPostTitlePrompt(customTitleScreen)).toBe(true);

    const quoteScreen = makeScreen({
      19: '發表文章於【 Test 】 看板',
      22: '請問要引用原文嗎(Y/N/All/Repost)?[Y]',
    });
    expect(isReplyQuotePrompt(quoteScreen)).toBe(true);

    const destScreen = makeScreen({
      22: '▲ 回應至 (F)看板 (M)作者信箱 (B)二者皆是 (Q)取消？[F]',
    });
    expect(isReplyDestPrompt(destScreen)).toBe(true);
  });

  it('detects real restrictions on bottom prompt lines and official post error banners', () => {
    const fastPush = makeScreen({
      23: '◆ 禁止快速連續推文，請稍候再試',
    });
    expect(detectBbsRestriction(fastPush)).toBe('RATE_LIMIT');

    const noPerm = makeScreen({
      10: '無法發文: 未達看板要求權限',
      23: '請按任意鍵繼續',
    });
    expect(detectBbsRestriction(noPerm)).toContain('權限不足');

    const silenced = makeScreen({
      23: '使用者不可發言',
    });
    expect(detectBbsRestriction(silenced)).toContain('無法在此看板發言');
  });

  it('detects push input prompt and confirmation strictly on bottom lines', () => {
    const inputPrompt = makeScreen({
      23: '推 cmturtle: ',
    });
    expect(isPushTextInputPrompt(inputPrompt)).toBe(true);
    expect(isPushConfirmPrompt(inputPrompt)).toBe(false);

    const confirmPrompt = makeScreen({
      23: '推 cmturtle: 測試推文                                         確定[y/N]?',
    });
    expect(isPushConfirmPrompt(confirmPrompt)).toBe(true);
  });

  it('chooses the exact option key supported by the board push prompt', () => {
    expect(choosePushOptionKey('push', '您覺得這篇文章 1.值得推薦 2.給它噓聲 3.只加→註解 [1]?')).toBe('1');
    expect(choosePushOptionKey('boo', '您覺得這篇文章 1.值得推薦 2.給它噓聲 3.只加→註解 [1]?')).toBe('2');
    expect(choosePushOptionKey('arrow', '您覺得這篇文章 1.值得推薦 3.只留言 [1]?')).toBe('3');
    // Fallback when downvoting is disabled on a board
    expect(choosePushOptionKey('boo', '您覺得這篇文章 1.值得推薦 3.只加→註解 [1]?')).toBe('1');
  });
});
