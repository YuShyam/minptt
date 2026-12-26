import type { PushType } from '../../shared/types';

/**
 * Pure screen-detection helpers for PTT's 24x80 BBS terminal.
 *
 * CRITICAL INVARIANT:
 * Lines 3..21 of a board list contain user-authored article titles (which routinely
 * contain words like "水桶", "確定", "分類", "禁止推薦"). Prompt and error detection
 * MUST inspect only the bottom prompt lines (22..23) or exact official PTT full-screen
 * markers so article titles can NEVER trigger false positives.
 */

export function getBottomPromptText(lines: string[]): string {
  const l22 = lines[22] ?? '';
  const l23 = lines[23] ?? '';
  return `${l22}\n${l23}`;
}

export function isMainMenuScreen(lines: string[]): boolean {
  const full = lines.join('\n');
  return (
    full.includes('離開，再見') ||
    full.includes('【主功能表】') ||
    full.includes('(F)avorite')
  );
}

/**
 * Matches both classic and 2026 ptt/pttbbs board list screens using header (0..2) and footer (23).
 */
export function isBoardListScreen(lines: string[]): boolean {
  if (isMainMenuScreen(lines)) return false;
  const line0 = lines[0] ?? '';
  const line1 = lines[1] ?? '';
  const line2 = lines[2] ?? '';
  const header = `${line0}\n${line1}\n${line2}`;
  const footer = lines[23] ?? '';

  const hasColHeader =
    line2.includes('編號') &&
    (line2.includes('作  者') || line2.includes('作者')) &&
    (line2.includes('標  題') || line2.includes('標題'));
  const hasHeader =
    hasColHeader ||
    header.includes('看板資訊/設定') ||
    header.includes('看板設定') ||
    header.includes('看板《') ||
    line0.includes('【板主:');
  const hasFooter =
    footer.includes('文章選讀') ||
    footer.includes('文章列表') ||
    footer.includes('系列文章') ||
    footer.includes('相關主題') ||
    footer.includes('進板') ||
    footer.includes('評分') ||
    footer.includes('找作者') ||
    footer.includes('發表');
  return hasHeader && hasFooter;
}

/** Matches multi-page pttbbs `more_doc()` pagers (board welcome screens & post notices). */
export function isPagerScreen(lines: string[]): boolean {
  const bottom = getBottomPromptText(lines);
  return bottom.includes('瀏覽') && bottom.includes('頁');
}

/** Matches the `發表文章於【 ... 】` header inside post/reply form screens (rows 18..21). */
export function isPostFormScreen(lines: string[]): boolean {
  if (isBoardListScreen(lines) || isMainMenuScreen(lines)) return false;
  return lines.slice(18, 22).join('\n').includes('發表文章於【');
}

/** Matches the post category line (`種類：1.閒聊 ...`) strictly on bottom rows 19..22. */
export function isPostCategoryPrompt(lines: string[]): boolean {
  const area = lines.slice(19, 23).join('\n');
  return area.includes('種類：') || area.includes('種類:') || area.includes('或不選)');
}

/** Matches the post/reply title input prompt strictly on rows 19..23 (never `原標題:` or board rules). */
export function isPostTitlePrompt(lines: string[]): boolean {
  return lines.slice(19, 24).some((line) => /^\s*(?:新)?標\s*題\s*[:：]/.test(line));
}

/** Matches reply destination prompt (`回應至 (F)看板 ...`) on bottom rows 21..23. */
export function isReplyDestPrompt(lines: string[]): boolean {
  const area = lines.slice(21, 24).join('\n');
  return area.includes('回應至') || area.includes('(F)看板');
}

/** Matches `採用原標題[Y/n]?` on reply form rows 19..23 (never board article titles). */
export function isReplyAdoptTitlePrompt(lines: string[]): boolean {
  if (!isPostFormScreen(lines)) return false;
  return lines.slice(19, 24).join('\n').includes('採用原標題');
}

/** Matches `請問要引用原文嗎` on reply form rows 19..23 (never board article titles). */
export function isReplyQuotePrompt(lines: string[]): boolean {
  if (isBoardListScreen(lines) || isMainMenuScreen(lines)) return false;
  return lines.slice(19, 24).join('\n').includes('引用原文');
}

