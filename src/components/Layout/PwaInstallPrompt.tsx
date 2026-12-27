import React, { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { isNativeApp } from '../../native/pttNative';
import { isDemoMode } from '../../lib/demoMode';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PwaInstallPrompt() {
  const { settings, updateSettings } = useAppStore();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    if (isNativeApp()) return;
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const ua = window.navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) && !('MSStream' in window);
    const safari = /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua);
    setIsIosSafari(ios && safari);

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (isNativeApp() || isDemoMode() || isStandalone || settings.pwaBannerDismissed) return null;
  if (!deferredPrompt && !isIosSafari) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  return (
    <div className="border-b border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {deferredPrompt ? (
            <Download className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <Share className="h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <span className="truncate">
            {deferredPrompt
              ? '將 MinPtt 安裝到主畫面，享有全螢幕無廣告 App 體驗'
              : '點選 Safari 底部「分享」→「加入主畫面」即可當作獨立 App 使用'}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {deferredPrompt && (
            <button
              type="button"
              onClick={handleInstall}
              className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[0.6875rem] font-bold text-[var(--accent-fg)]"
            >
              安裝
            </button>
          )}
          <button
            type="button"
            onClick={() => updateSettings({ pwaBannerDismissed: true })}
            className="rounded-lg p-1 text-emerald-300 opacity-80 hover:opacity-100"
            title="不再顯示"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
