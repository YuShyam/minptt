import type { PluginListenerHandle } from '@capacitor/core';
import type { BbsAuthStatus, MailDetail, MailSummary, PushType } from '../../shared/types';
import {
  base64ToBytes,
  bytesToBase64,
  isNativeApp,
  PttNative,
} from '../native/pttNative';
import {
  mergePagerPageLines,
  parseMailContent,
  parseMailListLines,
  parseMailPagerFooter,
} from './mailParser';
import { encodeUtf8Bytes, PttStreamDecoder } from './protocol';
import { AnsiScreen, type ScreenCell } from './screen';

export interface BbsSnapshot {
  status: BbsAuthStatus;
  username: string | null;
  statusMessage: string;
  lastError: string | null;
  rows: ScreenCell[][];
  cursor: { row: number; col: number };
  plainText: string;
  version: number;
}

type Listener = (snapshot: BbsSnapshot) => void;

const KEY_LEFT = '\x1b[D';
const KEY_PAGE_UP = '\x1b[5~';
const KEY_CTRL_X = '\x18';
const PTT_DIRECT_WSS = 'wss://ws.ptt.cc/bbs';
const PTT_REQUIRED_ORIGIN = 'https://term.ptt.cc';

export class PttBbsSession {
  private ws: WebSocket | null = null;
  private nativeConnected = false;
  private nativeHandles: PluginListenerHandle[] = [];
  private screen = new AnsiScreen();
  private decoder: PttStreamDecoder;
  private status: BbsAuthStatus = 'disconnected';
  private username: string | null = null;
  private statusMessage = '尚未連線至 PTT BBS';
  private lastError: string | null = null;
  private version = 0;
  private listeners = new Set<Listener>();
  private screenWaiters: Array<() => void> = [];
  private opLock = false;

  constructor() {
    this.decoder = new PttStreamDecoder({
      onSendRaw: (bytes) => this.sendBytes(bytes),
    });
  }

  getSnapshot(): BbsSnapshot {
    return {
      status: this.status,
      username: this.username,
      statusMessage: this.statusMessage,
      lastError: this.lastError,
      rows: this.screen.getRows(),
      cursor: this.screen.getCursor(),
      plainText: this.screen.getPlainText(),
      version: this.version,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.version++;
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      l(snap);
    }
    const waiters = this.screenWaiters.splice(0, this.screenWaiters.length);
    for (const resolve of waiters) resolve();
  }

  private setStatus(status: BbsAuthStatus, message: string, error: string | null = null): void {
    this.status = status;
    this.statusMessage = message;
    this.lastError = error;
    this.emit();
  }

  private handleIncomingBytes(bytes: Uint8Array): void {
    const text = this.decoder.feed(bytes);
    if (text) {
      this.screen.feed(text);
      if (this.status === 'connected_guest') {
        const plain = this.screen.getPlainText();
        if (plain.includes('請輸入代號')) {
          this.statusMessage = '已連線（請輸入帳號或以 guest 參觀）';
        } else if (plain.includes('【主功能表】')) {
          this.status = 'logged_in';
          this.statusMessage = '已登入 PTT 主功能表';
        }
      }
      this.emit();
    }
  }