export function isEditorScreen(lines: string[]): boolean {
  const top = lines[0] ?? '';
  const bottom = `${lines[22] ?? ''}\n${lines[23] ?? ''}`;
  return (
    bottom.includes('編輯文章') ||
    bottom.includes('^X') ||
    bottom.includes('Ctrl-X') ||
    bottom.includes('輔助說明') ||
    bottom.includes('游標移動') ||
    top.includes('編輯文章')
  );
}

export function isNewMultilineCommentScreen(lines: string[]): boolean {
  const full = lines.join('\n');
  return full.includes('請輸入留言 (可多行') || full.includes('請輸入留言(可多行');
}

export function isPushConfirmPrompt(lines: string[]): boolean {
  const bottom = getBottomPromptText(lines);
  return (
    bottom.includes('確定[y/N]') ||
    bottom.includes('確定[Y/n]') ||
    bottom.includes('確定要送出嗎')
  );
}

export function isPushTextInputPrompt(lines: string[]): boolean {
  const line23 = lines[23] ?? '';
  const line22 = lines[22] ?? '';
  const check = `${line22}\n${line23}`;
  if (check.includes('您覺得這篇')) return false;
  return (
    /[推噓→]\s*[A-Za-z0-9_]+\s*[:：]/.test(check) ||
    check.includes('使用 →') ||
    check.includes('請輸入留言')
  );
}

/**
 * Detects real PTT posting/pushing restrictions without false-matching article titles.
 * Returns `'RATE_LIMIT'` for fast-push cooldowns, a user-facing Traditional Chinese message
 * for permission restrictions, or `null` if no restriction is shown.
 */
export function detectBbsRestriction(lines: string[]): 'RATE_LIMIT' | string | null {
  const bottom = getBottomPromptText(lines);
  const full = lines.join('\n');

  // Exact official PTT error banners (not present in normal article titles)
  if (full.includes('無法發文: 未達看板要求權限')) {
    return '權限不足，尚未達本板發文門檻';
  }
  if (bottom.includes('使用者不可發言') || (!isBoardListScreen(lines) && full.includes('使用者不可發言'))) {
    return '你目前無法在此看板發言（可能水桶中或未達發文資格）';
  }

  // Bottom prompt line (22..23) checks only — never scan article titles on lines 3..21!
  if (
    bottom.includes('禁止快速連續推文') ||
    bottom.includes('禁止短時間內大量推文') ||
    bottom.includes('太快了')
  ) {
    return 'RATE_LIMIT';
  }
  if (bottom.includes('禁止推薦') || bottom.includes('抱歉, 禁止推薦')) {
    return '此看板或文章禁止推文';
  }
  if (bottom.includes('登入次數不足')) {
    return '登入次數尚未達本板權限門檻';
  }
  if (bottom.includes('發文數不足')) {
    return '有效文章篇數尚未達本板權限門檻';
  }
  if (bottom.includes('退文篇數過多') || bottom.includes('劣文')) {
    return '退文篇數超過本板限制';
  }
  if (
    bottom.includes('禁止發表') ||
    bottom.includes('禁止回應') ||
    bottom.includes('不開放發文') ||
    bottom.includes('唯讀')
  ) {
    return '此看板目前不開放發表或回覆文章';
  }

  return null;
}

/**
 * Selects the exact single-character option key ('1' | '2' | '3') supported by the
 * current board's push prompt line (mirrors PyPtt `_choose_comment_type`).
 */
export function choosePushOptionKey(pushType: PushType, promptLine: string): string {
  const available: Partial<Record<PushType, string>> = {};
  let firstAvailable = '';

  if (promptLine.includes('值得推薦')) {
    available.push = '1';
    if (!firstAvailable) firstAvailable = '1';
  }
  if (promptLine.includes('給它噓聲')) {
    available.boo = '2';
    if (!firstAvailable) firstAvailable = '2';
  }
  if (promptLine.includes('只加→註解') || promptLine.includes('只留言')) {
    available.arrow = '3';
    if (!firstAvailable) firstAvailable = '3';
  }

  return available[pushType] ?? firstAvailable ?? (pushType === 'push' ? '1' : pushType === 'boo' ? '2' : '3');
}

/** Compact non-PII snippet of top/bottom BBS chrome lines for troubleshooting unexpected screens. */
export function formatScreenDebugSnippet(lines: string[]): string {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 28);
  const top = clean(lines[0] ?? '') || clean(lines[1] ?? '') || '(空)';
  const bot = clean(lines[23] ?? '') || clean(lines[22] ?? '') || '(空)';
  return `頂:${top} / 底:${bot}`;
}
