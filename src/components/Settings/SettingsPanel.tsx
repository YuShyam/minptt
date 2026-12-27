import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  ChevronDown,
  Database,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  PenSquare,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Type,
  User,
  X,
} from 'lucide-react';
import {
  useAppStore,
  type AppTheme,
  type FontSizeScale,
  type HotFeedLayout,
} from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { pttBbsSession } from '../../bbs/session';
import { isNativeApp, openExternalUrl } from '../../native/pttNative';
import {
  DEMO_APP_DOWNLOAD_URL,
  DEMO_READONLY_NOTICE,
  DEMO_SITE_URL,
  formatSnapshotTimestamp,
  getDemoChannel,
  isDemoMode,
} from '../../lib/demoMode';
import { getLoadedDemoSnapshotMeta } from '../../lib/demoSnapshot';
import {
  isAnalyticsDisabledByBuild,
  isAnalyticsOptedOut,
  setAnalyticsOptOut,
} from '../../lib/analytics';
import {
  getCachedDeviceSignatureLine,
  resolveDeviceSignatureLine,
  SIGNATURE_SEPARATOR,
} from '../../lib/deviceSignature';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '0.3.22';

export interface SettingsAppUpdateOption {
  enabled: boolean;
  status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'error';
  update: {
    latestVersion: string;
    downloadLabel?: string;
    downloadHint?: string;
    assetSizeLabel?: string | null;
    releaseUrl?: string;
  } | null;
  currentVersion?: string;
  checkNow: () => Promise<unknown>;
  openDownload: (target?: 'download' | 'release') => void | Promise<void>;
}

interface SettingsPanelProps {
  open: boolean;
  onClose?: () => void;
  onOpenLogin?: () => void;
  onAddAccount?: () => void;
  asModal?: boolean;
  appUpdate?: SettingsAppUpdateOption;
}