  private resolveWebWsUrl(): string {
    const custom = typeof window !== 'undefined' ? window.localStorage.getItem('minptt_ws_url') : null;
    if (custom && /^wss?:\/\//.test(custom.trim())) {
      return custom.trim();
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/api/ws/bbs`;
  }

  private async clearNativeListeners(): Promise<void> {
    const old = this.nativeHandles.splice(0, this.nativeHandles.length);
    for (const h of old) {
      try {
        await h.remove();
      } catch {
        // ignore
      }
    }
  }

  async connect(): Promise<void> {
    if (isNativeApp()) {
      if (this.nativeConnected) return;
      await this.connectNative();
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }
    this.disconnect();
    this.screen.reset();
    this.decoder.reset();
    this.setStatus('connecting', '正在連線至 PTT WebSocket...');

    const url = this.resolveWebWsUrl();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const timeout = setTimeout(() => {
        ws.close();
        this.setStatus('error', '連線逾時', '無法連上 PTT 中繼伺服器，請確認後端服務運行中');
        reject(new Error('連線逾時'));
      }, 12_000);

      ws.onopen = () => {
        clearTimeout(timeout);
        this.setStatus('connected_guest', '已連線至 PTT，等待登入畫面...');
        resolve();
      };

      ws.onmessage = (event) => {
        const bytes =
          event.data instanceof ArrayBuffer
            ? new Uint8Array(event.data)
            : encodeUtf8Bytes(String(event.data));
        this.handleIncomingBytes(bytes);
      };

      ws.onerror = () => {
        clearTimeout(timeout);
        if (this.status === 'connecting') {
          this.setStatus('error', '連線失敗', 'WebSocket 中繼連線失敗');
          reject(new Error('WebSocket 連線失敗'));
        }
      };

      ws.onclose = () => {
        clearTimeout(timeout);
        if (this.ws === ws) {
          this.ws = null;
          this.username = null;
          if (this.status !== 'error') {
            this.setStatus('disconnected', '已中斷與 PTT 的連線');
          }
        }
      };
    });
  }

  private async connectNative(): Promise<void> {
    this.disconnect();
    await this.clearNativeListeners();
    this.screen.reset();
    this.decoder.reset();
    this.setStatus('connecting', '正在直連 PTT 官方伺服器...');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.nativeConnected = false;
        PttNative.wsClose().catch(() => {});
        this.setStatus('error', '連線逾時', '直連 PTT WebSocket 逾時，請確認網路連線');
        reject(new Error('連線逾時'));
      }, 12_000);

      Promise.all([
        PttNative.addListener('wsOpen', () => {
          clearTimeout(timeout);
          this.nativeConnected = true;
          this.setStatus('connected_guest', '已直連 PTT，等待登入畫面...');
          if (!settled) {
            settled = true;
            resolve();
          }
        }),
        PttNative.addListener('wsMessage', (ev) => {
          if (ev?.dataBase64) {
            this.handleIncomingBytes(base64ToBytes(ev.dataBase64));
          }
        }),
        PttNative.addListener('wsError', (ev) => {
          clearTimeout(timeout);
          const msg = ev?.message || '直連 PTT 發生網路錯誤';
          this.nativeConnected = false;
          if (!settled) {
            settled = true;
            this.setStatus('error', '連線失敗', msg);
            reject(new Error(msg));
          } else {
            this.setStatus('error', '連線中斷', msg);
          }
        }),
        PttNative.addListener('wsClose', () => {
          clearTimeout(timeout);
          this.nativeConnected = false;
          this.username = null;
          if (!settled) {
            settled = true;
            this.setStatus('error', '連線中斷', 'PTT 伺服器已關閉連線');
            reject(new Error('連線已關閉'));
          } else if (this.status !== 'error') {
            this.setStatus('disconnected', '已中斷與 PTT 的連線');
          }
        }),
      ])
        .then((handles) => {
          this.nativeHandles.push(...handles);
          return PttNative.wsConnect({
            url: PTT_DIRECT_WSS,
            origin: PTT_REQUIRED_ORIGIN,
          });
        })
        .catch((err) => {
          clearTimeout(timeout);
          if (!settled) {
            settled = true;
            const msg = err instanceof Error ? err.message : '無法啟動原生 WebSocket';
            this.setStatus('error', '連線失敗', msg);
            reject(new Error(msg));
          }
        });
    });
  }

  disconnect(): void {
    if (isNativeApp()) {
      this.nativeConnected = false;
      PttNative.wsClose().catch(() => {});
      void this.clearNativeListeners();
    } else if (this.ws) {
      try {
        this.ws.close(1000, 'User disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.username = null;
    this.opLock = false;
    this.setStatus('disconnected', '尚未連線至 PTT BBS');
  }

  sendBytes(bytes: Uint8Array): void {
    if (isNativeApp()) {
      if (this.nativeConnected) {
        PttNative.wsSend({ dataBase64: bytesToBase64(bytes) }).catch(() => {});
      }
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(bytes);
    }
  }

  sendRaw(text: string): void {
    this.sendBytes(encodeUtf8Bytes(text));
  }

  private async waitForCondition(
    predicate: (plain: string) => boolean,
    timeoutMs = 10_000,
  ): Promise<string> {
    const current = this.screen.getPlainText();
    if (predicate(current)) return current;

    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('等待 PTT 回應逾時，請稍後重試'));
      }, timeoutMs);

      const check = () => {
        const text = this.screen.getPlainText();
        if (predicate(text)) {
          clearTimeout(timer);
          resolve(text);
        } else {
          this.screenWaiters.push(check);
        }
      };
      this.screenWaiters.push(check);
    });
  }

  private delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  async login(username: string, password: string): Promise<void> {
    const cleanId = username.trim().replace(/,$/, '');
    if (!cleanId || !password) {
      throw new Error('請輸入帳號與密碼');
    }

    await this.connect();
    this.setStatus('logging_in', '等待 PTT 帳號提示...');

    await this.waitForCondition((t) => t.includes('請輸入代號') || t.includes('guest'), 10_000);

    // Trailing comma instructs PTT to switch output stream to UTF-8
    this.decoder.armAutoUtf8Switch();
    this.sendRaw(`${cleanId},\r`);
    this.setStatus('logging_in', '輸入密碼驗證中...');

    const afterUser = await this.waitForCondition(
      (t) => t.includes('請輸入您的密碼') || t.includes('無此帳號') || t.includes('系統過載'),
      8_000,
    );

    if (afterUser.includes('無此帳號')) {
      this.setStatus('error', '登入失敗', 'PTT 回報：無此帳號');
      throw new Error('無此帳號');
    }
    if (afterUser.includes('系統過載')) {
      this.setStatus('error', '登入失敗', 'PTT 目前系統過載，請稍後再試');
      throw new Error('系統過載');
    }

    this.sendRaw(`${password}\r`);
    this.username = cleanId;
    await this.continuePostLoginFlow();
  }

  async respondKickDuplicate(kick: boolean): Promise<void> {
    if (this.status !== 'needs_kick_confirm') return;
    this.setStatus('logging_in', kick ? '正在剔除其他重複登入...' : '保留其他連線並繼續登入...');
    this.sendRaw(kick ? 'y\r' : 'n\r');
    await this.continuePostLoginFlow();
  }

  async submit2faCode(code: string): Promise<void> {
    if (this.status !== 'needs_2fa') return;
    this.setStatus('logging_in', '提交兩步驟驗證碼...');
    this.sendRaw(`${code.trim()}\r`);
    await this.continuePostLoginFlow();
  }

  private async continuePostLoginFlow(): Promise<void> {
    for (let step = 0; step < 12; step++) {
      await this.delay(450);
      const text = await this.waitForCondition(
        (t) =>
          t.includes('【主功能表】') ||
          t.includes('(F)avorite') ||
          t.includes('密碼不對') ||
          t.includes('您想刪除其他重複登入') ||
          t.includes('兩步驟驗證') ||
          t.includes('您要刪除以上錯誤嘗試') ||
          t.includes('請按任意鍵繼續') ||
          t.includes('登入太頻繁'),
        9_000,
      );

      if (text.includes('密碼不對')) {
        this.username = null;
        this.setStatus('error', '登入失敗', '密碼不對或帳號無法登入');
        throw new Error('密碼不對');
      }
      if (text.includes('登入太頻繁')) {
        this.username = null;
        this.setStatus('error', '登入失敗', '登入太頻繁，請稍後再試');
        throw new Error('登入太頻繁');
      }
      if (text.includes('您想刪除其他重複登入')) {
        this.setStatus('needs_kick_confirm', '偵測到其他重複登入連線，是否刪除？');
        return;
      }
      if (text.includes('兩步驟驗證')) {
        this.setStatus('needs_2fa', '請輸入 PTT 兩步驟驗證碼 (2FA)');
        return;
      }
      if (text.includes('您要刪除以上錯誤嘗試')) {
        this.sendRaw('n\r');
        continue;
      }
      if (text.includes('【主功能表】') || text.includes('(F)avorite')) {
        this.decoder.setEncoding('utf-8');
        this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
        return;
      }
      if (text.includes('請按任意鍵繼續')) {
        this.sendRaw(' ');
        continue;
      }
    }

    this.setStatus('logged_in', `已連線（${this.username ?? '未知'}）`);
  }

  private async ensureMainMenu(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      const text = this.screen.getPlainText();
      if (text.includes('【主功能表】') || text.includes('(F)avorite')) return;
      this.sendRaw(KEY_LEFT);
      await this.delay(320);
    }
    const finalText = this.screen.getPlainText();
    if (!finalText.includes('【主功能表】') && !finalText.includes('(F)avorite')) {
      throw new Error('無法返回 PTT 主選單，請重新登入後再試');
    }
  }

  async fetchFavorites(): Promise<string[]> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號');
    }
    if (this.opLock) {
      throw new Error('BBS 正在執行其他操作，請稍候');
    }

    this.opLock = true;
    this.setStatus('busy', '正在同步 PTT 我的最愛...');
    try {
      await this.ensureMainMenu();
      this.sendRaw('f\r');
      await this.waitForCondition((t) => t.includes('【我的最愛】') || t.includes('看板列表'), 6_000);
      await this.delay(350);

      const collected = new Set<string>();
      const boardRowRegex = /^\s*[●ˇ\s]*\d+\s+[ˇ●\s]*([A-Za-z0-9_.-]{2,24})\s+/;

      for (let page = 0; page < 4; page++) {
        const beforeCount = collected.size;
        for (let r = 3; r <= 22; r++) {
          const line = this.screen.getLineText(r);
          const m = boardRowRegex.exec(line);
          if (m && !['目錄', '分隔線'].includes(m[1])) {
            collected.add(m[1]);
          }
        }
        this.sendRaw(' ');
        await this.delay(450);
        const afterText = this.screen.getPlainText();
        if (!afterText.includes('【我的最愛】') || (page > 0 && collected.size === beforeCount)) {
          break;
        }
      }

      this.sendRaw(KEY_LEFT);
      await this.delay(300);
      this.setStatus('logged_in', `已同步 ${collected.size} 個最愛看板`);
      return Array.from(collected);
    } catch (err) {
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }

  async pushArticle(board: string, aid: string, type: PushType, text: string): Promise<void> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號才能推文');
    }
    if (this.opLock) {
      throw new Error('BBS 正在執行其他操作，請稍候');
    }
    const cleanText = text.replace(/\r?\n/g, ' ').trim();
    if (!cleanText) {
      throw new Error('推文內容不可為空');
    }

    this.opLock = true;
    this.setStatus('busy', `正在前往 ${board} 板推文...`);

    try {
      await this.ensureMainMenu();

      this.sendRaw('s');
      await this.waitForCondition((t) => t.includes('請輸入看板名稱'), 5_000);
      this.sendRaw(`${board}\r`);
      await this.delay(450);

      for (let i = 0; i < 3; i++) {
        const t = this.screen.getPlainText();
        if (t.includes('請按任意鍵繼續')) {
          this.sendRaw(' ');
          await this.delay(350);
        } else {
          break;
        }
      }

      const aidCmd = aid.startsWith('#') ? aid : `#${aid}`;
      this.sendRaw(`${aidCmd}\r`);
      await this.delay(500);

      const boardScreen = this.screen.getPlainText();
      if (boardScreen.includes('找不到這個文章代碼')) {
        throw new Error(`在 ${board} 板找不到文章代碼 ${aidCmd}`);
      }

      this.sendRaw('X');
      const promptScreen = await this.waitForCondition(
        (t) =>
          t.includes('您覺得這篇文章') ||
          t.includes('使用 →') ||
          t.includes('禁止推薦') ||
          t.includes('太快了') ||
          t.includes('發文數不足') ||
          t.includes('登入次數不足') ||
          t.includes('只加→註解'),
        6_000,
      );

      if (
        promptScreen.includes('禁止推薦') ||
        promptScreen.includes('發文數不足') ||
        promptScreen.includes('登入次數不足')
      ) {
        this.sendRaw(' ');
        throw new Error('此看板或文章限制推文權限');
      }
      if (promptScreen.includes('太快了')) {
        this.sendRaw(' ');
        throw new Error('推文冷卻時間尚未結束，請稍候再試');
      }

      if (promptScreen.includes('您覺得這篇文章')) {
        const choice = type === 'push' ? '1' : type === 'boo' ? '2' : '3';
        this.sendRaw(choice);
        await this.delay(350);
      }

      this.sendRaw(`${cleanText}\r`);
      const confirmScreen = await this.waitForCondition(
        (t) => t.includes('確定[y/N]') || t.includes('確定[Y/n]') || t.includes('確定'),
        5_000,
      );
      if (confirmScreen.includes('確定')) {
        this.sendRaw('y\r');
        await this.delay(500);
      }

      this.sendRaw(KEY_LEFT);
      await this.delay(300);
      this.setStatus('logged_in', `推文已送出至 ${board}`);
    } catch (err) {
      this.sendRaw('\x1b[D\x1b[D');
      await this.delay(250);
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }

  private async enterMailInbox(): Promise<boolean> {
    await this.ensureMainMenu();
    this.sendRaw('m\r');
    await this.waitForCondition(
      (t) => t.includes('【電子郵件】') || t.includes('(R)ead') || t.includes('讀取信件'),
      6_000,
    );
    this.sendRaw('r\r');
    const inboxScreen = await this.waitForCondition(
      (t) =>
        t.includes('【私人信件區】') ||
        t.includes('信 件 標 題') ||
        t.includes('沒有任何信件'),
      6_000,
    );
    if (inboxScreen.includes('沒有任何信件')) {
      this.sendRaw(' ');
      await this.delay(250);
      await this.ensureMainMenu().catch(() => {});
      return false;
    }
    await this.delay(250);
    return true;
  }

  async fetchMailList(pages = 2): Promise<MailSummary[]> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號才能開啟信箱');
    }
    if (this.opLock) {
      throw new Error('正在與 PTT 同步中，請稍候');
    }

