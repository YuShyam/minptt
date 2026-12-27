import React from 'react';
import { Download, X } from 'lucide-react';
import { openUpdateUrl, type UpdateInfo } from '../../lib/update';

export interface UpdateBannerProps {
  enabled: boolean;
  update: UpdateInfo | null;
  dismissed: boolean;
  onDismiss: () => void;
  onOpenDownload?: (target?: 'download' | 'release') => void | Promise<void>;
  /** Hide on mobile viewports (< md) while reading or viewing Settings */
  yieldOnMobile?: boolean;
}

function getFirstSummaryLine(text: string): string {
  const firstLine = text
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .find(Boolean);
  return firstLine || '';
}

export function UpdateBanner({
  enabled,
  update,
  dismissed,
  onDismiss,
  onOpenDownload,
  yieldOnMobile = false,
}: UpdateBannerProps) {
  if (!enabled || !update || dismissed) return null;

  const subtitle =
    update.downloadHint.trim() ||
    getFirstSummaryLine(update.releaseNotes) ||
    'GitHub Releases 已發布最新版本';
  const actionLabel = update.downloadLabel.trim() || '前往下載';

  const handleOpenDownload = () => {
    if (onOpenDownload) {
      void onOpenDownload('download');
      return;
    }
    void openUpdateUrl(update.downloadUrl);
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] z-30 justify-center md:inset-x-auto md:right-4 md:bottom-4 md:w-[24rem] ${
        yieldOnMobile ? 'hidden md:flex' : 'flex'
      }`}
    >
      <div
        role="status"
        aria-live="polite"
        data-testid="update-banner"
        className="minptt-sheet-up pointer-events-auto flex w-full max-w-lg items-center justify-between gap-2.5 rounded-2xl border border-emerald-500/30 bg-[var(--bg-surface)]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
            <Download className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="text-[0.8125rem] font-bold leading-snug text-[var(--text-primary)]">
                發現新版本{' '}
                <span className="font-mono-num text-[var(--accent-strong)]">
                  v{update.latestVersion}
                </span>
              </span>
              {update.assetSizeLabel && (
                <span className="font-mono-num text-[0.65625rem] text-[var(--text-muted)]">
                  ({update.assetSizeLabel})
                </span>
              )}
            </div>
            <p className="mt-0.5 line-clamp-2 text-[0.6875rem] leading-snug text-[var(--text-secondary)]">
              {subtitle}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleOpenDownload}
            className="inline-flex min-h-[2.25rem] shrink-0 items-center justify-center whitespace-nowrap rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110"
          >
            {actionLabel}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="略過此版本更新"
            title="略過此版本更新"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