export function SettingsPanel({
  open,
  onClose,
  onOpenLogin,
  onAddAccount,
  asModal = true,
  appUpdate,
}: SettingsPanelProps) {
  const bbs = useBbsSession();
  const {
    settings,
    blockedAuthors,
    blockedKeywords,
    updateSettings,
    addBlockedAuthor,
    removeBlockedAuthor,
    addBlockedKeyword,
    removeBlockedKeyword,
    clearReadHistory,
  } = useAppStore();

  const [authorInput, setAuthorInput] = useState('');
  const [kwInput, setKwInput] = useState('');
  const [wsUrl, setWsUrl] = useState(() => {
    try {
      return window.localStorage.getItem('minptt_ws_url') || '';
    } catch {
      return '';
    }
  });
  const [savedWs, setSavedWs] = useState(false);
  const [clearedHistory, setClearedHistory] = useState(false);
  const savedWsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearedHistoryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const analyticsDisabledByBuild = isAnalyticsDisabledByBuild();
  const [analyticsEnabled, setAnalyticsEnabled] = useState(
    () => !analyticsDisabledByBuild && !isAnalyticsOptedOut(),
  );
  const [analyticsDetailsOpen, setAnalyticsDetailsOpen] = useState(false);
  const [deviceSignatureLine, setDeviceSignatureLine] = useState(() =>
    getCachedDeviceSignatureLine(),
  );
  const [accountActionUser, setAccountActionUser] = useState<string | null>(null);
  const [removingAccountUser, setRemovingAccountUser] = useState<string | null>(null);
  const [accountActionError, setAccountActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (savedWsTimerRef.current) clearTimeout(savedWsTimerRef.current);
      if (clearedHistoryTimerRef.current) clearTimeout(clearedHistoryTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setAnalyticsEnabled(!analyticsDisabledByBuild && !isAnalyticsOptedOut());
  }, [open, analyticsDisabledByBuild]);

  useEffect(() => {
    setAccountActionError(null);
  }, [open]);

  useEffect(() => {
    if (bbs.isAuthenticated) {
      setAccountActionError(null);
    }
  }, [bbs.isAuthenticated, bbs.username]);

  useEffect(() => {
    if (!open || !accountActionUser) return;
    if (bbs.status === 'needs_2fa' || bbs.status === 'needs_kick_confirm') {
      onClose?.();
      onOpenLogin?.();
    }
  }, [open, accountActionUser, bbs.status, onClose, onOpenLogin]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setDeviceSignatureLine(getCachedDeviceSignatureLine());
    void resolveDeviceSignatureLine().then((line) => {
      if (active) setDeviceSignatureLine(line);
    });
    return () => {
      active = false;
    };
  }, [open]);

  React.useEffect(() => {
    if (!open || !asModal || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, asModal, onClose]);

  if (!open) return null;

  const handleToggleAnalytics = (nextEnabled: boolean) => {
    if (analyticsDisabledByBuild) return;
    setAnalyticsOptOut(!nextEnabled);
    setAnalyticsEnabled(nextEnabled);
  };

  const handleSaveWs = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = wsUrl.trim();
    try {
      if (trimmed) {
        window.localStorage.setItem('minptt_ws_url', trimmed);
      } else {
        window.localStorage.removeItem('minptt_ws_url');
      }
    } catch {
      // ignore storage errors in restricted WebViews / private mode
    }
    setSavedWs(true);
    if (savedWsTimerRef.current) clearTimeout(savedWsTimerRef.current);
    savedWsTimerRef.current = setTimeout(() => {
      setSavedWs(false);
      savedWsTimerRef.current = null;
    }, 1800);
  };

  const handleClearReadHistory = () => {
    clearReadHistory();
    setClearedHistory(true);
    if (clearedHistoryTimerRef.current) clearTimeout(clearedHistoryTimerRef.current);
    clearedHistoryTimerRef.current = setTimeout(() => {
      setClearedHistory(false);
      clearedHistoryTimerRef.current = null;
    }, 2000);
  };

  const handleOpenAddAccount = () => {
    onClose?.();
    (onAddAccount ?? onOpenLogin)?.();
  };

  const handleLoginSavedAccount = async (acc: string) => {
    if (accountActionUser || removingAccountUser) return;
    setAccountActionError(null);
    setAccountActionUser(acc);
    try {
      await pttBbsSession.loginSavedAccount(acc);
      const snap = pttBbsSession.getSnapshot();
      if (snap.status === 'needs_2fa' || snap.status === 'needs_kick_confirm') {
        onClose?.();
        onOpenLogin?.();
      }
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : '登入失敗';
      setAccountActionError(`登入 ${acc} 失敗：${msg}`);
    } finally {
      setAccountActionUser(null);
    }
  };

  const handleSwitchAccount = async (acc: string) => {
    if (accountActionUser || removingAccountUser) return;
    setAccountActionError(null);
    setAccountActionUser(acc);
    try {
      await pttBbsSession.switchAccount(acc);
      const snap = pttBbsSession.getSnapshot();
      if (snap.status === 'needs_2fa' || snap.status === 'needs_kick_confirm') {
        onClose?.();
        onOpenLogin?.();
      }
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : '切換帳號失敗';
      setAccountActionError(`切換至 ${acc} 失敗：${msg}`);
    } finally {
      setAccountActionUser(null);
    }
  };

  const handleRemoveSavedAccount = async (acc: string) => {
    if (accountActionUser || removingAccountUser) return;
    setAccountActionError(null);
    setRemovingAccountUser(acc);
    try {
      await pttBbsSession.removeSavedAccount(acc);
    } catch (err) {
      setAccountActionError(err instanceof Error ? err.message : '移除帳號失敗');
    } finally {
      setRemovingAccountUser(null);
    }
  };

  const content = (
    <div
      data-testid="settings-panel-root"
      className="flex min-h-0 flex-1 h-full flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      <div className="pt-safe shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-4 py-3 backdrop-blur-md sm:px-5">
        <div
          className={`${!asModal ? 'mx-auto w-full max-w-2xl ' : ''}flex items-center justify-between`}
        >
          <div>
            <h2 className="text-base font-bold">個人化設定</h2>
            <p className="text-[0.6875rem] text-[var(--text-muted)]">所有設定皆儲存於你的裝置本機</p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉設定"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          )}
        </div>
      </div>

      <div
        data-testid="settings-panel-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5"
      >
        <div className={`${!asModal ? 'mx-auto w-full max-w-2xl ' : ''}space-y-6`}>
        {/* PTT Account Card (integrated cleanly inside Settings) */}
        <section>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <User className="h-3.5 w-3.5" />
            PTT 帳號
          </h3>
          {(() => {
            const demoMode = isDemoMode();
            const accountState = bbs.isAuthenticated
              ? 'connected'
              : (bbs.accountState ??
                (bbs.hasSavedCredentials
                  ? bbs.status === 'connecting' || bbs.status === 'logging_in'
                    ? 'reconnecting'
                    : 'offline_ready'
                  : 'logged_out'));
            const displayUser = bbs.effectiveUsername || bbs.username || 'PTT 帳號';
            const isConnected = !demoMode && accountState === 'connected';
            const isReconnecting = !demoMode && accountState === 'reconnecting';
            const isOfflineReady = !demoMode && accountState === 'offline_ready';
            const isSignedIn = isConnected || isReconnecting || isOfflineReady;
            const savedAccounts = bbs.savedAccounts ?? [];
            const activeLower = (bbs.effectiveUsername || bbs.username || '').trim().toLowerCase();
            const otherSavedAccounts = savedAccounts.filter(
              (u) => u.trim().toLowerCase() !== activeLower,
            );
            const accountOpBusy = accountActionUser !== null || removingAccountUser !== null;

            return (
              <div className="space-y-2.5">
                <div
                  data-testid="settings-ptt-account-card"
                  data-account-state={demoMode ? 'demo' : accountState}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-3"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        isConnected
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : isReconnecting
                            ? 'animate-pulse bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                            : isOfflineReady
                              ? 'bg-amber-500/15 text-amber-400'
                              : 'bg-[var(--bg-app)] text-[var(--text-muted)]'
                      }`}
                    >
                      <User className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[0.84375rem] font-bold text-[var(--text-primary)]">
                          {demoMode
                            ? getDemoChannel() === 'nightly'
                              ? 'Nightly 試用版（純瀏覽）'
                              : '網頁試用版（純瀏覽）'
                            : isSignedIn
                              ? displayUser
                              : '尚未登入 PTT'}
                        </span>
                        {isConnected && (
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
                          />
                        )}
                        {isOfflineReady && (
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                          />
                        )}
                      </div>
                      <div
                        title={isOfflineReady && bbs.lastError ? bbs.lastError : undefined}
                        className={`mt-0.5 flex gap-1.5 text-[0.6875rem] leading-snug ${
                          isOfflineReady ? 'items-start' : 'items-center'
                        } ${
                          isReconnecting
                            ? 'font-medium text-[var(--accent-strong)]'
                            : isOfflineReady && bbs.lastError
                              ? 'text-amber-300'
                              : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {demoMode ? (
                          <span className="truncate">{DEMO_READONLY_NOTICE}</span>
                        ) : isConnected ? (
                          <span className="truncate">
                            {bbs.hasSavedCredentials
                              ? '已連線 · 按需連線保護中'
                              : '已連線 · 可推文、收發信箱與同步最愛'}
                          </span>
                        ) : isReconnecting ? (
                          <>
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                            <span className="truncate">正在自動重連 PTT…</span>
                          </>
                        ) : isOfflineReady ? (
                          <span className="line-clamp-3 break-words">
                            {bbs.lastError
                              ? `已離線 · ${bbs.lastError}`
                              : '待命中 · 操作時自動連線'}
                          </span>
                        ) : savedAccounts.length > 0 ? (
                          <span className="truncate">點擊下方已儲存帳號即可一鍵登入</span>
                        ) : (
                          <span className="truncate">登入後可使用推文、信箱與同步最愛</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {demoMode ? (
                    <a
                      href={DEMO_APP_DOWNLOAD_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下載 App
                    </a>
                  ) : isConnected ? (
                    <button
                      type="button"
                      disabled={accountOpBusy}
                      onClick={() => pttBbsSession.disconnect(false)}
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-rose-500/12 px-3.5 py-2 text-xs font-semibold text-rose-400 transition active:scale-95 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      登出
                    </button>
                  ) : isReconnecting ? (
                    <button
                      type="button"
                      disabled={accountOpBusy}
                      onClick={() => pttBbsSession.disconnect(false)}
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--bg-app)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] transition active:scale-95 hover:bg-rose-500/12 hover:text-rose-400 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      登出
                    </button>
                  ) : isOfflineReady ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={accountOpBusy}
                        onClick={() => {
                          setAccountActionError(null);
                          void pttBbsSession.reconnectNow();
                        }}
                        className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--accent)] px-2.5 py-2 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        立即重連
                      </button>
                      <button
                        type="button"
                        disabled={accountOpBusy}
                        onClick={() => {
                          setAccountActionError(null);
                          pttBbsSession.disconnect(false);
                        }}
                        className="inline-flex min-h-[2.25rem] shrink-0 items-center whitespace-nowrap rounded-xl bg-[var(--bg-app)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] transition active:scale-95 hover:bg-rose-500/12 hover:text-rose-400 disabled:opacity-50"
                      >
                        登出
                      </button>
                    </div>
                  ) : savedAccounts.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenLogin?.();
                      }}
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      登入
                    </button>
                  ) : null}
                </div>

                {!demoMode && accountActionError && (
                  <div
                    role="alert"
                    data-testid="settings-account-action-error"
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed break-words text-rose-300"
                  >
                    {accountActionError}
                  </div>
                )}

                {!demoMode && !isSignedIn && savedAccounts.length > 0 && (
                  <div
                    data-testid="settings-saved-accounts"
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  >
                    <div className="border-b border-[var(--border-subtle)] px-3.5 py-2 text-[0.6875rem] font-semibold text-[var(--text-muted)]">
                      已儲存的帳號
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {savedAccounts.map((acc) => {
                        const isLoggingInAcc = accountActionUser === acc;
                        const isRemovingAcc = removingAccountUser === acc;
                        return (
                          <div
                            key={acc}
                            className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-app)] text-[var(--text-secondary)]">
                                <User className="h-3.5 w-3.5" />
                              </span>
                              <span className="truncate text-[0.8125rem] font-semibold text-[var(--text-primary)]">
                                {acc}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={accountOpBusy}
                                onClick={() => void handleLoginSavedAccount(acc)}
                                className="inline-flex min-h-[2rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110 disabled:opacity-50"
                              >
                                {isLoggingInAcc ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    登入中…
                                  </>
                                ) : (
                                  <>
                                    <LogIn className="h-3 w-3" />
                                    登入
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={accountOpBusy}
                                aria-label={`移除帳號 ${acc}`}
                                onClick={() => void handleRemoveSavedAccount(acc)}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition active:scale-95 hover:bg-rose-500/12 hover:text-rose-400 disabled:opacity-45"
                              >
                                {isRemovingAcc ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="border-t border-[var(--border-subtle)] p-2">
                      <button
                        type="button"
                        disabled={accountOpBusy}
                        onClick={handleOpenAddAccount}
                        className="flex min-h-[2.25rem] w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition active:scale-[0.98] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        使用其他帳號登入
                      </button>
                    </div>
                  </div>
                )}

                {!demoMode && isSignedIn && (
                  <div
                    data-testid="settings-switch-accounts"
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  >
                    {otherSavedAccounts.length > 0 && (
                      <>
                        <div className="border-b border-[var(--border-subtle)] px-3.5 py-2 text-[0.6875rem] font-semibold text-[var(--text-muted)]">
                          切換帳號
                        </div>
                        <div className="divide-y divide-[var(--border-subtle)]">
                          {otherSavedAccounts.map((acc) => {
                            const isSwitchingAcc = accountActionUser === acc;
                            const isRemovingAcc = removingAccountUser === acc;
                            return (
                              <div
                                key={acc}
                                className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-app)] text-[var(--text-secondary)]">
                                    <User className="h-3.5 w-3.5" />
                                  </span>
                                  <span className="truncate text-[0.8125rem] font-semibold text-[var(--text-primary)]">
                                    {acc}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={accountOpBusy}
                                    onClick={() => void handleSwitchAccount(acc)}
                                    className="inline-flex min-h-[2rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-strong)] transition active:scale-95 hover:brightness-110 disabled:opacity-50"
                                  >
                                    {isSwitchingAcc ? (
                                      <>
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                        切換中…
                                      </>
                                    ) : (
                                      '切換'
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={accountOpBusy}
                                    aria-label={`移除帳號 ${acc}`}
                                    onClick={() => void handleRemoveSavedAccount(acc)}
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition active:scale-95 hover:bg-rose-500/12 hover:text-rose-400 disabled:opacity-45"
                                  >
                                    {isRemovingAcc ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                    <div
                      className={
                        otherSavedAccounts.length > 0
                          ? 'border-t border-[var(--border-subtle)] p-2'
                          : 'p-1.5'
                      }
                    >
                      <button
                        type="button"
                        disabled={accountOpBusy}
                        onClick={handleOpenAddAccount}
                        className="flex min-h-[2.25rem] w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition active:scale-[0.98] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        ＋ 新增其他帳號
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </section>

        {/* Theme Selector */}
        <section>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Moon className="h-3.5 w-3.5" />
            外觀主題
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'dark', label: '深邃暗黑', desc: '護眼首選', icon: Moon },
                { id: 'oled', label: '純黑 OLED', desc: '極致省電', icon: Sparkles },
                { id: 'light', label: '清爽淺色', desc: '日間閱讀', icon: Sun },
              ] as Array<{ id: AppTheme; label: string; desc: string; icon: typeof Moon }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateSettings({ theme: t.id })}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition active:scale-[0.98] ${
                  settings.theme === t.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                }`}
              >
                <t.icon
                  className={`h-4 w-4 ${
                    settings.theme === t.id
                      ? 'text-[var(--accent-strong)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                />
                <span className="mt-1.5 text-xs font-bold">{t.label}</span>
                <span className="text-[0.625rem] text-[var(--text-muted)]">{t.desc}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Font Size */}
        <section>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Type className="h-3.5 w-3.5" />
            介面與閱讀字體大小
          </h3>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                { id: 'sm', label: '小' },
                { id: 'md', label: '適中' },
                { id: 'lg', label: '偏大' },
                { id: 'xl', label: '特大' },
              ] as Array<{ id: FontSizeScale; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => updateSettings({ fontSize: f.id })}
                className={`rounded-xl border py-2.5 text-xs font-semibold transition active:scale-[0.97] ${
                  settings.fontSize === f.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </section>

        {/* Toggles (Mobile-friendly pill switches) */}
        <section className="space-y-2.5">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Eye className="h-3.5 w-3.5" />
            閱讀與流量偏好
          </h3>

          <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="text-[0.8125rem] font-semibold leading-snug">熱門文章排版</div>
              <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
                預設混搭排序，或依看板分區瀏覽各板熱文
              </div>
            </div>
            <div
              role="group"
              aria-label="熱門文章排版"
              className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-[var(--bg-segment-track)] p-1"
            >
              {(
                [
                  { id: 'mixed', label: '混搭排序', testId: 'settings-hot-layout-mixed' },
                  { id: 'by-board', label: '依看板分區', testId: 'settings-hot-layout-by-board' },
                ] as Array<{ id: HotFeedLayout; label: string; testId: string }>
              ).map((opt) => {
                const active = settings.hotFeedLayout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={opt.testId}
                    aria-pressed={active}
                    onClick={() => updateSettings({ hotFeedLayout: opt.id })}
                    className={`min-h-[2.125rem] rounded-lg px-3 py-1.5 text-xs transition active:scale-[0.98] ${
                      active
                        ? 'segment-active bg-[var(--bg-segment-active)] font-semibold text-[var(--accent-strong)] shadow-xs'
                        : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {[
            {
              title: '自動展開文章與推文圖片',
              desc: '關閉後改為點擊才載入，可節省行動網路流量',
              checked: settings.autoLoadImages,
              onChange: (v: boolean) => updateSettings({ autoLoadImages: v }),
            },
            {
              title: '精簡高密度列表',
              desc: '縮小文章列距，在單一畫面瀏覽更多標題',
              checked: settings.compactList,
              onChange: (v: boolean) => updateSettings({ compactList: v }),
            },
            {
              title: '已年滿 18 歲（自動通過分級看板）',
              desc: '進入八卦板、西洽板等看板及熱門文章時自動納入',
              checked: settings.over18Confirmed,
              onChange: (v: boolean) => updateSettings({ over18Confirmed: v }),
            },
          ].map((item) => (
            <div
              key={item.title}
              onClick={() => item.onChange(!item.checked)}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 transition active:bg-[var(--bg-hover)]"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[0.8125rem] font-semibold leading-snug">{item.title}</div>
                <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
                  {item.desc}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={item.checked}
                aria-label={item.title}
                onClick={(e) => {
                  e.stopPropagation();
                  item.onChange(!item.checked);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  item.checked ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    item.checked ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          ))}
        </section>

        {/* Post Signature Setting */}
        <section className="space-y-2.5">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <PenSquare className="h-3.5 w-3.5" />
            發文設定
          </h3>

          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <div
              onClick={() => updateSettings({ appendPostSignature: !settings.appendPostSignature })}
              className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-3 transition active:bg-[var(--bg-hover)]"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[0.8125rem] font-semibold leading-snug">
                  發文附上裝置簽名檔
                </div>
                <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
                  發表文章或回文時，於文末自動附上以下簽名
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.appendPostSignature}
                aria-label="發文附上裝置簽名檔"
                onClick={(e) => {
                  e.stopPropagation();
                  updateSettings({ appendPostSignature: !settings.appendPostSignature });
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  settings.appendPostSignature ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    settings.appendPostSignature ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-app)]/55 px-3.5 py-2.5">
              <div
                data-testid="settings-signature-preview"
                className={`font-mono-num whitespace-pre-wrap break-words text-[0.75rem] leading-relaxed ${
                  settings.appendPostSignature
                    ? 'text-[var(--text-secondary)]'
                    : 'text-[var(--text-muted)] opacity-60'
                }`}
              >
                {`${SIGNATURE_SEPARATOR}\n${deviceSignatureLine}`}
              </div>
            </div>
          </div>
        </section>

        {/* Blacklist Management */}
        <section className="space-y-3">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Ban className="h-3.5 w-3.5" />
            黑名單與關鍵字過濾
          </h3>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              addBlockedAuthor(authorInput);
              setAuthorInput('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={authorInput}
              onChange={(e) => setAuthorInput(e.target.value)}
              placeholder="新增封鎖 PTT ID..."
              className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
            />
            <button
              type="submit"
              disabled={!authorInput.trim()}
              className="inline-flex min-h-[2.5rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold ring-1 ring-[var(--border-subtle)] transition active:scale-95 hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              封鎖 ID
            </button>
          </form>

          {blockedAuthors.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {blockedAuthors.map((a) => (
                <span
                  key={a}
                  className="inline-flex items-center gap-0.5 rounded-full bg-rose-500/15 py-0.5 pr-0.5 pl-3 text-xs text-rose-300"
                >
                  <span>{a}</span>
                  <button
                    type="button"
                    aria-label={`解除封鎖 ${a}`}
                    onClick={() => removeBlockedAuthor(a)}
                    className="flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 hover:bg-rose-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              addBlockedKeyword(kwInput);
              setKwInput('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={kwInput}
              onChange={(e) => setKwInput(e.target.value)}
              placeholder="新增隱藏標題關鍵字..."
              className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
            />
            <button
              type="submit"
              disabled={!kwInput.trim()}
              className="inline-flex min-h-[2.5rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold ring-1 ring-[var(--border-subtle)] transition active:scale-95 hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              過濾詞
            </button>
          </form>

          {blockedKeywords.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {blockedKeywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 py-0.5 pr-0.5 pl-3 text-xs text-amber-300"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    aria-label={`移除過濾詞 ${kw}`}
                    onClick={() => removeBlockedKeyword(kw)}
                    className="flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 hover:bg-amber-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Data Management */}
        <section className="space-y-2.5">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Database className="h-3.5 w-3.5" />
            資料管理
          </h3>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[0.8125rem] font-semibold">清除已讀與瀏覽紀錄</div>
              <div className="mt-0.5 text-[0.6875rem] text-[var(--text-muted)]">
                重設文章已讀變暗狀態、上次樓層與瀏覽紀錄
              </div>
            </div>
            <button
              type="button"
              onClick={handleClearReadHistory}
              className={`inline-flex min-h-[2.25rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition active:scale-95 ${
                clearedHistory
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-rose-500/12 text-rose-400 hover:bg-rose-500/20'
              }`}
            >
              {clearedHistory ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  已清除
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  清除
                </>
              )}
            </button>
          </div>
        </section>

        {/* Privacy & Anonymous Usage Statistics */}
        <section className="space-y-2.5">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <ShieldCheck className="h-3.5 w-3.5" />
            隱私與使用統計
          </h3>

          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <div
              onClick={() => handleToggleAnalytics(!analyticsEnabled)}
              className={`flex items-center justify-between gap-3 px-3.5 py-3 transition ${
                analyticsDisabledByBuild
                  ? 'cursor-not-allowed opacity-70'
                  : 'cursor-pointer active:bg-[var(--bg-hover)]'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="text-[0.8125rem] font-semibold leading-snug">匿名使用統計</div>
                <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
                  {analyticsDisabledByBuild
                    ? '此建置版本已於編譯時停用統計傳送'
                    : '無 Cookie 匿名統計版本分布與互動穩定度，可隨時關閉'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={analyticsEnabled}
                aria-label="匿名使用統計"
                disabled={analyticsDisabledByBuild}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleAnalytics(!analyticsEnabled);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  analyticsEnabled ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    analyticsEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setAnalyticsDetailsOpen((v) => !v)}
                aria-expanded={analyticsDetailsOpen}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[0.6875rem] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <span>查看收集項目與隱私說明</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                    analyticsDetailsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {analyticsDetailsOpen && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-app)]/50 px-3.5 py-3 text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
                  <p>
                    <span className="font-semibold text-[var(--text-secondary)]">僅收集：</span>
                    App 版本號、作業系統平台（iOS / Android / Web）、隨機本機安裝識別碼、每日／每月活躍計數，以及登入、推文、發文與信箱操作的粗略成功／失敗代碼。
                  </p>
                  <p>
                    <span className="font-semibold text-[var(--text-secondary)]">絕不收集：</span>
                    你的 PTT 帳號、密碼、瀏覽看板、文章編號、推文或信件內容；不含廣告、商業追蹤 SDK，也不使用任何 Cookie。
                  </p>
                  <p>
                    <span className="font-semibold text-[var(--text-secondary)]">透明可控：</span>
                    關閉上方開關後立即停止傳送任何統計事件，所有統計實作皆開源於 GitHub 供檢視。
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Self-Hosted Relay Configuration (Web/PWA only, hidden in static Demo mode) */}
        {!isNativeApp() && !isDemoMode() && (
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              <Server className="h-3.5 w-3.5" />
              自訂 BBS WebSocket 中繼（選填）
            </h3>
            <form onSubmit={handleSaveWs} className="flex gap-2">
              <input
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                placeholder="預設自動使用同源 /api/ws/bbs"
                className="font-mono-num min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm focus:border-[var(--accent)] focus:outline-none sm:text-xs"
              />
              <button
                type="submit"
                className="shrink-0 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95"
              >
                {savedWs ? '已儲存' : '套用'}
              </button>
            </form>
          </section>
        )}

        {/* About MinPtt — Optional Self-Update Card (hidden on Play Store / App Store builds) */}
        {appUpdate?.enabled && (() => {
          const displayVersion = appUpdate.currentVersion || APP_VERSION;
          const isChecking = appUpdate.status === 'checking';
          const hasUpdate = appUpdate.status === 'available' && Boolean(appUpdate.update);
          const isUpToDate = appUpdate.status === 'up-to-date';
          const isError = appUpdate.status === 'error';

          return (
            <section className="space-y-2.5" aria-label="關於 MinPtt">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                <Download className="h-3.5 w-3.5" />
                關於 MinPtt
              </h3>
              <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                {/* Row 1: Current version (single-line, never squeezes label) */}
                <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <span className="shrink-0 whitespace-nowrap text-[0.8125rem] font-semibold text-[var(--text-primary)]">
                    目前版本
                  </span>
                  <span
                    title={`v${displayVersion}`}
                    className="font-mono-num min-w-0 truncate rounded-md bg-[var(--bg-app)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]"
                  >
                    v{displayVersion}
                  </span>
                </div>

                {/* Row 2: Update status + action button */}
                <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <div
                    className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs leading-snug ${
                      isError
                        ? 'font-medium text-rose-400'
                        : isUpToDate || hasUpdate
                          ? 'font-semibold text-emerald-400'
                          : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isUpToDate && <Check className="h-3.5 w-3.5 shrink-0" />}
                    <span className="min-w-0 break-words">
                      {isChecking
                        ? '正在檢查新版本…'
                        : isUpToDate
                          ? '已是最新版本'
                          : isError
                            ? '檢查失敗，請稍後重試'
                            : hasUpdate && appUpdate.update
                              ? `發現新版本 v${appUpdate.update.latestVersion}`
                              : '點擊檢查是否有新版本'}
                    </span>
                  </div>

                  {hasUpdate && appUpdate.update ? (
                    <button
                      type="button"
                      onClick={() => void appUpdate.openDownload('download')}
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" />
                      前往下載
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isChecking}
                      onClick={() => void appUpdate.checkNow()}
                      className="inline-flex min-h-[2.25rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-app)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] transition active:scale-95 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isChecking ? 'animate-spin text-[var(--accent-strong)]' : ''
                        }`}
                      />
                      {isChecking ? '檢查中…' : '檢查更新'}
                    </button>
                  )}
                </div>

                {hasUpdate && appUpdate.update && (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 px-3.5 py-2.5 text-[0.6875rem] text-emerald-300">
                    <span className="min-w-0 flex-1 leading-snug">
                      {appUpdate.update.downloadHint || `發現新版本 v${appUpdate.update.latestVersion}`}
                      {appUpdate.update.assetSizeLabel ? ` (${appUpdate.update.assetSizeLabel})` : ''}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {appUpdate.update.releaseUrl && (
                        <button
                          type="button"
                          onClick={() => void appUpdate.openDownload('release')}
                          className="inline-flex min-h-[2.25rem] items-center gap-1 rounded-lg px-2 font-semibold underline underline-offset-2 transition hover:opacity-80"
                        >
                          更新日誌
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void appUpdate.checkNow()}
                        aria-label="重新檢查更新"
                        title="重新檢查更新"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg transition active:scale-95 hover:bg-emerald-500/15"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          );
        })()}

        {/* Minimal Footer (miband-pulse style) */}
        <footer className="border-t border-[var(--border-subtle)] pt-4 pb-6 text-center text-[0.6875rem] leading-relaxed text-[var(--text-muted)]">
          <div>
            © 2026{' '}
            <a
              href="https://cmwang.dev"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl('https://cmwang.dev');
              }}
              className="font-medium text-[var(--text-secondary)] underline-offset-2 transition hover:text-[var(--accent-strong)] hover:underline"
            >
              cmwang.dev
            </a>
            {' · '}
            <a
              href="https://github.com/chiehmin/minptt"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl('https://github.com/chiehmin/minptt');
              }}
              className="font-medium text-[var(--text-secondary)] underline-offset-2 transition hover:text-[var(--accent-strong)] hover:underline"
            >
              GitHub
            </a>
          </div>
          <div className="font-mono-num mt-1 text-[0.65625rem] opacity-80">
            MinPtt · v{APP_VERSION}
            {isDemoMode() && (() => {
              const snapshotTime = formatSnapshotTimestamp(getLoadedDemoSnapshotMeta()?.generatedAt);
              const label =
                getDemoChannel() === 'nightly' ? 'Nightly 試用快照' : '試用快照';
              return (
                <>
                  {' · '}
                  <a
                    href={DEMO_SITE_URL}
                    className="font-sans font-medium text-[var(--accent-strong)] underline-offset-2 hover:underline"
                  >
                    {snapshotTime ? `${label} (${snapshotTime}) · 返回官網` : `${label} · 返回官網`}
                  </a>
                </>
              );
            })()}
          </div>
        </footer>
        </div>
      </div>
    </div>
  );

  if (!asModal) return content;

  return (
    <div
      className="minptt-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="個人化設定"
      onClick={() => onClose?.()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="minptt-sheet-up flex h-[88dvh] max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] shadow-2xl"
      >
        {content}
      </div>
    </div>
  );
}
