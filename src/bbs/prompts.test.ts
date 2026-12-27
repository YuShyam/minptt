import { describe, expect, it } from 'vitest';
import {
  choosePushOptionKey,
  detectBbsRestriction,
  detectDeleteRejection,
  findLatestRegularBoardArticle,
  isBoardListScreen,
  isDeleteConfirmPrompt,
  isModRemovalFormScreen,
  isPagerScreen,
  isPostCategoryPrompt,
  isPostFormScreen,
  isPostTitlePrompt,
  isPushConfirmPrompt,
  isPushTextInputPrompt,
  isReplyAdoptTitlePrompt,
  isReplyDestPrompt,
  isReplyQuotePrompt,
  parseArticleInfoFromScreen,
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

  it('detects 2026 full-screen and classic bottom-line delete prompts without false-matching article titles', () => {
    const boardWithTrickyTitles = makeScreen({
      0: '【板主:SYSOP】 測試專用看板                              看板《Test》',
      1: '[←]離開 [→]閱讀 [Ctrl-P]發表文章 [d]刪除 [z]精華區 [i]看板資訊/設定 [h]說明',
      2: '   編號   日 期 作  者       文  章  標  題                        人氣:12',
      5: '   101   12/27 tester       □ [問卦] 請確定刪除(Y/N)?[N] 文章被標記保留',
      6: '   102   12/27 tester2      □ [閒聊] 無權刪除 這不是您的文章 已鎖定',
      23: '文章選讀  (y)回應(X)推文(^X)轉錄 (=[]<>)相關主題(/?a)找標題/作者 (b)進板畫面',
    });
    expect(isDeleteConfirmPrompt(boardWithTrickyTitles)).toBe(false);
    expect(detectDeleteRejection(boardWithTrickyTitles)).toBeNull();

    // Regression: row 22 is the 20th article/pinned notice row — must NEVER trigger confirm or rejection!
    const boardWithRow22TrickyTitles = makeScreen({
      0: '【板主:SYSOP】 測試專用看板                              看板《Test》',
      1: '[←]離開 [→]閱讀 [Ctrl-P]發表文章 [d]刪除 [z]精華區 [i]看板資訊/設定 [h]說明',
      2: '   編號   日 期 作  者       文  章  標  題                        人氣:12',
      22: '    ★  !  1/19 mod          □ [公告] 板規（保留最終解釋權）請確定刪除(Y/N)?[N]',
      23: '文章選讀  (y)回應(X)推文(^X)轉錄 (=[]<>)相關主題(/?a)找標題/作者 (b)進板畫面',
    });
    expect(isDeleteConfirmPrompt(boardWithRow22TrickyTitles)).toBe(false);
    expect(detectDeleteRejection(boardWithRow22TrickyTitles)).toBeNull();

    // Even when row 23 is transiently overwritten by AID search or another vmsg(), rows 3..22 must NEVER trigger!
    const boardTransientRow23 = makeScreen({
      0: '【板主:SYSOP】 測試專用看板                              看板《Test》',
      2: '   編號   日 期 作  者       文  章  標  題                        人氣:12',
      5: '   101   12/27 tester       □ [問卦] 請確定刪除(Y/N)?[N] 移除文章 原因',
      22: '    ★  !  1/19 mod          □ [公告] 板規（保留最終解釋權）文章被標記',
      23: '搜尋文章代碼(AID): #1Kd-77xF',
    });
    expect(isDeleteConfirmPrompt(boardTransientRow23)).toBe(false);
    expect(detectDeleteRejection(boardTransientRow23)).toBeNull();
    expect(isModRemovalFormScreen(boardTransientRow23)).toBe(false);

    // Real row-23 rejection while row 22 has tricky text must report row 23's exact reason
    const boardRow23RealRejection = makeScreen({
      ...Object.fromEntries(boardTransientRow23.map((v, i) => [i, v])),
      23: '文章被置底，無法刪除，請洽板主',
    });
    expect(detectDeleteRejection(boardRow23RealRejection)).toContain('置底');

    // 2026 pttbbs full-screen modlog_form delete confirmation (rows 4..6)
    const fullScreen2026 = makeScreen({
      0: '【刪除文章】 看板《Test》',
      2: '   707   12/27 demo         □ [測試] MinPtt e2e',
      4: '刪除此文會收回稿酬 1 Ptt幣，您現在有 100 Ptt幣。',
      6: '請確定刪除(Y/N)?[N] ',
    });
    expect(isDeleteConfirmPrompt(fullScreen2026)).toBe(true);
    expect(isModRemovalFormScreen(fullScreen2026)).toBe(false);

    // Classic bottom-line delete confirmation
    const classicBottom = makeScreen({
      0: '【板主:SYSOP】 測試專用看板                              看板《Test》',
      2: '   編號   日 期 作  者       文  章  標  題                        人氣:12',
      23: '請確定刪除(Y/N)?[N] ',
    });
    expect(isDeleteConfirmPrompt(classicBottom)).toBe(true);

    // Moderator removal screen should be flagged as mod removal, not self-delete confirm
    const modRemoval = makeScreen({
      0: '【移除文章】 看板《Test》',
      2: '   707   12/27 someone      □ [測試] Other user post',
      4: '請選擇移除原因：1.廣告 2.不當用辭',
    });
    expect(isModRemovalFormScreen(modRemoval)).toBe(true);
    expect(isDeleteConfirmPrompt(modRemoval)).toBe(false);
  });

  it('detects all pttbbs del_post rejection messages on bottom lines', () => {
    expect(detectDeleteRejection(makeScreen({ 23: '文章被標記，無法刪除，請洽板主' }))).toContain('標記保留');
    expect(detectDeleteRejection(makeScreen({ 23: '此文章已標記保留' }))).toContain('標記保留');
    expect(detectDeleteRejection(makeScreen({ 23: '板規保留最終解釋權' }))).toBeNull();
    expect(detectDeleteRejection(makeScreen({ 23: '文章被置底，無法刪除，請洽板主' }))).toContain('置底');
    expect(detectDeleteRejection(makeScreen({ 23: '抱歉，本看板目前禁止自刪文章。' }))).toContain('禁止自行刪除');
    expect(detectDeleteRejection(makeScreen({ 23: '無法刪除文章，文章已被鎖定。' }))).toContain('鎖定');
    expect(detectDeleteRejection(makeScreen({ 23: '這不是您的文章，無權刪除' }))).toContain('無權刪除');
    expect(detectDeleteRejection(makeScreen({ 23: '無法刪除文章，文章已不存在，請重新進入看板。' }))).toContain('已不存在');
    expect(detectDeleteRejection(makeScreen({ 23: '您身上的Ptt幣不夠，刪除此文要 10 Ptt幣' }))).toContain('Ptt 幣');
  });

  it('finds the newest regular non-pinned article and parses Q view_postinfo overlay', () => {
    const boardWithPinned = makeScreen({
      16: '   707   12/27 alice        □ [測試] Older post',
      17: '   708   12/27 demo         □ [測試] My new post',
      18: '   709   12/27 bob          □ [測試] Another post',
      19: '    ★  !  1/19 mtdas        □ [公告] 每週六清除本板文章',
      20: '●   ★  !  9/10 hank2579     □ [公告] Test 板規',
    });
    expect(findLatestRegularBoardArticle(boardWithPinned, 'demo')).toEqual({
      articleNum: 708,
      row: 17,
      cursorRow: 20,
      isCursorOnTarget: false,
    });
    expect(findLatestRegularBoardArticle(boardWithPinned, null)).toEqual({
      articleNum: 709,
      row: 18,
      cursorRow: 20,
      isCursorOnTarget: false,
    });

    const qOverlay = makeScreen({
      13: '┌─────────────────────────────────────┐',
      14: '│ 文章代碼(AID): #1Kd-77xF (Test) [ptt.cc] [測試] Hello                │',
      15: '│ 文章網址: https://www.ptt.cc/bbs/Test/M.1419764167.A.ECF.html        │',
      16: '│ 價值:0 Ptt幣  留言:0  推:0  噓:0                                     │',
      17: '└─────────────────────────────────────┘',
    });
    expect(parseArticleInfoFromScreen(qOverlay)).toEqual({
      aid: '#1Kd-77xF',
      articleId: 'M.1419764167.A.ECF',
    });
  });
});
