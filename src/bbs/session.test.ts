import { afterEach, describe, expect, it, vi } from 'vitest';
import { PttBbsSession } from './session';

class FakePttWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = FakePttWebSocket.CONNECTING;
  binaryType = 'arraybuffer';
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: ArrayBuffer | string }) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  sent: string[] = [];

  private readonly onSend: (text: string, ws: FakePttWebSocket) => void;

  constructor(onSend: (text: string, ws: FakePttWebSocket) => void) {
    this.onSend = onSend;
    queueMicrotask(() => {
      this.readyState = FakePttWebSocket.OPEN;
      this.onopen?.({});
    });
  }

  emitScreen(lines: Record<number, string>): void {
    const chunks = ['\x1b[2J'];
    for (const [rowStr, text] of Object.entries(lines)) {
      const r = Number(rowStr) + 1;
      chunks.push(`\x1b[${r};1H${text}`);
    }
    const bytes = new TextEncoder().encode(chunks.join(''));
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.onmessage?.({ data: ab });
  }

  send(data: ArrayBuffer | Uint8Array | string): void {
    const text =
      typeof data === 'string'
        ? data
        : new TextDecoder('utf-8').decode(
            data instanceof ArrayBuffer ? new Uint8Array(data) : data,
          );
    this.sent.push(text);
    queueMicrotask(() => this.onSend(text, this));
  }

  close(): void {
    this.readyState = FakePttWebSocket.CLOSED;
    this.onclose?.({});
  }
}

const MAIN_MENU_SCREEN: Record<number, string> = {
  0: '【主功能表】                     批踢踢實業坊',
  14: '                      (F)avorite     【 我 的 最愛 】',
  16: '                      (M)ail         【 私人信件區 】',
  22: '                      (G)oodbye         離開，再見…',
  23: ' 主選單  | demo | 線上100人 (h)說明',
};

const MAIL_MENU_SCREEN: Record<number, string> = {
  0: '【電子郵件】',
  5: '  (R)ead   讀取信件',
  23: ' 郵件選單',
};

const BOARD_LIST_SCREEN: Record<number, string> = {
  0: '【板主:SYSOP】 測試板                                     看板《Test》',
  1: '[→]閱讀 [z]精華區 [s]選擇看板 [b]進板 [i]看板設定',
  2: '   編號    日 期 作  者       文  章  標  題                             人氣:3',
  18: '●  707    12/27 demo         □ [測試] Hello',
  20: '    ★  !   1/19 mod          □ [公告] 水桶一年+退文起跳',
  23: ' 文章列表  (^P)發表 (y)回應 (X)推文 (d)刪除 (→)閱讀 (b)進板  (←)離開 (h)說明',
};

function installMockWs(handler: (text: string, ws: FakePttWebSocket) => void) {
  const OriginalWs = globalThis.WebSocket;
  const OriginalWindow = globalThis.window;
  let lastWs: FakePttWebSocket | null = null;

  class MockWs extends FakePttWebSocket {
    constructor() {
      super(handler);
      lastWs = this;
    }
  }

  (globalThis as unknown as Record<string, unknown>).WebSocket = MockWs;
  (globalThis as unknown as Record<string, unknown>).window = {
    location: { protocol: 'https:', host: 'localhost' },
    localStorage: {
      getItem: (k: string) => (k === 'minptt_analytics_opt_out' ? '1' : null),
      setItem: () => {},
      removeItem: () => {},
    },
  };

  return {
    getWs: () => lastWs!,
    restore: () => {
      (globalThis as unknown as Record<string, unknown>).WebSocket = OriginalWs;
      (globalThis as unknown as Record<string, unknown>).window = OriginalWindow;
    },
  };
}

