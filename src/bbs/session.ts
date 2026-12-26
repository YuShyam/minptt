import type { PluginListenerHandle } from '@capacitor/core';
import type { BbsAuthStatus, MailDetail, MailSummary, PushType } from '../../shared/types';
import { splitPushText } from '../../shared/aid';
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
import { AnsiScreen } from './screen';

export interface BbsSnapshot {
  status: BbsAuthStatus;
  /** True whenever the user has an active session (remains true while busy fetching mail/pushing) */
  isAuthenticated: boolean;
  /** True while an interactive BBS operation (mail, push, favorites sync) is running */
  isBusy: boolean;
  username: string | null;
  statusMessage: string;
  lastError: string | null;
  hasSavedCredentials: boolean;
  version: number;
}

type Listener = (snapshot: BbsSnapshot) => void;

const KEY_LEFT = '\x1b[D';
const KEY_PAGE_UP = '\x1b[5~';
const KEY_CTRL_P = '\x10';
const KEY_CTRL_X = '\x18';
const TELNET_NOP = new Uint8Array([255, 241]);
const PTT_DIRECT_WSS = 'wss://ws.ptt.cc/bbs';
const PTT_REQUIRED_ORIGIN = 'https://term.ptt.cc';
const LAST_USER_STORAGE_KEY = 'minptt_last_username';
const KEEPALIVE_INTERVAL_MS = 120_000;

export class PttBbsSession {
  private ws: WebSocket | null = null;
  private nativeConnected = false;
  private nativeHandles: PluginListenerHandle[] = [];
  private screen = new AnsiScreen();
  private decoder: PttStreamDecoder;
  private status: BbsAuthStatus = 'disconnected';
  private authenticated = false;
  private username: string | null = null;
  private statusMessage = '尚未連線至 PTT';
  private lastError: string | null = null;
  private hasSavedCredentials = false;
  private autoLoginSuppressed = false;
  private version = 0;
  private listeners = new Set<Listener>();
  private screenWaiters: Array<() => void> = [];
  private opLock = false;
  private opQueue: Promise<void> = Promise.resolve();
  private inFlightMailList: Promise<MailSummary[]> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private autoLoginPromise: Promise<boolean> | null = null;

  // In-memory mail cache so switching tabs or reopening a mail is 0ms instant
  private cachedMailList: MailSummary[] = [];
  private cachedMailUpdatedAt = 0;
  private cachedMailDetails = new Map<number, MailDetail>();
  private cachedMailOwner: string | null = null;

  constructor() {
    this.decoder = new PttStreamDecoder({
      onSendRaw: (bytes) => this.sendBytes(bytes),
    });
  }

