import React, { useState } from 'react';
import {
  Ban,
  Eye,
  Monitor,
  Moon,
  Plus,
  Server,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { useAppStore, type AppTheme, type FontSizeScale } from '../../store/useAppStore';
import { getNativePlatform, isNativeApp } from '../../native/pttNative';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '0.1.2';

interface SettingsPanelProps {
  open: boolean;
  onClose?: () => void;
  asModal?: boolean;
}

export function SettingsPanel({ open, onClose, asModal = true }: SettingsPanelProps) {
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
  const [wsUrl, setWsUrl] = useState(() => window.localStorage.getItem('minptt_ws_url') || '');
  const [savedWs, setSavedWs] = useState(false);

  React.useEffect(() => {
    if (!open || !asModal || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, asModal, onClose]);

  if (!open) return null;

  const handleSaveWs = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = wsUrl.trim();
    if (trimmed) {
      window.localStorage.setItem('minptt_ws_url', trimmed);
    } else {
      window.localStorage.removeItem('minptt_ws_url');
    }
    setSavedWs(true);
    setTimeout(() => setSavedWs(false), 1800);
  };

  const content = (
    <div className="flex h-full flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]">
      <div className="pt-safe flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
        <div>
          <h2 className="text-base font-bold">個人化設定</h2>
          <p className="text-[11px] text-[var(--text-muted)]">所有設定皆儲存於你的裝置本機</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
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
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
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
                <span className="text-[10px] text-[var(--text-muted)]">{t.desc}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Font Size */}
        <section>
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Type className="h-3.5 w-3.5" />
            內文字體大小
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
                className={`rounded-xl border py-2 text-xs font-semibold transition ${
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

        {/* Toggles */}
        <section className="space-y-2.5">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <Eye className="h-3.5 w-3.5" />
            閱讀與流量偏好
          </h3>

          {[
            {
              title: '自動展開文章與推文圖片',
              desc: '關閉後改為點擊才載入，可大幅節省行動網路流量',
              checked: settings.autoLoadImages,
              onChange: (v: boolean) => updateSettings({ autoLoadImages: v }),
            },
            {
              title: '精簡高密度列表（JPTT 風格）',
              desc: '縮小文章列距，在單一畫面瀏覽更多文章標題',
              checked: settings.compactList,
              onChange: (v: boolean) => updateSettings({ compactList: v }),
            },
            {
              title: '已年滿 18 歲（自動通過分級看板）',
              desc: '進入八卦板、西斯板等看板時自動帶入 over18 確認',
              checked: settings.over18Confirmed,
              onChange: (v: boolean) => updateSettings({ over18Confirmed: v }),
            },
          ].map((item) => (
            <label
              key={item.title}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3"
            >
              <div>
                <div className="text-xs font-semibold">{item.title}</div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={item.checked}
                onChange={(e) => item.onChange(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
            </label>
          ))}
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
              className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold ring-1 ring-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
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
                  className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs text-rose-300"
                >
                  {a}
                  <button type="button" onClick={() => removeBlockedAuthor(a)}>
                    <X className="h-3 w-3" />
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
              className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold ring-1 ring-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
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
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs text-amber-300"
                >
                  {kw}
                  <button type="button" onClick={() => removeBlockedKeyword(kw)}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Self-Hosted Relay Configuration (Web/PWA only; Native App connects directly) */}
        {!isNativeApp() && (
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
                className="font-mono-num flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-slate-950"
              >
                {savedWs ? '已儲存' : '套用'}
              </button>
            </form>
          </section>
        )}

        {/* App Runtime Info / PWA Install Instructions */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
          {isNativeApp() ? (
            <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
              <Smartphone className="h-4 w-4 text-[var(--accent-strong)]" />
              單一獨立 App 模式（{getNativePlatform().toUpperCase()} 原生直連 PTT，零伺服器）
            </div>
          ) : (
            <>
              <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                <Smartphone className="h-4 w-4 text-[var(--accent-strong)]" />
                安裝為 iOS / Android / 平板獨立 App (PWA)
              </div>
              <ul className="list-disc space-y-1 pl-4 text-[11px]">
                <li>
                  <strong>iOS / iPadOS Safari</strong>：點選底部「分享」圖示 → 選擇「加入主畫面」，即可全螢幕獨立執行。
                </li>
                <li>
                  <strong>Android Chrome</strong>：點選網址列「安裝應用程式」或右上角選單 →「新增至主畫面」。
                </li>
                <li>
                  <strong>桌面瀏覽器</strong>：點選網址列右側安裝圖示即可獨立視窗使用。
                </li>
              </ul>
            </>
          )}
          <div className="mt-2.5 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <Monitor className="h-3.5 w-3.5" />
              MinPtt v{APP_VERSION} · MIT Open Source
            </span>
            <button
              type="button"
              onClick={clearReadHistory}
              className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline"
            >
              <Trash2 className="h-3 w-3" />
              清除已讀紀錄
            </button>
          </div>
        </section>
      </div>
    </div>
  );

  if (!asModal) return content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[88vh] w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-strong)] shadow-2xl">
        {content}
      </div>
    </div>
  );
}