describe('PttBbsSession protocol state machine', () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    vi.restoreAllMocks();
  });

  it('re-indexes cachedMailList and clears cachedMailDetails after deleteMail without resurrecting stale indices', async () => {
    let stage: 'login_user' | 'login_pass' | 'main' | 'mail_menu' | 'inbox' | 'confirm_del' =
      'login_user';
    let mails = [
      { index: 1, date: '12/25', author: 'alice', title: 'First mail' },
      { index: 2, date: '12/26', author: 'bob', title: 'Second mail' },
      { index: 3, date: '12/27', author: 'carol', title: 'Third mail' },
    ];

    const renderInbox = (): Record<number, string> => {
      const s: Record<number, string> = {
        0: '【私人信件區】',
        2: '  編號    日 期  作 者       信 件 標 題',
        23: ' 閱讀信件',
      };
      mails.forEach((m, i) => {
        s[3 + i] = `   ${String(m.index).padStart(3, ' ')}    ${m.date} ${m.author.padEnd(12, ' ')} □ ${m.title}`;
      });
      return s;
    };

    const env = installMockWs((text, ws) => {
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 'm\r') {
        stage = 'mail_menu';
        ws.emitScreen(MAIL_MENU_SCREEN);
        return;
      }
      if (stage === 'mail_menu' && text === 'r\r') {
        stage = 'inbox';
        ws.emitScreen(renderInbox());
        return;
      }
      if (stage === 'inbox') {
        if (text === '$') {
          ws.emitScreen(renderInbox());
        } else if (text === '2\r') {
          ws.emitScreen({ ...renderInbox(), 4: '●   2    12/26 bob          □ Second mail' });
        } else if (text === 'd') {
          stage = 'confirm_del';
          ws.emitScreen({ ...renderInbox(), 23: '確定要刪除嗎 [y/N]?' });
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
        return;
      }
      if (stage === 'confirm_del' && text === 'y\r') {
        // Simulate pttbbs .DIR compaction: remove #2, shift #3 -> #2
        mails = [
          { index: 1, date: '12/25', author: 'alice', title: 'First mail' },
          { index: 2, date: '12/27', author: 'carol', title: 'Third mail' },
        ];
        stage = 'inbox';
        ws.emitScreen(renderInbox());
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    // Concurrent fetchMailList calls must deduplicate via inFlightMailList and keep isAuthenticated=true
    const seenBusyAuth: boolean[] = [];
    const unsub = session.subscribe((snap) => {
      if (snap.isBusy) seenBusyAuth.push(snap.isAuthenticated);
    });
    const [listA, listB] = await Promise.all([session.fetchMailList(1), session.fetchMailList(1)]);
    unsub();

    expect(listA).toBe(listB);
    expect(listA.map((m) => [m.index, m.title])).toEqual([
      [3, 'Third mail'],
      [2, 'Second mail'],
      [1, 'First mail'],
    ]);
    expect(seenBusyAuth.length).toBeGreaterThan(0);
    expect(seenBusyAuth.every(Boolean)).toBe(true);

    // Seed a cached mail detail for #3 before deleting #2
    (session as unknown as { cachedMailDetails: Map<number, unknown> }).cachedMailDetails.set(3, {
      index: 3,
      author: 'carol',
      authorId: 'carol',
      title: 'Third mail',
      date: '12/27',
      lines: ['body'],
    });

    await session.deleteMail(2);

    // Cache must clear detail map & decrement index 3 -> 2 immediately
    expect(session.getCachedMailDetail(3)).toBeNull();
    expect(session.getCachedMailDetail(2)).toBeNull();
    expect(session.getCachedMailList().mails.map((m) => [m.index, m.title])).toEqual([
      [2, 'Third mail'],
      [1, 'First mail'],
    ]);

    // Subsequent fetchMailList must NOT resurrect old #3
    const refreshed = await session.fetchMailList(1);
    expect(refreshed.map((m) => [m.index, m.title])).toEqual([
      [2, 'Third mail'],
      [1, 'First mail'],
    ]);

    session.disconnect(false);
  });

  it('handles replyArticle with 採用原標題 on row 21, custom title, and 檔案處理 one-shot save', async () => {
    let stage = 'login_user';
    const seenCommands: string[] = [];

    const env = installMockWs((text, ws) => {
      seenCommands.push(text);
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 's') {
        stage = 'select_board';
        ws.emitScreen({ 0: '【 選擇看板 】', 1: '請輸入看板名稱(按空白鍵自動搜尋):' });
        return;
      }
      if (stage === 'select_board' && text === 'Test\r') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
        return;
      }
      if (stage === 'board') {
        if (text.startsWith('#')) {
          ws.emitScreen({ ...BOARD_LIST_SCREEN, 23: '搜尋文章代碼(AID): #1hB--asE' });
          setTimeout(() => ws.emitScreen(BOARD_LIST_SCREEN), 15);
        } else if (text === 'y') {
          stage = 'reply_dest';
          ws.emitScreen({
            ...BOARD_LIST_SCREEN,
            22: '▲ 回應至 (F)看板 (M)作者信箱 (B)二者皆是 (Q)取消？[F]',
          });
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
        return;
      }
      if (stage === 'reply_dest' && text === 'f\r') {
        stage = 'reply_adopt';
        ws.emitScreen({
          19: '發表文章於【 Test 】 看板',
          20: '原標題: Re: [測試] Hello',
          21: '採用原標題[Y/n]?',
        });
        return;
      }
      if (stage === 'reply_adopt' && text === 'n\r') {
        stage = 'reply_custom_title';
        ws.emitScreen({
          19: '發表文章於【 Test 】 看板',
          20: '原標題: Re: [測試] Hello',
          21: '採用原標題[Y/n]? n',
          22: '標題：',
        });
        return;
      }
      if (stage === 'reply_custom_title' && text.endsWith('\r')) {
        stage = 'reply_quote';
        ws.emitScreen({
          19: '發表文章於【 Test 】 看板',
          22: '請問要引用原文嗎(Y/N/All/Repost)?[Y]',
        });
        return;
      }
      if (stage === 'reply_quote' && text === 'n\r') {
        stage = 'editor';
        ws.emitScreen({ 0: '編輯文章', 23: '編輯文章 (^X)存檔 輔助說明' });
        return;
      }
      if (stage === 'editor' && text === '\x18') {
        stage = 'save_menu';
        ws.emitScreen({ 0: '檔案處理', 23: '確定要儲存檔案嗎 [S]儲存' });
        return;
      }
      if (stage === 'save_menu' && text === 's\r') {
        stage = 'sign_menu';
        ws.emitScreen({
          0: '檔案處理',
          1: '確定要儲存檔案嗎 s',
          22: '選擇簽名檔 (0=不加 x=隨機)',
        });
        return;
      }
      if (stage === 'sign_menu' && text === '0\r') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    await session.replyArticle({
      board: 'Test',
      aid: '#1hB--asE',
      title: 'Re: [測試] Custom Title',
      body: 'Reply body line',
      quoteOriginal: false,
    });

    expect(seenCommands).toContain('f\r');
    expect(seenCommands).toContain('n\r');
    expect(seenCommands).toContain('Re: [測試] Custom Title\r');
    expect(seenCommands).toContain('Reply body line\r');
    expect(seenCommands).toContain('s\r');
    expect(seenCommands).toContain('0\r');
    expect(session.getSnapshot().status).toBe('logged_in');

    session.disconnect(false);
  });

  it('returns newly published { aid, articleId } past pinned ★ notices via $ -> k -> Q', async () => {
    let stage = 'login_user';
    const seenCommands: string[] = [];

    const boardAfterPostPinnedCursor: Record<number, string> = {
      0: '【板主:SYSOP】 測試板                                     看板《Test》',
      1: '[→]閱讀 [z]精華區 [s]選擇看板 [b]進板 [i]看板設定',
      2: '   編號    日 期 作  者       文  章  標  題                             人氣:3',
      18: '   708    12/27 demo         □ [測試] New Published Post',
      19: '    ★  !   1/19 mtdas        □ [公告] 每週六清除',
      20: '●   ★  !   9/10 hank2579     □ [公告] 板規',
      23: ' 文章列表  (^P)發表 (y)回應 (X)推文 (d)刪除 (→)閱讀 (b)進板  (←)離開 (h)說明',
    };
    const boardCursorOnPost: Record<number, string> = {
      ...boardAfterPostPinnedCursor,
      18: '●  708    12/27 demo         □ [測試] New Published Post',
      20: '    ★  !   9/10 hank2579     □ [公告] 板規',
    };

    const env = installMockWs((text, ws) => {
      seenCommands.push(text);
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 's') {
        stage = 'select_board';
        ws.emitScreen({ 0: '【 選擇看板 】', 1: '請輸入看板名稱(按空白鍵自動搜尋):' });
        return;
      }
      if (stage === 'select_board' && text === 'Test\r') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
        return;
      }
      if (stage === 'board') {
        if (text === '\x10') {
          stage = 'post_cat';
          ws.emitScreen({
            19: '發表文章於【 Test 】 看板',
            21: '種類：1.閒聊 2.測試 (1-2或不選)',
          });
        } else if (text === '$') {
          ws.emitScreen(boardAfterPostPinnedCursor);
        } else if (text === 'kk') {
          ws.emitScreen(boardCursorOnPost);
        } else if (text === 'Q') {
          stage = 'q_info';
          ws.emitScreen({
            ...boardCursorOnPost,
            13: '┌─────────────────────────────────────┐',
            14: '│ 文章代碼(AID): #1Kd-77xF (Test) [ptt.cc] [測試] New Published Post   │',
            15: '│ 文章網址: https://www.ptt.cc/bbs/Test/M.1419764167.A.ECF.html        │',
            16: '└─────────────────────────────────────┘',
          });
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
        return;
      }
      if (stage === 'q_info' && text === ' ') {
        stage = 'board';
        ws.emitScreen(boardCursorOnPost);
        return;
      }
      if (stage === 'post_cat' && text === '\r') {
        stage = 'post_title';
        ws.emitScreen({ 19: '發表文章於【 Test 】 看板', 22: '標題：' });
        return;
      }
      if (stage === 'post_title' && text.endsWith('\r')) {
        stage = 'editor';
        ws.emitScreen({ 0: '編輯文章', 23: '編輯文章 (^X)存檔 輔助說明' });
        return;
      }
      if (stage === 'editor' && text === '\x18') {
        stage = 'save_menu';
        ws.emitScreen({ 0: '檔案處理', 23: '確定要儲存檔案嗎 [S]儲存' });
        return;
      }
      if (stage === 'save_menu' && text === 's\r') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    const result = await session.postArticle({
      board: 'Test',
      category: '測試',
      title: 'New Published Post',
      body: 'Body text',
    });

    expect(result).toEqual({
      aid: '#1Kd-77xF',
      articleId: 'M.1419764167.A.ECF',
    });
    expect(seenCommands).toContain('$');
    expect(seenCommands).toContain('kk');
    expect(seenCommands).toContain('Q');
    expect(session.getSnapshot().status).toBe('logged_in');

    session.disconnect(false);
  });

  it('deletes own article via 2026 full-screen form + pressanykey and handles m-marked rejection cleanly', async () => {
    let stage = 'login_user';
    let mode: 'ok_2026' | 'marked_reject' = 'ok_2026';
    const seenCommands: string[] = [];

    const env = installMockWs((text, ws) => {
      seenCommands.push(text);
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 's') {
        stage = 'select_board';
        ws.emitScreen({ 0: '【 選擇看板 】', 1: '請輸入看板名稱(按空白鍵自動搜尋):' });
        return;
      }
      if (stage === 'select_board' && text === 'Test\r') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
        return;
      }
      if (stage === 'board') {
        if (text.startsWith('#')) {
          ws.emitScreen({ ...BOARD_LIST_SCREEN, 23: '搜尋文章代碼(AID): #1Kd-77xF' });
          setTimeout(() => ws.emitScreen(BOARD_LIST_SCREEN), 15);
        } else if (text === 'd') {
          if (mode === 'marked_reject') {
            ws.emitScreen({ ...BOARD_LIST_SCREEN, 23: '文章被標記，無法刪除，請洽板主' });
          } else {
            stage = 'del_confirm';
            ws.emitScreen({
              0: '【刪除文章】 看板《Test》',
              2: '   707   12/27 demo         □ [測試] Hello',
              4: '請確定刪除(Y/N)?[N] ',
            });
          }
        } else if (text === ' ') {
          ws.emitScreen(BOARD_LIST_SCREEN);
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
        return;
      }
      if (stage === 'del_confirm' && text === 'y\r') {
        stage = 'del_done_notice';
        ws.emitScreen({
          0: '【刪除文章】 看板《Test》',
          4: '已刪除文章。',
          23: '請按任意鍵繼續',
        });
        return;
      }
      if (stage === 'del_done_notice' && text === ' ') {
        stage = 'board';
        ws.emitScreen(BOARD_LIST_SCREEN);
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    // 1. Successful deletion on 2026 full-screen form
    await session.deleteArticle('Test', '#1Kd-77xF');
    expect(seenCommands).toContain('#1Kd-77xF\r');
    expect(seenCommands).toContain('d');
    expect(seenCommands).toContain('y\r');
    expect(session.getSnapshot().status).toBe('logged_in');

    // 2. Rejection when article is m-marked
    mode = 'marked_reject';
    await expect(session.deleteArticle('Test', '#1Kd-77xF')).rejects.toThrow('標記保留');
    expect(session.getSnapshot().status).toBe('logged_in');

    session.disconnect(false);
  });

  it('fetches multi-page favorites (>4 pages, folders/separators, remembered cursor, split frame) with cache & deduplication', async () => {
    type FavEntry = { kind: 'board' | 'folder' | 'separator'; name: string };
    // Build 85 items across 5 pages:
    // - Page 1 (1..20): boards including tight 7X hidden board
    // - Page 2 (21..40): ONLY folders & separators (must NOT stop pagination early!)
    // - Pages 3..5 (41..85): remaining boards
    const favItems: FavEntry[] = [];
    for (let i = 1; i <= 85; i++) {
      if (i >= 21 && i <= 40) {
        favItems.push(i % 2 === 0 ? { kind: 'folder', name: 'MyFavFolder' } : { kind: 'separator', name: '------------' });
      } else if (i === 7) {
        favItems.push({ kind: 'board', name: 'forsale' });
      } else {
        favItems.push({ kind: 'board', name: `Board_${String(i).padStart(2, '0')}` });
      }
    }
    const expectedBoards = favItems.filter((x) => x.kind === 'board').map((x) => x.name);

    let stage: 'login_user' | 'login_pass' | 'main' | 'fav' = 'login_user';
    // Simulate PTT remembering cursor on page 2 (#21) upon entry!
    let cursorIdx = 20; // 0-based -> item #21
    let favEntriesCount = 0;

    const renderFavPage = (withFavoritesFooter = true): Record<number, string> => {
      const pageStart = Math.floor(cursorIdx / 20) * 20;
      const pageSlice = favItems.slice(pageStart, pageStart + 20);
      const s: Record<number, string> = {
        0: '【看板列表】                     批踢踢實業坊',
        1: '[y]列出全部 [→]進入 [s]找看板 [/]搜尋 [c]新文章 [S]排序 [PgUp]上頁 [PgDn]下頁',
        2: '   編號   看  板       類別   中   文   敘   述                 … 板   主',
        23: withFavoritesFooter
          ? ' 我的最愛  (a)增加看板 (d)刪除 (g)新增目錄 (M)移動位置      (←)回上層 (h)說明'
          : ' 主選單  [ 處女時 ]    12/27 週日 10:09 | demo | 線上17998人       (h)說明',
      };
      pageSlice.forEach((item, offset) => {
        const absNum = pageStart + offset + 1;
        const cur = pageStart + offset === cursorIdx ? '●' : ' ';
        if (item.kind === 'folder') {
          s[3 + offset] = `${cur}  ${String(absNum).padStart(3, ' ')}   MyFavFolder  目錄 ◇ 子目錄`;
        } else if (item.kind === 'separator') {
          s[3 + offset] = `${cur}  ${String(absNum).padStart(3, ' ')}   ------------ ---- ------------------------`;
        } else if (absNum === 7) {
          s[3 + offset] = `${cur}  ${String(absNum).padStart(3, ' ')}X  ${item.name.padEnd(12, ' ')} [隱板]  [唯讀]`;
        } else {
          s[3 + offset] = `${cur}  ${String(absNum).padStart(3, ' ')} ˇ ${item.name.padEnd(12, ' ')} 綜合 ◎說明`;
        }
      });
      return s;
    };

    const env = installMockWs((text, ws) => {
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 'f\r') {
        favEntriesCount++;
        stage = 'fav';
        // Simulate real PTT 2-chunk frame: chunk 1 has 【看板列表】 with stale 主選單 footer,
        // chunk 2 arrives shortly after with the real 我的最愛 footer!
        ws.emitScreen(renderFavPage(false));
        setTimeout(() => ws.emitScreen(renderFavPage(true)), 20);
        return;
      }
      if (stage === 'fav') {
        if (text === '\x1b[1~' || text === '1\r') {
          cursorIdx = 0;
          ws.emitScreen(renderFavPage(true));
        } else if (text === '\x1b[6~') {
          const curPageStart = Math.floor(cursorIdx / 20) * 20;
          const nextPageStart = curPageStart + 20;
          if (nextPageStart < favItems.length) {
            cursorIdx = nextPageStart;
          } else if (cursorIdx < favItems.length - 1) {
            cursorIdx = favItems.length - 1;
          } else {
            cursorIdx = 0; // wrap around like real PTT
          }
          ws.emitScreen(renderFavPage(true));
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    expect(session.getCachedFavorites()).toBeNull();

    // Concurrent calls (auto-sync + pull-to-refresh) deduplicate into a SINGLE BBS traversal
    const [resA, resB] = await Promise.all([
      session.fetchFavorites(),
      session.fetchFavorites({ force: true }),
    ]);

    expect(favEntriesCount).toBe(1);
    expect(resA).toEqual(expectedBoards);
    expect(resB).toEqual(expectedBoards);
    expect(resA).toContain('forsale');
    expect(resA).toHaveLength(65); // 85 total - 20 folders/separators on page 2
    expect(session.getCachedFavorites()).toEqual(expectedBoards);

    // Non-forced call serves instant cache without touching BBS
    const cachedCall = await session.fetchFavorites();
    expect(cachedCall).toEqual(expectedBoards);
    expect(favEntriesCount).toBe(1);

    // Forced call bypasses cache and re-fetches from PTT
    const forcedCall = await session.fetchFavorites({ force: true });
    expect(forcedCall).toEqual(expectedBoards);
    expect(favEntriesCount).toBe(2);

    // Disconnect clears favorites cache
    session.disconnect(false);
    expect(session.getCachedFavorites()).toBeNull();
  });

  it('distinguishes genuine empty favorites from navigation failure without wiping cached favorites', async () => {
    let stage: 'login_user' | 'login_pass' | 'main' | 'fav' = 'login_user';
    let mode: 'empty' | 'fail_nav' = 'empty';

    const emptyFavScreen: Record<number, string> = {
      0: '【看板列表】                     批踢踢實業坊',
      1: '[y]列出全部 [→]進入 [s]找看板 [/]搜尋 [c]新文章 [S]排序 [PgUp]上頁 [PgDn]下頁',
      2: '   編號   看  板       類別   中   文   敘   述                 … 板   主',
      23: ' 我的最愛  (a)增加看板 (d)刪除 (g)新增目錄 (M)移動位置      (←)回上層 (h)說明',
    };

    const env = installMockWs((text, ws) => {
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 'f\r') {
        if (mode === 'empty') {
          stage = 'fav';
          ws.emitScreen(emptyFavScreen);
        }
        // In fail_nav mode, PTT never enters Favorites
        return;
      }
      if (stage === 'fav' && text.includes('\x1b[D')) {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    // 1. Genuine empty favorites returns [] and caches []
    const emptyRes = await session.fetchFavorites({ force: true });
    expect(emptyRes).toEqual([]);
    expect(session.getCachedFavorites()).toEqual([]);

    // Seed cache to verify a failed refresh does NOT wipe existing favorites
    (session as unknown as { cachedFavorites: string[] }).cachedFavorites = ['Gossiping', 'NBA'];

    // 2. Navigation failure throws (with shorter timer check via fake timeout or direct disconnect)
    mode = 'fail_nav';
    vi.useFakeTimers();
    const failPromise = session.fetchFavorites({ force: true });
    const caught = failPromise.catch((e) => e as Error);
    await vi.advanceTimersByTimeAsync(7_500);
    vi.useRealTimers();

    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('無法進入 PTT 我的最愛');
    expect(session.getCachedFavorites()).toEqual(['Gossiping', 'NBA']);

    session.disconnect(false);
  });

  it('supports safe two-way addFavoriteBoard / removeFavoriteBoard with CompleteBoard echo guard & rollback', async () => {
    const knownBoards = ['Gossiping', 'NBA', 'Notebook', 'Test'];
    type Item = { kind: 'board' | 'folder'; name: string };
    const favs: Item[] = [
      { kind: 'folder', name: 'MyFavFolder' },
      { kind: 'board', name: 'Gossiping' },
      { kind: 'board', name: 'NBA' },
    ];
    let stage: 'login_user' | 'login_pass' | 'main' | 'fav' | 'add_prompt' | 'del_confirm' =
      'login_user';
    let cursorIdx = 0;
    let addBuffer = '';
    const sentLog: string[] = [];

    const renderFav = (opts: { add?: boolean; del?: boolean } = {}): Record<number, string> => {
      const s: Record<number, string> = {
        0: opts.add ? '【 增加我的最愛 】' : '【看板列表】                     批踢踢實業坊',
        1: opts.add
          ? `請輸入欲加入的看板名稱(按空白鍵自動搜尋)：${addBuffer}`
          : '[y]列出全部 [→]進入 [s]找看板 [/]搜尋 [c]新文章 [S]排序 [PgUp]上頁 [PgDn]下頁',
        2: '   編號   看  板       類別   中   文   敘   述                 … 板   主',
        23: opts.del
          ? '你確定刪除嗎? [N/y]'
          : ' 我的最愛  (a)增加看板 (d)刪除 (g)新增目錄 (M)移動位置      (←)回上層 (h)說明',
      };
      favs.forEach((item, idx) => {
        const cur = idx === cursorIdx ? '●' : ' ';
        const num = String(idx + 1).padStart(3, ' ');
        s[3 + idx] =
          item.kind === 'folder'
            ? `${cur}  ${num}   MyFavFolder  目錄 ◇ 我的資料夾`
            : `${cur}  ${num} ˇ ${item.name.padEnd(12, ' ')} 綜合 ◎說明`;
      });
      return s;
    };

    const env = installMockWs((text, ws) => {
      sentLog.push(text);
      if (stage === 'login_user' && text.includes(',')) {
        stage = 'login_pass';
        ws.emitScreen({ 20: '請輸入您的密碼：' });
        return;
      }
      if (stage === 'login_pass') {
        stage = 'main';
        ws.emitScreen(MAIN_MENU_SCREEN);
        return;
      }
      if (stage === 'main' && text === 'f\r') {
        stage = 'fav';
        ws.emitScreen(renderFav());
        return;
      }
      if (stage === 'fav') {
        if (text === '$') {
          cursorIdx = Math.max(0, favs.length - 1);
          ws.emitScreen(renderFav());
        } else if (text === '\x1b[1~') {
          cursorIdx = 0;
          ws.emitScreen(renderFav());
        } else if (/^\d+\r$/.test(text)) {
          const target = parseInt(text, 10) - 1;
          cursorIdx = Math.max(0, Math.min(favs.length - 1, target));
          ws.emitScreen(renderFav());
        } else if (text === 'a') {
          stage = 'add_prompt';
          addBuffer = '';
          ws.emitScreen(renderFav({ add: true }));
        } else if (text === 'd') {
          stage = 'del_confirm';
          ws.emitScreen(renderFav({ del: true }));
        } else if (text.includes('\x1b[D')) {
          stage = 'main';
          ws.emitScreen(MAIN_MENU_SCREEN);
        }
        return;
      }
      if (stage === 'add_prompt') {
        for (const ch of text) {
          if (ch === '\x08') {
            addBuffer = addBuffer.slice(0, -1);
          } else if (ch === '\r') {
            if (!addBuffer) {
              stage = 'fav';
              ws.emitScreen(renderFav());
              return;
            }
            const exact = knownBoards.find((b) => b.toLowerCase() === addBuffer.toLowerCase());
            const prefixMatches = knownBoards.filter((b) =>
              b.toLowerCase().startsWith(addBuffer.toLowerCase()),
            );
            const resolved = exact ?? (prefixMatches.length === 1 ? prefixMatches[0] : null);
            if (resolved) {
              const existingIdx = favs.findIndex(
                (f) => f.kind === 'board' && f.name.toLowerCase() === resolved.toLowerCase(),
              );
              if (existingIdx >= 0) {
                cursorIdx = existingIdx;
              } else {
                favs.push({ kind: 'board', name: resolved });
                cursorIdx = favs.length - 1;
              }
            }
            addBuffer = '';
            stage = 'fav';
            ws.emitScreen(renderFav());
            return;
          } else {
            // Simulate real pttbbs CompleteBoard filtering characters that have no board prefix match
            const candidate = addBuffer + ch;
            const hasPrefix = knownBoards.some((b) =>
              b.toLowerCase().startsWith(candidate.toLowerCase()),
            );
            if (hasPrefix) {
              addBuffer = candidate;
            }
          }
        }
        ws.emitScreen(renderFav({ add: true }));
        return;
      }
      if (stage === 'del_confirm') {
        if (text === 'y\r') {
          favs.splice(cursorIdx, 1);
          cursorIdx = Math.max(0, Math.min(favs.length - 1, cursorIdx));
        }
        stage = 'fav';
        ws.emitScreen(renderFav());
      }
    });
    cleanup = env.restore;

    const session = new PttBbsSession();
    const loginPromise = session.login('demo', 'secret', { remember: false });
    await new Promise((r) => setTimeout(r, 15));
    env.getWs().emitScreen({ 20: '請輸入代號，或以 guest 參觀：' });
    await loginPromise;

    // Initial fetch populates cache
    expect(await session.fetchFavorites({ force: true })).toEqual(['Gossiping', 'NBA']);

    // 1. Add 'Test' (case-insensitive input -> canonical 'Test')
    await session.addFavoriteBoard('test');
    expect(favs.map((f) => f.name)).toEqual(['MyFavFolder', 'Gossiping', 'NBA', 'Test']);
    expect(session.getCachedFavorites()).toEqual(['Gossiping', 'NBA', 'Test']);

    // 2. Reject nonexistent board BEFORE pressing Enter (CompleteBoard only echoed 'NoteBo')
    await expect(session.addFavoriteBoard('NotARealBoard999')).rejects.toThrow('找不到看板');
    expect(favs.map((f) => f.name)).toEqual(['MyFavFolder', 'Gossiping', 'NBA', 'Test']);
    expect(session.getCachedFavorites()).toEqual(['Gossiping', 'NBA', 'Test']);

    // 3. Reject prefix-only input ('NoteBo') that CompleteBoard auto-completes to 'Notebook',
    // rolling back the unintended brand-new row cleanly!
    await expect(session.addFavoriteBoard('NoteBo')).rejects.toThrow('找不到看板');
    expect(favs.map((f) => f.name)).toEqual(['MyFavFolder', 'Gossiping', 'NBA', 'Test']);
    expect(session.getCachedFavorites()).toEqual(['Gossiping', 'NBA', 'Test']);

    // 4. Remove 'Test' safely without touching folder 'MyFavFolder' or other boards
    await session.removeFavoriteBoard('Test');
    expect(favs.map((f) => f.name)).toEqual(['MyFavFolder', 'Gossiping', 'NBA']);
    expect(session.getCachedFavorites()).toEqual(['Gossiping', 'NBA']);

    // 5. Removing an absent board is a safe idempotent no-op (must NOT press 'd')
    const dCountBefore = sentLog.filter((s) => s === 'd').length;
    await session.removeFavoriteBoard('NotInFavs');
    expect(sentLog.filter((s) => s === 'd').length).toBe(dCountBefore);
    expect(favs.map((f) => f.name)).toEqual(['MyFavFolder', 'Gossiping', 'NBA']);

    session.disconnect(false);
  });
});
