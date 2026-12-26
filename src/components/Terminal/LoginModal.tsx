import React, { useState } from 'react';
import { KeyRound, Loader2, LogOut, ShieldCheck, Terminal, User, X } from 'lucide-react';
import { pttBbsSession } from '../../bbs/session';
import { useBbsSession } from '../../hooks/useBbsSession';
import { isNativeApp } from '../../native/pttNative';

interface LoginModalProps {
  open: boolean;
  onClose: () => void;
  onOpenTerminal: () => void;
}

export function LoginModal({ open, onClose, onOpenTerminal }: LoginModalProps) {
  const bbs = useBbsSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isBusy = bbs.status === 'connecting' || bbs.status === 'logging_in' || bbs.status === 'busy';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    try {
      await pttBbsSession.login(username, password);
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
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <User className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">PTT 帳號連線</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                透過官方 WebSocket (`wss://ws.ptt.cc/bbs`) 連線
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="p-5">
          {/* Privacy Badge */}
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/8 p-3 text-[11px] leading-relaxed text-emerald-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {isNativeApp() ? (
                <>
                  <strong>零伺服器原生直連模式</strong>：此 App 直接由手機透過 TLS 連線 PTT 官方伺服器，<strong>不經由任何第三方中繼</strong>，也不會儲存你的密碼。
                </>
              ) : (
                <>
                  本機／自架中繼僅作純二進位轉發並注入 Origin 標頭，<strong>不會儲存或記錄任何密碼</strong>。登入後即可在文章頁直接推文、同步我的最愛，並使用完整終端機。
                </>
              )}
            </span>
          </div>

          {bbs.status === 'logged_in' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center">
                <div className="text-xs text-[var(--text-muted)]">目前已登入帳號</div>
                <div className="mt-1 text-lg font-bold text-[var(--accent-strong)]">
                  {bbs.username}
                </div>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{bbs.statusMessage}</p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTerminal();
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                >
                  <Terminal className="h-4 w-4 text-[var(--accent-strong)]" />
                  開啟 BBS 終端機
                </button>
                <button
                  type="button"
                  onClick={() => pttBbsSession.disconnect()}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-rose-500/15 py-2.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/25"
                >
                  <LogOut className="h-4 w-4" />
                  中斷連線
                </button>
              </div>
            </div>
          ) : bbs.status === 'needs_kick_confirm' ? (
            <div className="space-y-4">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                偵測到其他重複登入的連線，要刪除其他連線嗎？
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => pttBbsSession.respondKickDuplicate(true)}
                  className="rounded-xl bg-[var(--accent)] py-2.5 text-xs font-bold text-slate-950"
                >
                  刪除其他連線 (Y)
                </button>
                <button
                  type="button"
                  onClick={() => pttBbsSession.respondKickDuplicate(false)}
                  className="rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]"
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
              <button
                type="submit"
                className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-slate-950"
              >
                提交驗證碼
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  PTT 帳號 (ID)
                </label>
                <input
                  type="text"
                  autoComplete="username"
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

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isBusy || !username.trim() || !password}
                  className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-45"
                >
                  {isBusy ? '連線登入中...' : '登入 PTT (UTF-8 模式)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTerminal();
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  改用純終端機手動連線
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