    this.opLock = true;
    this.setStatus('busy', '正在讀取 PTT 站內信...');
    try {
      const hasMail = await this.enterMailInbox();
      if (!hasMail) {
        this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
        return [];
      }

      // Jump to latest mail at the end of inbox
      this.sendRaw('$');
      await this.delay(280);

      const byIndex = new Map<number, MailSummary>();
      const maxPages = Math.max(1, Math.min(5, pages));

      for (let p = 0; p < maxPages; p++) {
        const rows: string[] = [];
        for (let r = 3; r <= 22; r++) {
          rows.push(this.screen.getLineText(r));
        }
        const parsed = parseMailListLines(rows);
        const beforeSize = byIndex.size;
        let minIdx = Infinity;
        for (const item of parsed) {
          byIndex.set(item.index, item);
          if (item.index < minIdx) minIdx = item.index;
        }
        if (p + 1 >= maxPages || minIdx <= 1 || (p > 0 && byIndex.size === beforeSize)) {
          break;
        }
        this.sendRaw(KEY_PAGE_UP);
        await this.delay(380);
      }

      await this.ensureMainMenu().catch(() => {});
      const list = Array.from(byIndex.values()).sort((a, b) => b.index - a.index);
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      return list;
    } catch (err) {
      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }

  async fetchMailDetail(
    index: number,
    fallback: { author?: string; title?: string; date?: string } = {},
  ): Promise<MailDetail> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號');
    }
    if (this.opLock) {
      throw new Error('正在與 PTT 同步中，請稍候');
    }

    this.opLock = true;
    this.setStatus('busy', `正在讀取第 ${index} 封信件...`);
    try {
      const hasMail = await this.enterMailInbox();
      if (!hasMail) {
        throw new Error('信箱目前沒有信件');
      }

      this.sendRaw(`${index}\r`);
      await this.delay(260);
      this.sendRaw('\r');

      await this.waitForCondition(
        (t) => t.includes('瀏覽 第') || t.includes('100%') || t.includes('作者'),
        6_000,
      );
      await this.delay(220);

      let accumulated: string[] = [];
      let prevEndLine: number | null = null;
      let lastFooter = '';

      for (let page = 0; page < 24; page++) {
        const pageLines: string[] = [];
        for (let r = 0; r <= 22; r++) {
          pageLines.push(this.screen.getLineText(r));
        }
        const footer = this.screen.getLineText(23);
        const status = parseMailPagerFooter(footer);

        accumulated = mergePagerPageLines(accumulated, pageLines, prevEndLine, status.startLine);
        if (status.endLine !== null) {
          prevEndLine = status.endLine;
        }

        if (status.isEnd || (page > 0 && footer === lastFooter)) {
          break;
        }
        lastFooter = footer;

        this.sendRaw(' ');
        await this.delay(320);
      }

      this.sendRaw(KEY_LEFT);
      await this.delay(220);
      await this.ensureMainMenu().catch(() => {});

      const parsed = parseMailContent(accumulated, fallback);
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      return {
        index,
        author: parsed.author,
        authorId: parsed.authorId,
        title: parsed.title,
        date: parsed.date,
        lines: parsed.bodyLines,
      };
    } catch (err) {
      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }

  async sendMail(params: {
    to: string;
    subject: string;
    body: string;
    saveCopy?: boolean;
  }): Promise<void> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號才能寄信');
    }
    if (this.opLock) {
      throw new Error('正在與 PTT 同步中，請稍候');
    }
    const recipient = params.to.trim();
    const subject = params.subject.replace(/\r?\n/g, ' ').trim();
    const body = params.body.replace(/\r\n/g, '\n');
    if (!recipient) throw new Error('請輸入收件人 PTT ID');
    if (!subject) throw new Error('請輸入信件主旨');

    this.opLock = true;
    this.setStatus('busy', `正在寄信給 ${recipient}...`);
    try {
      await this.ensureMainMenu();
      this.sendRaw('m\r');
      await this.waitForCondition(
        (t) => t.includes('【電子郵件】') || t.includes('(S)end') || t.includes('站內寄信'),
        6_000,
      );
      this.sendRaw('s\r');
      await this.waitForCondition(
        (t) => t.includes('收信人') || t.includes('使用者代號'),
        5_000,
      );
      this.sendRaw(`${recipient}\r`);

      const afterTo = await this.waitForCondition(
        (t) =>
          t.includes('主題') ||
          t.includes('無此使用者') ||
          t.includes('拒絕') ||
          t.includes('信箱已滿') ||
          t.includes('無法寄信') ||
          t.includes('【電子郵件】'),
        5_000,
      );
      if (!afterTo.includes('主題')) {
        if (afterTo.includes('信箱已滿')) throw new Error('對方信箱已滿，無法寄出');
        if (afterTo.includes('拒絕')) throw new Error('對方目前拒收站內信');
        throw new Error(`找不到使用者「${recipient}」或無法寄信`);
      }

      this.sendRaw(`${subject}\r`);
      await this.waitForCondition(
        (t) => t.includes('編輯文章') || t.includes('^X') || t.includes('Ctrl-X') || t.includes('第 1 行'),
        5_000,
      );
      await this.delay(200);

      const lines = body.split('\n');
      for (let i = 0; i < lines.length; i++) {
        this.sendRaw(`${lines[i]}\r`);
        if (i % 8 === 7) {
          await this.delay(80);
        }
      }
      await this.delay(180);

      this.sendRaw(KEY_CTRL_X);
      await this.waitForCondition(
        (t) => t.includes('檔案處理') || t.includes('儲存檔案') || t.includes('(S)'),
        5_000,
      );
      this.sendRaw('s\r');

      for (let step = 0; step < 6; step++) {
        await this.delay(360);
        const t = this.screen.getPlainText();
        if (t.includes('【電子郵件】') || t.includes('【主功能表】')) break;
        if (t.includes('請選擇簽名檔') || t.includes('選擇簽名檔')) {
          this.sendRaw('0\r');
        } else if (t.includes('自存底稿')) {
          this.sendRaw(params.saveCopy ? 'y\r' : 'n\r');
        } else if (t.includes('請按任意鍵繼續')) {
          this.sendRaw(' ');
        }
      }

      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `信件已寄出給 ${recipient}`);
    } catch (err) {
      this.sendRaw(`${KEY_CTRL_X}a\r`);
      await this.delay(250);
      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }

  async deleteMail(index: number): Promise<void> {
    if (this.status !== 'logged_in') {
      throw new Error('請先登入 PTT 帳號');
    }
    if (this.opLock) {
      throw new Error('正在與 PTT 同步中，請稍候');
    }

    this.opLock = true;
    this.setStatus('busy', '正在刪除信件...');
    try {
      const hasMail = await this.enterMailInbox();
      if (!hasMail) return;

      this.sendRaw(`${index}\r`);
      await this.delay(250);
      this.sendRaw('d');
      await this.waitForCondition(
        (t) => t.includes('確定') || t.includes('[y/N]') || t.includes('[Y/n]'),
        4_000,
      );
      this.sendRaw('y\r');
      await this.delay(400);
      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
    } catch (err) {
      await this.ensureMainMenu().catch(() => {});
      this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
      throw err;
    } finally {
      this.opLock = false;
    }
  }
}

export const pttBbsSession = new PttBbsSession();
