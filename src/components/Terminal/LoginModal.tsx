import React, { useEffect, useRef, useState } from 'react';
import { Download, Eye, EyeOff, KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck, Sparkles, User, X } from 'lucide-react';
import { pttBbsSession } from '../../bbs/session';
import { useBbsSession } from '../../hooks/useBbsSession';
import { useSheetSwipeDismiss } from '../../hooks/useSheetSwipeDismiss';
import { useBackHandler } from '../../lib/backButton';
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
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submittingKick, setSubmittingKick] = useState<'kick' | 'keep' | null>(null);
  const [submitting2fa, setSubmitting2fa] = useState(false);
  const [reconnectingManual, setReconnectingManual] = useState(false);
  const wasAuthWhenOpenedRef = useRef(false);

  const accountState = bbs.isAuthenticated
    ? 'connected'
    : (bbs.accountState ??
      (bbs.hasSavedCredentials
        ? bbs.status === 'connecting' || bbs.status === 'logging_in'
          ? 'reconnecting'
          : 'offline_ready'
        : 'logged_out'));

  // Track whether modal was opened while already logged in (account view) vs logging in
  useEffect(() => {
    if (open) {
      wasAuthWhenOpenedRef.current = accountState === 'connected';
      setLocalError(null);
      setSubmittingKick(null);
      setSubmitting2fa(false);
      setReconnectingManual(false);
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

  const isBusy =
    !isDemoMode() &&
    (bbs.status === 'connecting' ||
      bbs.status === 'logging_in' ||
      bbs.isBusy ||
      submittingKick !== null ||
      submitting2fa ||
      reconnectingManual);

  const sheetSwipe = useSheetSwipeDismiss({
    enabled: open && !isBusy,
    onClose,
  });

  useBackHandler(open, () => {
    if (!isBusy) onClose();
    return true;
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!isBusy) onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, isBusy, onClose]);

  if (!open) return null;

  if (isDemoMode()) {
    const isNightly = getDemoChannel() === 'nightly';
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={isNightly ? 'Nightly 網頁試用版' : '網頁試用版'}
        onClick={onClose}
      >
        <div
          aria-hidden="true"
          style={sheetSwipe.backdropStyle}
          className="minptt-fade-in pointer-events-none absolute inset-0 bg-black/70 backdrop-blur-sm"
        />
        <div
          ref={sheetSwipe.sheetRef}
          style={sheetSwipe.sheetStyle}
          onClick={(e) => e.stopPropagation()}
          className="minptt-sheet-up pb-sheet-safe relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl sm:rounded-2xl sm:border sm:pb-0"
        >
          <div
            {...sheetSwipe.handleProps}
            data-sheet-grabber="true"
            className="flex w-full shrink-0 cursor-grab items-center justify-center py-3 touch-none active:cursor-grabbing sm:hidden"
          >
            <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
          </div>

          <div
            {...sheetSwipe.handleProps}
            className="flex shrink-0 cursor-grab items-center justify-between border-b border-[var(--border-subtle)] px-5 pt-0.5 pb-3.5 select-none active:cursor-grabbing sm:py-3.5"
          >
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
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div ref={sheetSwipe.scrollRef} className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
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
                className="flex min-h-[2.75rem] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98] hover:brightness-110"
              >
                <Download className="h-4 w-4" />
                下載 iOS / Android App
              </a>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[2.75rem] w-full rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                繼續瀏覽試用版
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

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

  const handleKickDuplicate = async (kick: boolean) => {
    if (submittingKick !== null || isBusy) return;
    setLocalError(null);
    setSubmittingKick(kick ? 'kick' : 'keep');
    try {
      await pttBbsSession.respondKickDuplicate(kick);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '處理重複登入失敗');
    } finally {
      setSubmittingKick(null);
    }
  };

  const handleSubmit2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFaCode.trim() || submitting2fa || isBusy) return;
    setLocalError(null);
    setSubmitting2fa(true);
    try {
      await pttBbsSession.submit2faCode(twoFaCode);
      setTwoFaCode('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '驗證碼失敗');
    } finally {
      setSubmitting2fa(false);
    }
  };

  const handleReconnectNow = async () => {
    if (reconnectingManual || isBusy) return;
    setLocalError(null);
    setReconnectingManual(true);
    try {
      const ok = await pttBbsSession.reconnectNow();
      if (!ok) {
        const latest = pttBbsSession.getSnapshot();
        if (latest.lastError) setLocalError(latest.lastError);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '重新連線失敗');
    } finally {
      setReconnectingManual(false);
    }
  };

  const displayUser = bbs.effectiveUsername || bbs.username || 'PTT 帳號';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="PTT 帳號"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        aria-hidden="true"
        style={sheetSwipe.backdropStyle}
        className="minptt-fade-in pointer-events-none absolute inset-0 bg-black/70 backdrop-blur-sm"
      />
      <div
        ref={sheetSwipe.sheetRef}
        style={sheetSwipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className="minptt-sheet-up pb-sheet-safe relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl sm:rounded-2xl sm:border sm:pb-0"
      >
        <div
          {...sheetSwipe.handleProps}
          data-sheet-grabber="true"
          className="flex w-full shrink-0 cursor-grab items-center justify-center py-3 touch-none active:cursor-grabbing sm:hidden"
        >
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Header */}
        <div
          {...sheetSwipe.handleProps}
          className="flex shrink-0 cursor-grab items-center justify-between border-b border-[var(--border-subtle)] px-5 pt-0.5 pb-3.5 select-none active:cursor-grabbing sm:py-3.5"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <User className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">PTT 帳號</h2>
              <p className="text-[0.6875rem] text-[var(--text-muted)]">
                {accountState === 'connected'
                  ? '目前連線中'
                  : accountState === 'reconnecting'
                    ? '正在自動重連 PTT…'
                    : accountState === 'offline_ready'
                      ? '已離線 · 操作時自動重連'
                      : '登入後即可推文與收發站內信'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div ref={sheetSwipe.scrollRef} className="flex-1 overflow-y-auto overscroll-contain p-5">
          {accountState === 'connected' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center">
                <div className="text-xs text-[var(--text-muted)]">已登入 PTT 帳號</div>
                <div className="mt-1 text-lg font-bold text-[var(--accent-strong)]">
                  {displayUser}
                </div>
                {bbs.hasSavedCredentials && (
                  <div className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                    已連線 · 支援背景自動重連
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
                  disabled={isBusy}
                  onClick={() => void handleKickDuplicate(true)}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2.5 text-xs font-bold text-[var(--accent-fg)] transition active:scale-[0.98] disabled:opacity-50"
                >
                  {submittingKick === 'kick' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  刪除其他連線 (Y)
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleKickDuplicate(false)}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] transition active:scale-[0.98] disabled:opacity-50"
                >
                  {submittingKick === 'keep' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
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
                disabled={isBusy}
                autoFocus
                className="font-mono-num w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3.5 py-2.5 text-center text-lg tracking-[0.3em] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
              />
              {(localError || bbs.lastError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
              <button
                type="submit"
                disabled={isBusy || !twoFaCode.trim()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98] disabled:opacity-45"
              >
                {submitting2fa && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitting2fa ? '驗證中...' : '提交驗證碼'}
              </button>
            </form>
          ) : accountState === 'reconnecting' ? (
            <div
              data-testid="login-reconnecting-state"
              className="flex flex-col items-center justify-center space-y-4 py-6 text-center"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  正在自動重連 {displayUser}…
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {bbs.statusMessage || '請稍候，正在等待 PTT 伺服器回應'}
                </p>
              </div>
              {(localError || bbs.lastError) && (
                <div className="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
              <button
                type="button"
                onClick={() => pttBbsSession.disconnect(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] transition active:scale-[0.98] hover:bg-rose-500/12 hover:text-rose-400"
              >
                <LogOut className="h-3.5 w-3.5" />
                登出並切換帳號
              </button>
            </div>
          ) : accountState === 'offline_ready' ? (
            <div data-testid="login-offline-ready-state" className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center">
                <div className="inline-flex items-center gap-1.5 text-xs text-amber-300">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400" />
                  <span>已離線 · 操作時自動重連</span>
                </div>
                <div className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                  {displayUser}
                </div>
                <div className="mt-1 text-[0.6875rem] text-[var(--text-muted)]">
                  已保留本機加密登入狀態，點擊下方即可立即重連
                </div>
              </div>
              {(localError || bbs.lastError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleReconnectNow()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-bold text-[var(--accent-fg)] transition active:scale-[0.98] hover:brightness-110 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${reconnectingManual ? 'animate-spin' : ''}`} />
                  {reconnectingManual ? '正在重連…' : '立即重連'}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => pttBbsSession.disconnect(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/12 py-2.5 text-xs font-semibold text-rose-400 transition active:scale-[0.98] hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  登出並清除密碼
                </button>
              </div>
            </div>
          ) : bbs.status === 'logging_in' ? (
            <div
              data-testid="login-loading-state"
              className="flex flex-col items-center justify-center space-y-3 py-8 text-center"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {bbs.statusMessage || '正在登入 PTT...'}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  請稍候，正在等待 PTT 伺服器回應
                </p>
              </div>
              {(localError || bbs.lastError) && (
                <div className="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {localError || bbs.lastError}
                </div>
              )}
            </div>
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
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="輸入密碼"
                    disabled={isBusy}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2.5 pr-11 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? '隱藏密碼' : '顯示密碼'}
                    className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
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