  getSnapshot(): BbsSnapshot {
    return {
      status: this.status,
      isAuthenticated: this.authenticated,
      isBusy: this.status === 'busy',
      username: this.username,
      statusMessage: this.statusMessage,
      lastError: this.lastError,
      hasSavedCredentials: this.hasSavedCredentials,
      version: this.version,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getLastUsername(): string {
    try {
      return window.localStorage.getItem(LAST_USER_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  getCachedMailList(): { mails: MailSummary[]; updatedAt: number } {
    if (!this.username || this.cachedMailOwner !== this.username) {
      return { mails: [], updatedAt: 0 };
    }
    return { mails: this.cachedMailList, updatedAt: this.cachedMailUpdatedAt };
  }

  getCachedMailDetail(index: number): MailDetail | null {
    if (!this.username || this.cachedMailOwner !== this.username) return null;
    return this.cachedMailDetails.get(index) ?? null;
  }

  markCachedMailRead(index: number): void {
    this.cachedMailList = this.cachedMailList.map((m) =>
      m.index === index ? { ...m, isUnread: false } : m,
    );
  }

  private clearMailCache(): void {
    this.cachedMailList = [];
    this.cachedMailUpdatedAt = 0;
    this.cachedMailDetails.clear();
    this.cachedMailOwner = null;
    this.inFlightMailList = null;
  }

  /**
   * Runs interactive BBS operations strictly sequentially on a FIFO queue
   * instead of rejecting concurrent calls with a busy error banner.
   */
  private runQueuedOp<T>(busyMessage: string, fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.ensureAuthenticated();
      this.opLock = true;
      this.setStatus('busy', busyMessage);
      try {
        return await fn();
      } finally {
        this.opLock = false;
        if (this.authenticated && this.status === 'busy') {
          this.setStatus('logged_in', `已登入 PTT（${this.username}）`);
        }
      }
    };

    const resultPromise = this.opQueue.then(run, run);
    this.opQueue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  private emit(): void {
    this.version++;
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  private wakeWaiters(): void {
    if (this.screenWaiters.length === 0) return;
    const waiters = this.screenWaiters.splice(0, this.screenWaiters.length);
    for (const resolve of waiters) resolve();
  }

  private setStatus(status: BbsAuthStatus, message: string, error: string | null = null): void {
    const nextAuth = status === 'logged_in' || status === 'busy';
    if (
      this.status === status &&
      this.authenticated === nextAuth &&
      this.statusMessage === message &&
      this.lastError === error
    ) {
      return;
    }
    this.status = status;
    this.authenticated = nextAuth;
    this.statusMessage = message;
    this.lastError = error;
    if (nextAuth) {
      this.startKeepalive();
    } else if (status === 'disconnected' || status === 'error') {
      this.stopKeepalive();
    }
    this.emit();
  }

  private startKeepalive(): void {
    if (this.keepaliveTimer) return;
    this.keepaliveTimer = setInterval(() => {
      if (this.authenticated && !this.opLock && this.isTransportOpen()) {
        this.sendBytes(TELNET_NOP);
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private isTransportOpen(): boolean {
    if (isNativeApp()) return this.nativeConnected;
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  private handleIncomingBytes(bytes: Uint8Array): void {
    const text = this.decoder.feed(bytes);
    if (!text) return;

    this.screen.feed(text);
    // Wake protocol waiters immediately without triggering expensive React re-renders per frame!
    this.wakeWaiters();

    if (this.status === 'connected_guest') {
      const plain = this.screen.getPlainText();
      if (plain.includes('【主功能表】')) {
        this.setStatus('logged_in', '已登入 PTT');
      }
    }
  }

  private resolveWebWsUrl(): string {
    const custom =
      typeof window !== 'undefined' ? window.localStorage.getItem('minptt_ws_url') : null;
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

  /**
   * Check OS Keychain / Android Keystore for saved credentials and silently auto-login
   * when the app launches or returns from background.
   */
  async tryAutoLogin(silent = true): Promise<boolean> {
    if (!isNativeApp() || this.autoLoginSuppressed) return false;
    if (this.authenticated && this.isTransportOpen()) return true;
    if (this.autoLoginPromise) return this.autoLoginPromise;

    this.autoLoginPromise = (async () => {
      try {
        const creds = await PttNative.loadCredentials();
        const savedUser = creds?.username?.trim() || '';
        const savedPass = creds?.password || '';
        const hasCreds = Boolean(savedUser && savedPass);
        if (this.hasSavedCredentials !== hasCreds) {
          this.hasSavedCredentials = hasCreds;
          this.emit();
        }
        if (!hasCreds) return false;

        this.username = savedUser;
        await this.login(savedUser, savedPass, {
          remember: true,
          autoKeepDuplicate: true,
        });
        return this.authenticated;
      } catch {
        if (silent && this.status === 'error') {
          this.setStatus('disconnected', '尚未連線至 PTT');
        }
        return false;
      } finally {
        this.autoLoginPromise = null;
      }
    })();

    return this.autoLoginPromise;
  }

  /**
   * Called when mobile app returns to foreground; quietly restores dropped WebSocket sessions.
   */
  async handleAppResume(): Promise<void> {
    if (!isNativeApp() || this.autoLoginSuppressed) return;
    if (this.authenticated && this.isTransportOpen()) {
      this.sendBytes(TELNET_NOP);
      return;
    }
    if (this.hasSavedCredentials || this.username) {
      await this.tryAutoLogin(true);
    }
  }

  async ensureAuthenticated(): Promise<void> {
    if (this.authenticated && this.isTransportOpen()) return;
    if (this.autoLoginPromise) {
      const ok = await this.autoLoginPromise;
      if (ok && this.authenticated && this.isTransportOpen()) return;
    }
    if (isNativeApp() && !this.autoLoginSuppressed) {
      const ok = await this.tryAutoLogin(false);
      if (ok && this.authenticated && this.isTransportOpen()) return;
    }
    throw new Error('請先登入 PTT 帳號');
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
    this.teardownTransportOnly();
    this.screen.reset();
    this.decoder.reset();
    this.setStatus('connecting', '正在連線至 PTT...');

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
          this.opLock = false;
          if (this.status !== 'error') {
            this.setStatus('disconnected', '已中斷與 PTT 的連線');
          }
        }
      };
    });
  }

  private async connectNative(): Promise<void> {
    this.teardownTransportOnly();
    await this.clearNativeListeners();
    this.screen.reset();
    this.decoder.reset();
    this.setStatus('connecting', '正在連線至 PTT...');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.nativeConnected = false;
        PttNative.wsClose().catch(() => {});
        this.setStatus('error', '連線逾時', '連線至 PTT 逾時，請確認網路連線');
        reject(new Error('連線逾時'));
      }, 12_000);

      Promise.all([
        PttNative.addListener('wsOpen', () => {
          clearTimeout(timeout);
          this.nativeConnected = true;
          this.setStatus('connected_guest', '已連線，等待登入畫面...');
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
          const msg = ev?.message || '連線發生網路錯誤';
          this.nativeConnected = false;
          this.opLock = false;
          if (!settled) {
            settled = true;
            this.setStatus('error', '連線失敗', msg);
            reject(new Error(msg));
          } else {
            this.setStatus('disconnected', '連線中斷，將於操作時自動重連');
          }
        }),
        PttNative.addListener('wsClose', () => {
          clearTimeout(timeout);
          this.nativeConnected = false;
          this.opLock = false;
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
            const msg = err instanceof Error ? err.message : '無法啟動原生連線';
            this.setStatus('error', '連線失敗', msg);
            reject(new Error(msg));
          }
        });
    });
  }

  private teardownTransportOnly(): void {
    this.stopKeepalive();
    if (isNativeApp()) {
      this.nativeConnected = false;
      PttNative.wsClose().catch(() => {});
      void this.clearNativeListeners();
    } else if (this.ws) {
      try {
        this.ws.close(1000, 'Client reconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  disconnect(clearSavedCredentials = true): void {
    this.autoLoginSuppressed = true;
    this.teardownTransportOnly();
    this.username = null;
    this.opLock = false;
    this.clearMailCache();
    if (clearSavedCredentials && isNativeApp()) {
      this.hasSavedCredentials = false;
      PttNative.clearCredentials().catch(() => {});
    }
    this.setStatus('disconnected', '尚未連線至 PTT');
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

  /**
   * Resolves as soon as the screen changes relative to `snapshotBefore`, with a short settle buffer.
   */
  private async waitForScreenUpdate(snapshotBefore: string, timeoutMs = 2_500): Promise<string> {
    try {
      await this.waitForCondition((t) => t !== snapshotBefore, timeoutMs);
      await this.delay(65);
    } catch {
      // Timed out without screen change
    }
    return this.screen.getPlainText();
  }

  private delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  async login(
    username: string,
    password: string,
    opts: { remember?: boolean; autoKeepDuplicate?: boolean } = {},
  ): Promise<void> {
    const cleanId = username.trim().replace(/,$/, '');
    if (!cleanId || !password) {
      throw new Error('請輸入帳號與密碼');
    }

    this.autoLoginSuppressed = false;
    const remember = opts.remember ?? true;

    await this.connect();
    this.setStatus('logging_in', '等待 PTT 帳號提示...');

    await this.waitForCondition((t) => t.includes('請輸入代號') || t.includes('guest'), 10_000);

    // Trailing comma instructs PTT to switch output stream to UTF-8
    this.decoder.armAutoUtf8Switch();
    this.sendRaw(`${cleanId},\r`);
    this.setStatus('logging_in', '驗證密碼中...');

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
    await this.continuePostLoginFlow(Boolean(opts.autoKeepDuplicate));

    try {
      window.localStorage.setItem(LAST_USER_STORAGE_KEY, cleanId);
    } catch {
      // ignore
    }

    if (this.authenticated && isNativeApp()) {
      if (remember) {
        await PttNative.saveCredentials({ username: cleanId, password }).catch(() => {});
        this.hasSavedCredentials = true;
        this.emit();
      } else {
        await PttNative.clearCredentials().catch(() => {});
        this.hasSavedCredentials = false;
        this.emit();
      }
    }
  }

  async respondKickDuplicate(kick: boolean): Promise<void> {
    if (this.status !== 'needs_kick_confirm') return;
    this.setStatus('logging_in', kick ? '正在剔除其他重複登入...' : '保留其他連線並繼續登入...');
    this.sendRaw(kick ? 'y\r' : 'n\r');
    await this.continuePostLoginFlow(false);
  }

  async submit2faCode(code: string): Promise<void> {
    if (this.status !== 'needs_2fa') return;
    this.setStatus('logging_in', '提交兩步驟驗證碼...');
    this.sendRaw(`${code.trim()}\r`);
    await this.continuePostLoginFlow(false);
  }

  private async continuePostLoginFlow(autoKeepDuplicate: boolean): Promise<void> {
    for (let step = 0; step < 12; step++) {
      await this.delay(240);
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
        if (isNativeApp()) {
          PttNative.clearCredentials().catch(() => {});
          this.hasSavedCredentials = false;
        }
        this.setStatus('error', '登入失敗', '密碼不對或帳號無法登入');
        throw new Error('密碼不對');
      }
      if (text.includes('登入太頻繁')) {
        this.username = null;
        this.setStatus('error', '登入失敗', '登入太頻繁，請稍後再試');
        throw new Error('登入太頻繁');
      }
      if (text.includes('您想刪除其他重複登入')) {
        if (autoKeepDuplicate) {
          this.sendRaw('n\r');
          continue;
        }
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

    this.setStatus('logged_in', `已登入（${this.username ?? '未知'}）`);
  }

  private async ensureMainMenu(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      const text = this.screen.getPlainText();
      if (text.includes('【主功能表】') || text.includes('(F)avorite')) return;
      this.sendRaw(KEY_LEFT);
      await this.waitForScreenUpdate(text, 700);
    }
    const finalText = this.screen.getPlainText();
    if (!finalText.includes('【主功能表】') && !finalText.includes('(F)avorite')) {
      throw new Error('無法返回 PTT 主選單，請重新登入後再試');
    }
  }

  async fetchFavorites(): Promise<string[]> {
    return this.runQueuedOp('正在同步 PTT 我的最愛...', async () => {
      try {
        await this.ensureMainMenu();
        this.sendRaw('f\r');
        await this.waitForCondition((t) => t.includes('【我的最愛】') || t.includes('看板列表'), 6_000);
        await this.delay(140);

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
          const snap = this.screen.getPlainText();
          this.sendRaw(' ');
          const afterText = await this.waitForScreenUpdate(snap, 800);
          if (!afterText.includes('【我的最愛】') || (page > 0 && collected.size === beforeCount)) {
            break;
          }
        }

        await this.ensureMainMenu().catch(() => {});
        this.setStatus('logged_in', `已同步 ${collected.size} 個最愛看板`);
        return Array.from(collected);
      } catch (err) {
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  private async enterBoard(board: string): Promise<void> {
    await this.ensureMainMenu();
    this.sendRaw('s');
    await this.waitForCondition((t) => t.includes('請輸入看板名稱'), 5_000);
    const beforeEnter = this.screen.getPlainText();
    this.sendRaw(`${board}\r`);
    await this.waitForScreenUpdate(beforeEnter, 1_500);

    for (let i = 0; i < 4; i++) {
      const t = this.screen.getPlainText();
      if (t.includes('滿十八歲') || t.includes('滿18歲')) {
        this.sendRaw('y\r');
        await this.waitForScreenUpdate(t, 800);
      } else if (t.includes('請按任意鍵繼續') || t.includes('按任意鍵繼續')) {
        this.sendRaw(' ');
        await this.waitForScreenUpdate(t, 800);
      } else {
        break;
      }
    }
  }

  private async writeEditorAndPublish(body: string): Promise<void> {
    await this.waitForCondition(
      (t) =>
        t.includes('編輯文章') ||
        t.includes('^X') ||
        t.includes('Ctrl-X') ||
        t.includes('第 1 行') ||
        t.includes('游標移動'),
      6_000,
    );
    await this.delay(140);

    const lines = body.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      this.sendRaw(`${lines[i]}\r`);
      if (i % 8 === 7) {
        await this.delay(55);
      }
    }
    await this.delay(150);

    this.sendRaw(KEY_CTRL_X);
    await this.waitForCondition(
      (t) => t.includes('檔案處理') || t.includes('儲存檔案') || t.includes('(S)'),
      5_000,
    );
    this.sendRaw('s\r');

    for (let step = 0; step < 8; step++) {
      await this.delay(240);
      const t = this.screen.getPlainText();
      if (
        t.includes('文章選讀') ||
        t.includes('看板《') ||
        t.includes('【主功能表】') ||
        t.includes('(F)avorite')
      ) {
        break;
      }
      if (t.includes('字數不足') || t.includes('行數不足') || t.includes('文章太短')) {
        this.sendRaw(' ');
        throw new Error('文章內容過短，未達本板發文門檻');
      }
      if (t.includes('請選擇簽名檔') || t.includes('選擇簽名檔') || t.includes('簽名檔')) {
        this.sendRaw('0\r');
      } else if (t.includes('確定') && (t.includes('[y/N]') || t.includes('[Y/n]'))) {
        this.sendRaw('y\r');
      } else if (
        t.includes('請按任意鍵繼續') ||
        t.includes('按任意鍵繼續') ||
        t.includes('發表完成') ||
        t.includes('獲得')
      ) {
        this.sendRaw(' ');
      }
    }

    await this.ensureMainMenu().catch(() => {});
  }

  private detectPostRestriction(screenText: string): string | null {
    if (screenText.includes('水桶')) return '你目前在本板水桶中，無法發文或回文';
    if (screenText.includes('登入次數不足')) return '登入次數尚未達本板發文門檻';
    if (screenText.includes('發文數不足')) return '有效文章篇數尚未達本板發文門檻';
    if (screenText.includes('退文') || screenText.includes('劣文')) {
      return '退文篇數超過本板發文限制';
    }
    if (
      screenText.includes('禁止發表') ||
      screenText.includes('禁止回應') ||
      screenText.includes('唯讀') ||
      screenText.includes('無法發表') ||
      screenText.includes('不開放發文')
    ) {
      return '此看板目前不開放發表或回覆文章';
    }
    return null;
  }

  /**
   * Publish a brand-new article to a PTT board via Ctrl-P.
   */
  async postArticle(params: {
    board: string;
    category?: string;
    title: string;
    body: string;
  }): Promise<void> {
    const board = params.board.trim();
    const rawTitle = params.title.replace(/\r?\n/g, ' ').trim();
    const category = (params.category || '').replace(/[[\]\r\n]/g, '').trim();
    const body = params.body.replace(/\r\n/g, '\n');
    if (!board) throw new Error('請指定要發文的看板');
    if (!rawTitle) throw new Error('請輸入文章標題');
    if (!body.trim()) throw new Error('請輸入文章內容');

    const fullTitle =
      category && !rawTitle.startsWith('[') ? `[${category}] ${rawTitle}` : rawTitle;

    return this.runQueuedOp(`正在發表文章至 ${board} 板...`, async () => {
      try {
        await this.enterBoard(board);
        this.sendRaw(KEY_CTRL_P);

        let sentTitle = false;
        for (let step = 0; step < 8; step++) {
          const text = await this.waitForCondition(
            (t) =>
              t.includes('標題：') ||
              t.includes('標  題') ||
              t.includes('類別') ||
              t.includes('選擇文章分類') ||
              t.includes('按任意鍵繼續') ||
              t.includes('編輯文章') ||
              t.includes('^X') ||
              t.includes('Ctrl-X') ||
              Boolean(this.detectPostRestriction(t)),
            6_000,
          );

          const restriction = this.detectPostRestriction(text);
          if (restriction) {
            this.sendRaw(' ');
            throw new Error(restriction);
          }
          if (text.includes('編輯文章') || text.includes('^X') || text.includes('Ctrl-X')) {
            break;
          }
          if (text.includes('範本') && (text.includes('[Y/n]') || text.includes('[y/N]'))) {
            const snap = this.screen.getPlainText();
            this.sendRaw('n\r');
            await this.waitForScreenUpdate(snap, 800);
            continue;
          }
          if (text.includes('按任意鍵繼續')) {
            const snap = this.screen.getPlainText();
            this.sendRaw(' ');
            await this.waitForScreenUpdate(snap, 800);
            continue;
          }
          if (!sentTitle && (text.includes('標題：') || text.includes('標  題'))) {
            const snap = this.screen.getPlainText();
            this.sendRaw(`${fullTitle}\r`);
            sentTitle = true;
            await this.waitForScreenUpdate(snap, 1_200);
            continue;
          }
          if (!sentTitle && (text.includes('類別') || text.includes('分類'))) {
            const snap = this.screen.getPlainText();
            this.sendRaw('\r');
            await this.waitForScreenUpdate(snap, 900);
            continue;
          }
          await this.delay(200);
        }

        await this.writeEditorAndPublish(body);
        this.setStatus('logged_in', `已發表文章至 ${board}`);
      } catch (err) {
        this.sendRaw(`${KEY_CTRL_X}a\r`);
        await this.delay(180);
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  /**
   * Reply to an existing article via `#AID` + `y` (respond to board).
   */
  async replyArticle(params: {
    board: string;
    aid: string;
    title?: string;
    body: string;
    quoteOriginal?: boolean;
  }): Promise<void> {
    const board = params.board.trim();
    const aid = params.aid.trim();
    const customTitle = (params.title || '').replace(/\r?\n/g, ' ').trim();
    const body = params.body.replace(/\r\n/g, '\n');
    if (!board || !aid) throw new Error('缺少看板或文章代碼，無法回文');
    if (!body.trim()) throw new Error('請輸入回文內容');

    return this.runQueuedOp(`正在回覆 ${board} 板文章...`, async () => {
      try {
        await this.enterBoard(board);
        const aidCmd = aid.startsWith('#') ? aid : `#${aid}`;
        const beforeAid = this.screen.getPlainText();
        this.sendRaw(`${aidCmd}\r`);
        const boardScreen = await this.waitForScreenUpdate(beforeAid, 1_500);
        if (boardScreen.includes('找不到這個文章代碼')) {
          throw new Error(`在 ${board} 板找不到文章代碼 ${aidCmd}`);
        }

        this.sendRaw('y');
        let respondedDest = false;
        let respondedTitle = false;
        let respondedQuote = false;

        for (let step = 0; step < 10; step++) {
          const text = await this.waitForCondition(
            (t) =>
              t.includes('回應至') ||
              t.includes('(F)看板') ||
              t.includes('採用原標題') ||
              t.includes('標題：') ||
              t.includes('引用原文') ||
              t.includes('按任意鍵繼續') ||
              t.includes('編輯文章') ||
              t.includes('^X') ||
              t.includes('Ctrl-X') ||
              Boolean(this.detectPostRestriction(t)),
            6_000,
          );

          const restriction = this.detectPostRestriction(text);
          if (restriction) {
            this.sendRaw(' ');
            throw new Error(restriction);
          }
          if (text.includes('編輯文章') || text.includes('^X') || text.includes('Ctrl-X')) {
            break;
          }
          if (!respondedDest && (text.includes('回應至') || text.includes('(F)看板'))) {
            const snap = this.screen.getPlainText();
            this.sendRaw('f\r');
            respondedDest = true;
            await this.waitForScreenUpdate(snap, 900);
            continue;
          }
          if (!respondedTitle && text.includes('採用原標題')) {
            const snap = this.screen.getPlainText();
            if (customTitle) {
              this.sendRaw('n\r');
              await this.waitForCondition((t) => t.includes('標題'), 4_000);
              this.sendRaw(`${customTitle}\r`);
            } else {
              this.sendRaw('y\r');
            }
            respondedTitle = true;
            await this.waitForScreenUpdate(snap, 900);
            continue;
          }
          if (!respondedQuote && text.includes('引用原文')) {
            const snap = this.screen.getPlainText();
            this.sendRaw(params.quoteOriginal ? 'y\r' : 'n\r');
            respondedQuote = true;
            await this.waitForScreenUpdate(snap, 1_000);
            continue;
          }
          if (text.includes('按任意鍵繼續')) {
            const snap = this.screen.getPlainText();
            this.sendRaw(' ');
            await this.waitForScreenUpdate(snap, 800);
            continue;
          }
          await this.delay(200);
        }

        await this.writeEditorAndPublish(body);
        this.setStatus('logged_in', `已回文至 ${board}`);
      } catch (err) {
        this.sendRaw(`${KEY_CTRL_X}a\r`);
        await this.delay(180);
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  /**
   * Push comment(s) to an article. Automatically splits comments exceeding 46 Big5 bytes
   * into line 1 (user's chosen push/boo/arrow) + continuation lines (arrow `→`).
   */
  async pushArticle(
    board: string,
    aid: string,
    type: PushType,
    text: string,
    onProgress?: (sent: number, total: number) => void,
  ): Promise<number> {
    const chunks = splitPushText(text, 46);
    if (chunks.length === 0) {
      throw new Error('推文內容不可為空');
    }

    return this.runQueuedOp(`正在前往 ${board} 板推文...`, async () => {
      try {
        await this.enterBoard(board);

        const aidCmd = aid.startsWith('#') ? aid : `#${aid}`;
        const beforeAid = this.screen.getPlainText();
        this.sendRaw(`${aidCmd}\r`);
        const boardScreen = await this.waitForScreenUpdate(beforeAid, 1_500);

        if (boardScreen.includes('找不到這個文章代碼')) {
          throw new Error(`在 ${board} 板找不到文章代碼 ${aidCmd}`);
        }

        for (let idx = 0; idx < chunks.length; idx++) {
          const chunk = chunks[idx];
          const lineType: PushType = idx === 0 ? type : 'arrow';
          onProgress?.(idx + 1, chunks.length);
          if (chunks.length > 1) {
            this.setStatus('busy', `正在送出第 ${idx + 1}/${chunks.length} 行推文...`);
          }

          let sent = false;
          for (let attempt = 0; attempt < 2 && !sent; attempt++) {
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
              if (idx > 0 && attempt === 0) {
                // Brief cooldown wait before retrying continuation line
                await this.delay(1400);
                continue;
              }
              throw new Error(
                idx > 0
                  ? `已送出前 ${idx} 行，後續推文觸發冷卻時間`
                  : '推文冷卻時間尚未結束，請稍候再試',
              );
            }

            if (promptScreen.includes('您覺得這篇文章')) {
              const choice = lineType === 'push' ? '1' : lineType === 'boo' ? '2' : '3';
              this.sendRaw(choice);
              await this.delay(180);
            }

            this.sendRaw(`${chunk}\r`);
            const confirmScreen = await this.waitForCondition(
              (t) => t.includes('確定[y/N]') || t.includes('確定[Y/n]') || t.includes('確定'),
              5_000,
            );
            if (confirmScreen.includes('確定')) {
              const beforeConfirm = this.screen.getPlainText();
              this.sendRaw('y\r');
              await this.waitForScreenUpdate(beforeConfirm, 1_200);
            }
            sent = true;
          }

          if (idx + 1 < chunks.length) {
            await this.delay(750);
          }
        }

        await this.ensureMainMenu().catch(() => {});
        this.setStatus('logged_in', `推文已送出至 ${board}`);
        return chunks.length;
      } catch (err) {
        this.sendRaw(`${KEY_LEFT}${KEY_LEFT}`);
        await this.delay(180);
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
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
      await this.delay(120);
      await this.ensureMainMenu().catch(() => {});
      return false;
    }
    await this.delay(100);
    return true;
  }

  /**
   * Fetch latest mail list quickly (default 1 page = 20 newest mails in ~350ms,
   * cached in memory so tab switches are instant and concurrent callers share the same fetch).
   */
  async fetchMailList(pages = 1): Promise<MailSummary[]> {
    if (this.inFlightMailList) {
      return this.inFlightMailList;
    }

    const promise = this.runQueuedOp('正在同步站內信...', async () => {
      try {
        const hasMail = await this.enterMailInbox();
        if (!hasMail) {
          this.cachedMailList = [];
          this.cachedMailUpdatedAt = Date.now();
          this.cachedMailOwner = this.username;
          return [];
        }

        const beforeEnd = this.screen.getPlainText();
        this.sendRaw('$');
        await this.waitForScreenUpdate(beforeEnd, 450);

        const byIndex = new Map<number, MailSummary>();
        // Preserve previously loaded older mails when refreshing page 1
        if (this.cachedMailOwner === this.username) {
          for (const existing of this.cachedMailList) {
            byIndex.set(existing.index, existing);
          }
        }

        const maxPages = Math.max(1, Math.min(5, pages));
        let minIdx = Infinity;

        for (let p = 0; p < maxPages; p++) {
          const rows: string[] = [];
          for (let r = 3; r <= 22; r++) {
            rows.push(this.screen.getLineText(r));
          }
          const parsed = parseMailListLines(rows);
          for (const item of parsed) {
            byIndex.set(item.index, item);
            if (item.index < minIdx) minIdx = item.index;
          }
          if (p + 1 >= maxPages || minIdx <= 1) {
            break;
          }
          const beforePage = this.screen.getPlainText();
          this.sendRaw(KEY_PAGE_UP);
          const afterPage = await this.waitForScreenUpdate(beforePage, 900);
          if (afterPage === beforePage) break;
        }

        await this.ensureMainMenu().catch(() => {});
        const list = Array.from(byIndex.values()).sort((a, b) => b.index - a.index);
        this.cachedMailList = list;
        this.cachedMailUpdatedAt = Date.now();
        this.cachedMailOwner = this.username;
        return list;
      } catch (err) {
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    }).finally(() => {
      if (this.inFlightMailList === promise) {
        this.inFlightMailList = null;
      }
    });

    this.inFlightMailList = promise;
    return promise;
  }

  /**
   * Load the next older page of mails right before `beforeIndex`.
   */
  async fetchOlderMails(beforeIndex: number): Promise<MailSummary[]> {
    const target = Math.max(1, beforeIndex - 1);
    if (beforeIndex <= 1) return this.cachedMailList;

    return this.runQueuedOp('正在載入更早信件...', async () => {
      try {
        const hasMail = await this.enterMailInbox();
        if (!hasMail) return [];

        const snap = this.screen.getPlainText();
        this.sendRaw(`${target}\r`);
        await this.waitForScreenUpdate(snap, 700);

        const rows: string[] = [];
        for (let r = 3; r <= 22; r++) {
          rows.push(this.screen.getLineText(r));
        }
        const parsed = parseMailListLines(rows);
        const byIndex = new Map<number, MailSummary>();
        for (const existing of this.cachedMailList) {
          byIndex.set(existing.index, existing);
        }
        for (const item of parsed) {
          byIndex.set(item.index, item);
        }

        await this.ensureMainMenu().catch(() => {});
        const list = Array.from(byIndex.values()).sort((a, b) => b.index - a.index);
        this.cachedMailList = list;
        this.cachedMailUpdatedAt = Date.now();
        this.cachedMailOwner = this.username;
        return list;
      } catch (err) {
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  async fetchMailDetail(
    index: number,
    fallback: { author?: string; title?: string; date?: string } = {},
    refresh = false,
  ): Promise<MailDetail> {
    if (!refresh) {
      const cached = this.getCachedMailDetail(index);
      if (cached) {
        this.markCachedMailRead(index);
        return cached;
      }
    }

    return this.runQueuedOp(`正在讀取第 ${index} 封信件...`, async () => {
      if (!refresh) {
        const cachedAfterQueue = this.getCachedMailDetail(index);
        if (cachedAfterQueue) {
          this.markCachedMailRead(index);
          return cachedAfterQueue;
        }
      }
      try {
        const hasMail = await this.enterMailInbox();
        if (!hasMail) {
          throw new Error('信箱目前沒有信件');
        }

        const beforeJump = this.screen.getPlainText();
        this.sendRaw(`${index}\r`);
        await this.waitForScreenUpdate(beforeJump, 500);
        this.sendRaw('\r');

        await this.waitForCondition(
          (t) => t.includes('瀏覽 第') || t.includes('100%') || t.includes('作者'),
          6_000,
        );
        await this.delay(80);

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

          const beforeNext = this.screen.getPlainText();
          this.sendRaw(' ');
          await this.waitForScreenUpdate(beforeNext, 800);
        }

        this.sendRaw(KEY_LEFT);
        await this.delay(100);
        await this.ensureMainMenu().catch(() => {});

        const parsed = parseMailContent(accumulated, fallback);
        const detail: MailDetail = {
          index,
          author: parsed.author,
          authorId: parsed.authorId,
          title: parsed.title,
          date: parsed.date,
          lines: parsed.bodyLines,
        };
        this.cachedMailDetails.set(index, detail);
        this.cachedMailOwner = this.username;
        this.markCachedMailRead(index);
        return detail;
      } catch (err) {
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  async sendMail(params: {
    to: string;
    subject: string;
    body: string;
    saveCopy?: boolean;
  }): Promise<void> {
    const recipient = params.to.trim();
    const subject = params.subject.replace(/\r?\n/g, ' ').trim();
    const body = params.body.replace(/\r\n/g, '\n');
    if (!recipient) throw new Error('請輸入收件人 PTT ID');
    if (!subject) throw new Error('請輸入信件主旨');

    return this.runQueuedOp(`正在寄信給 ${recipient}...`, async () => {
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
          (t) =>
            t.includes('編輯文章') ||
            t.includes('^X') ||
            t.includes('Ctrl-X') ||
            t.includes('第 1 行'),
          5_000,
        );
        await this.delay(140);

        const lines = body.split('\n');
        for (let i = 0; i < lines.length; i++) {
          this.sendRaw(`${lines[i]}\r`);
          if (i % 8 === 7) {
            await this.delay(60);
          }
        }
        await this.delay(140);

        this.sendRaw(KEY_CTRL_X);
        await this.waitForCondition(
          (t) => t.includes('檔案處理') || t.includes('儲存檔案') || t.includes('(S)'),
          5_000,
        );
        this.sendRaw('s\r');

        for (let step = 0; step < 6; step++) {
          await this.delay(240);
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
        await this.delay(180);
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }

  async deleteMail(index: number): Promise<void> {
    return this.runQueuedOp('正在刪除信件...', async () => {
      try {
        const hasMail = await this.enterMailInbox();
        if (!hasMail) return;

        const beforeJump = this.screen.getPlainText();
        this.sendRaw(`${index}\r`);
        await this.waitForScreenUpdate(beforeJump, 500);
        this.sendRaw('d');
        await this.waitForCondition(
          (t) => t.includes('確定') || t.includes('[y/N]') || t.includes('[Y/n]'),
          4_000,
        );
        const beforeDel = this.screen.getPlainText();
        this.sendRaw('y\r');
        await this.waitForScreenUpdate(beforeDel, 700);

        // Update local cache immediately
        this.cachedMailDetails.delete(index);
        this.cachedMailList = this.cachedMailList.filter((m) => m.index !== index);

        await this.ensureMainMenu().catch(() => {});
      } catch (err) {
        await this.ensureMainMenu().catch(() => {});
        throw err;
      }
    });
  }
}

export const pttBbsSession = new PttBbsSession();
