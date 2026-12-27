import React, { useEffect, useRef, useState } from 'react';
import { Download, KeyRound, Loader2, LogOut, ShieldCheck, Sparkles, User, X } from 'lucide-react';
import { pttBbsSession } from '../../bbs/session';
import { useBbsSession } from '../../hooks/useBbsSession';
import { isNativeApp } from '../../native/pttNative';
import {
  DEMO_APP_DOWNLOAD_URL,
  DEMO_READONLY_NOTICE,
  getDemoChannel,
  isDemoMode,
} from '../../lib/demoMode';

interface LoginModalProps {
  open: boolean;
  onClose: () => void;
}

export function LoginModal({ open, onClose }: LoginModalProps) {
  const bbs = useBbsSession();
  const [username, setUsername] = useState(() => pttBbsSession.getLastUsername());
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const wasAuthWhenOpenedRef = useRef(false);

  // Track whether modal was opened while already logged in (account view) vs logging in
  useEffect(() => {
    if (open) {
      wasAuthWhenOpenedRef.current = bbs.isAuthenticated;
      setLocalError(null);
      if (!username) {
        const last = pttBbsSession.getLastUsername();
        if (last) setUsername(last);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Auto-close immediately once login succeeds instead of trapping the user on the modal
  useEffect(() => {
    if (open && bbs.isAuthenticated && !wasAuthWhenOpenedRef.current) {
      onClose();
    }
  }, [open, bbs.isAuthenticated, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  if (isDemoMode()) {
    const isNightly = getDemoChannel() === 'nightly';
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                <Sparkles className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  {isNightly ? 'Nightly 網頁試用版' : '網頁試用版'}
                </h2>
                <p className="text-[0.6875rem] text-[var(--text-muted)]">純瀏覽體驗模式</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="space-y-4 p-5">
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {DEMO_READONLY_NOTICE}。
            </p>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 text-xs leading-relaxed text-[var(--text-muted)]">
              本試用版使用每日自動更新的真實 PTT 靜態快照，可直接體驗熱門文章、左右滑動切換、80 欄 NBA 計分板看板模式、站內搜尋與三種佈景主題。
            </div>
            <div className="flex flex-col gap-2">
              <a
                href={DEMO_APP_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98] hover:brightness-110"
              >
                <Download className="h-4 w-4" />
                下載 iOS / Android App
              </a>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                繼續瀏覽試用版
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isBusy = bbs.status === 'connecting' || bbs.status === 'logging_in' || bbs.isBusy;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    try {
      await pttBbsSession.login(username, password, { remember });
      setPassword('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '登入失敗');
    }
  };

  const handleSubmit2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFaCode.trim()) return;
    setLocalError(null);
    try {
      await pttBbsSession.submit2faCode(twoFaCode);
      setTwoFaCode('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '驗證碼失敗');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <User className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">PTT 帳號</h2>
              <p className="text-[0.6875rem] text-[var(--text-muted)]">
                {bbs.isAuthenticated ? '目前連線中' : '登入後即可推文與收發站內信'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="p-5">
          {bbs.isAuthenticated ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center">
                <div className="text-xs text-[var(--text-muted)]">已登入 PTT 帳號</div>
                <div className="mt-1 text-lg font-bold text-[var(--accent-strong)]">
                  {bbs.username}
                </div>
                {bbs.hasSavedCredentials && (
                  <div className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                    已啟用本機加密自動登入
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  pttBbsSession.disconnect(true);
                  onClose();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/15 py-2.5 text-sm font-semibold text-rose-400 transition active:scale-[0.98] hover:bg-rose-500/25"
              >
                <LogOut className="h-4 w-4" />
                登出並清除已儲存密碼
              </button>
            </div>
          ) : bbs.status === 'needs_kick_confirm' ? (
            <div className="space-y-4">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                偵測到其他重複登入的連線，要刪除其他連線嗎？
              </p>
              {(localError || bbs.lastError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    pttBbsSession.respondKickDuplicate(true);
                  }}
                  className="rounded-xl bg-[var(--accent)] py-2.5 text-xs font-bold text-[var(--accent-fg)] transition active:scale-[0.98]"
                >
                  刪除其他連線 (Y)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    pttBbsSession.respondKickDuplicate(false);
                  }}
                  className="rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] transition active:scale-[0.98]"
                >
                  保留並共存 (N)
                </button>
              </div>
            </div>
          ) : bbs.status === 'needs_2fa' ? (
            <form onSubmit={handleSubmit2fa} className="space-y-3">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                請輸入 PTT 兩步驟驗證碼 (6 位數字)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value)}
                placeholder="123456"
                autoFocus
                className="font-mono-num w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3.5 py-2.5 text-center text-lg tracking-[0.3em] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              {(localError || bbs.lastError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
              <button
                type="submit"
                className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98]"
              >
                提交驗證碼
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/8 px-3 py-2.5 text-[0.6875rem] leading-relaxed text-emerald-300">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {isNativeApp()
                    ? '直連 PTT 官方伺服器，密碼僅以系統 Keychain / Keystore 加密存於本機。'
                    : '密碼僅用於即時登入 PTT，不會儲存在伺服器或瀏覽器明文中。'}
                </span>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  PTT 帳號 (ID)
                </label>
                <input
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="輸入你的 PTT 帳號"
                  disabled={isBusy}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  密碼
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="輸入密碼"
                    disabled={isBusy}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2.5 pr-3.5 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              {isNativeApp() && (
                <div
                  onClick={() => setRemember((v) => !v)}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5"
                >
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      記住帳密並自動登入
                    </div>
                    <div className="text-[0.65625rem] text-[var(--text-muted)]">
                      切回背景自動重連，免重複輸入密碼
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={remember}
                    aria-label="記住帳密並自動登入"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRemember((v) => !v);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      remember ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                        remember ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              )}

              {(localError || bbs.lastError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}

              {isBusy && (
                <div className="flex items-center gap-2 text-xs text-[var(--accent-strong)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{bbs.statusMessage}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isBusy || !username.trim() || !password}
                className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98] hover:brightness-110 disabled:opacity-45"
              >
                {isBusy ? '連線登入中...' : '登入 PTT'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
