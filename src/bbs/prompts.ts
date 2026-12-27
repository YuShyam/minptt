import type { PushType } from '../../shared/types';
import { aidToArticleId, articleIdToAid } from '../../shared/aid';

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
 * Returns true when rows 0..2 display PTT's board list chrome (column header or board-bar),
 * meaning rows 3..22 contain user article titles even if row 23 is overwritten by `vmsg()`
 * or an interactive prompt like `搜尋文章代碼(AID):`.
 */
function hasBoardListChrome(lines: string[]): boolean {
  const line0 = lines[0] ?? '';
  const line1 = lines[1] ?? '';
  const line2 = lines[2] ?? '';
  const hasColHeader =
    line2.includes('編號') &&
    (line2.includes('作  者') || line2.includes('作者')) &&
    (line2.includes('標  題') || line2.includes('標題'));
  return (
    hasColHeader ||
    line0.includes('【板主:') ||
    line1.includes('看板資訊/設定') ||
    line1.includes('看板設定')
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

  const hasHeader = hasBoardListChrome(lines) || header.includes('看板《');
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

/**
 * Matches PTT's article deletion confirmation prompt:
 * - Classic bottom-line prompt on row 23 (`b_lines`, overwriting the board footer)
 * - 2026 pttbbs full-screen `刪除文章` form (`!hasBoardListChrome && !isMainMenuScreen`),
 *   where `MSG_DEL_NY` (`請確定刪除(Y/N)?[N]`) renders on rows 4..8.
 * Never matches user article titles on board list rows 3..22 (including row 22 pinned notices).
 */
export function isDeleteConfirmPrompt(lines: string[]): boolean {
  if (isMainMenuScreen(lines) || isBoardListScreen(lines)) return false;
  if (hasBoardListChrome(lines)) {
    // Board articles occupy rows 3..22; classic `getdata(b_lines, ...)` writes strictly to row 23.
    const row23 = lines[23] ?? '';
    return (
      row23.includes('請確定刪除') ||
      row23.includes('確定刪除') ||
      row23.includes('確定要刪除')
    );
  }
  const bottom = getBottomPromptText(lines);
  if (
    bottom.includes('請確定刪除') ||
    bottom.includes('確定刪除') ||
    bottom.includes('確定要刪除')
  ) {
    return true;
  }
  const formArea = lines.slice(0, 16).join('\n');
  return (
    formArea.includes('請確定刪除') ||
    formArea.includes('確定刪除(Y/N)') ||
    formArea.includes('確定要刪除')
  );
}

/**
 * Matches PTT 2026 moderator removal form (`移除文章` + reason selection) when a BM presses
 * `d` on someone else's post. MinPtt only supports self-deletion and aborts moderator forms.
 */
export function isModRemovalFormScreen(lines: string[]): boolean {
  if (isBoardListScreen(lines) || isMainMenuScreen(lines) || hasBoardListChrome(lines)) {
    return false;
  }
  const full = lines.join('\n');
  return full.includes('移除文章') && (full.includes('原因') || full.includes('請確定移除') || full.includes('惡退'));
}

/**
 * Detects PTT `del_post` / `post_failed` rejection messages on row 23 (`vmsg`/`vmsgf`).
 * Never scans article titles on board list rows 3..22 (including row 22 pinned notices).
 */
export function detectDeleteRejection(lines: string[]): string | null {
  if (isBoardListScreen(lines) || isMainMenuScreen(lines)) return null;
  // On board screens where row 23 was overwritten by `vmsg()`, rows 3..22 still contain
  // article titles — inspect strictly row 23 (`b_lines`).
  const promptLine = hasBoardListChrome(lines) ? (lines[23] ?? '') : getBottomPromptText(lines);

  if (promptLine.includes('禁止自刪')) {
    return '此看板禁止自行刪除文章';
  }
  if (
    promptLine.includes('文章被標記') ||
    promptLine.includes('已被標記') ||
    promptLine.includes('標記(m)') ||
    promptLine.includes('標記保留') ||
    promptLine.includes('被保留') ||
    promptLine.includes('已保留')
  ) {
    return '此文章已被標記保留（m），無法刪除';
  }
  if (promptLine.includes('文章被置底') || promptLine.includes('已被置底') || promptLine.includes('置底(_)')) {
    return '此文章已被置底，無法刪除';
  }
  if (promptLine.includes('隱藏的文章不能刪除')) {
    return '此文章已被隱藏，無法刪除';
  }
  if (promptLine.includes('已鎖定') || promptLine.includes('已被鎖定')) {
    return '此文章已被鎖定，無法刪除';
  }
  if (promptLine.includes('無權刪除') || promptLine.includes('這不是您的文章')) {
    return '無權刪除此文章（僅能刪除本人發表的文章）';
  }
  if (promptLine.includes('文章已不存在')) {
    return '文章已不存在或已被刪除';
  }
  if (promptLine.includes('不夠') && (promptLine.includes('幣') || promptLine.includes('刪'))) {
    return 'Ptt 幣餘額不足，無法刪除此文章';
  }
  if (promptLine.includes('無法刪除')) {
    return '無法刪除此文章';
  }
  if (promptLine.includes('請回到一般模式再刪除文章')) {
    return '目前狀態無法刪除文章，請稍後重試';
  }
  return null;
}

/**
 * Inspects a board list screen (rows 3..22) and finds the newest regular (non-pinned `★`)
 * article row so post/reply metadata lookup (`Q`) never lands on pinned notices.
 * Prefers the newest regular row authored by `preferredAuthor` when visible in the bottom 5 rows.
 */
export function findLatestRegularBoardArticle(
  lines: string[],
  preferredAuthor?: string | null,
): { articleNum: number; row: number; cursorRow: number | null; isCursorOnTarget: boolean } | null {
  let cursorRow: number | null = null;
  const regularRows: Array<{
    articleNum: number;
    row: number;
    isCursor: boolean;
    author: string | null;
  }> = [];

  for (let r = 3; r <= 22; r++) {
    const line = lines[r] ?? '';
    if (!line.trim()) continue;
    if (/^\s*[●>]/.test(line)) {
      cursorRow = r;
    }
    // Skip pinned (★) rows — regular rows always begin with optional cursor + numeric index
    const numMatch = /^\s*([●>])?\s*(\d{1,7})\s+(.*)$/.exec(line);
    if (!numMatch) continue;
    const articleNum = parseInt(numMatch[2], 10);
    if (!Number.isFinite(articleNum) || articleNum <= 0) continue;
    const rest = numMatch[3];
    // Extract author right after MM/DD date column (e.g. `12/27 CMturtle     □ ...`)
    const authorMatch = /\b\d{1,2}\/\d{2}\s+([A-Za-z0-9_-]{2,16})\b/.exec(rest);
    regularRows.push({
      articleNum,
      row: r,
      isCursor: Boolean(numMatch[1]),
      author: authorMatch ? authorMatch[1] : null,
    });
  }

  if (regularRows.length === 0) return null;

  const targetAuthor = preferredAuthor?.trim().toLowerCase() || '';
  if (targetAuthor) {
    const tail = regularRows.slice(-5);
    for (let i = tail.length - 1; i >= 0; i--) {
      if (tail[i].author && tail[i].author!.toLowerCase() === targetAuthor) {
        return {
          articleNum: tail[i].articleNum,
          row: tail[i].row,
          cursorRow,
          isCursorOnTarget: tail[i].isCursor,
        };
      }
    }
  }

  const last = regularRows[regularRows.length - 1];
  return {
    articleNum: last.articleNum,
    row: last.row,
    cursorRow,
    isCursorOnTarget: last.isCursor,
  };
}

/**
 * Parses `#AID` and `M./G.` articleId from PTT's `Q` (`view_postinfo`) overlay dialog.
 */
export function parseArticleInfoFromScreen(
  lines: string[],
): { aid: string; articleId: string } | null {
  const full = lines.join('\n');

  const aidMatch =
    /(?:文章代碼\s*\(AID\)\s*[:：]\s*|┌[\s\S]*?│[^\n]*?)(#[0-9A-Za-z\-_]{8})\b/.exec(full);
  if (aidMatch) {
    const aid = aidMatch[1];
    const articleId = aidToArticleId(aid);
    if (articleId) {
      return { aid, articleId };
    }
  }

  const urlMatch =
    /https?:\/\/www\.ptt\.cc\/bbs\/[A-Za-z0-9_.-]+\/([MG]\.\d+\.A(?:\.[0-9A-Fa-f]{1,3})?)\.html/i.exec(
      full,
    );
  if (urlMatch) {
    const articleId = urlMatch[1].toUpperCase();
    const aid = articleIdToAid(articleId);
    if (aid) {
      return { aid, articleId };
    }
  }

  return null;
}

/** Compact non-PII snippet of top/bottom BBS chrome lines for troubleshooting unexpected screens. */
export function formatScreenDebugSnippet(lines: string[]): string {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 28);
  const top = clean(lines[0] ?? '') || clean(lines[1] ?? '') || '(空)';
  const bot = clean(lines[23] ?? '') || clean(lines[22] ?? '') || '(空)';
  return `頂:${top} / 底:${bot}`;
}
