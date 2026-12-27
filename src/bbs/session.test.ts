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
});
