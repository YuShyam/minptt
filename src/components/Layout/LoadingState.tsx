import { useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

export const LOADING_SLOW_DELAY_MS = 3_500;
export const LOADING_STALLED_DELAY_MS = 8_500;

interface LoadingProgressBarProps {
  label?: string;
}

/** Zero-shift hairline indeterminate bar pinned along the bottom edge of a sticky header. */
export function LoadingProgressBar({ label = '載入中' }: LoadingProgressBarProps) {
  return (
    <div
      aria-label={label}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-[var(--accent-soft)]"
    >
      <div className="minptt-indeterminate h-full w-2/5 rounded-full bg-[var(--accent)]" />
    </div>
  );
}

interface ProgressiveLoadingCardProps {
  active: boolean;
  /** Resets the slow-loading timers whenever the loading target changes (e.g. article or board switch). */
  resetKey?: string;
  label: string;
  slowLabel?: string;
  slowHint?: string;
  stalledLabel?: string;
  stalledHint?: string;
  onRetry?: () => void;
  onBack?: () => void;
  backLabel?: string;
  testId?: string;
  className?: string;
}

/**
 * Progressive loading indicator rendered over a faded skeleton:
 * - 0–3.5s: calm frosted capsule with spinner (delayed 140ms so cached hits don't flash)
 * - 3.5–8.5s: expands into a status card reassuring the user and offering inline retry
 * - >= 8.5s: escalates gently to amber with primary retry and optional back escape action
 */
export function ProgressiveLoadingCard({
  active,
  resetKey = '',
  label,
  slowLabel = '連線較慢，仍在載入中…',
  slowHint = '正在等待 PTT 回應',
  stalledLabel = '載入時間比平常久',
  stalledHint = '可能是網路不穩或站台回應較慢',
  onRetry,
  onBack,
  backLabel = '返回列表',
  testId,
  className = '',
}: ProgressiveLoadingCardProps) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setStage(0);
    if (!active) return;
    const slowTimer = setTimeout(() => setStage(1), LOADING_SLOW_DELAY_MS);
    const stalledTimer = setTimeout(() => setStage(2), LOADING_STALLED_DELAY_MS);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(stalledTimer);
    };
  }, [active, resetKey, attempt]);

  if (!active) return null;

  const handleRetry = () => {
    setStage(0);
    setAttempt((n) => n + 1);
    onRetry?.();
  };

  if (stage === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid={testId}
        data-loading-stage="normal"
        style={{ boxShadow: 'var(--loading-card-shadow)' }}
        className={`minptt-status-enter pointer-events-auto inline-flex items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 py-2 pr-4 pl-2.5 backdrop-blur-md ${className}`}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-strong)]" />
        </span>
        <span className="text-[0.8125rem] font-medium tracking-wide text-[var(--text-primary)]">
          {label}
        </span>
      </div>
    );
  }

  const isStalled = stage === 2;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      data-loading-stage={isStalled ? 'stalled' : 'slow'}
      style={{ boxShadow: 'var(--loading-card-shadow)' }}
      className={`minptt-fade-in pointer-events-auto w-full max-w-[17.5rem] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/94 px-5 py-4 text-center backdrop-blur-md ${className}`}
    >
      <div
        className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full ${
          isStalled ? 'bg-amber-500/15' : 'bg-[var(--accent-soft)]'
        }`}
      >
        <Loader2
          className={`h-[1.125rem] w-[1.125rem] animate-spin ${
            isStalled ? 'text-amber-400' : 'text-[var(--accent-strong)]'
          }`}
        />
      </div>
      <p className="mt-2.5 text-[0.875rem] font-semibold text-[var(--text-primary)]">
        {isStalled ? stalledLabel : slowLabel}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
        {isStalled ? stalledHint : slowHint}
      </p>
      {(onRetry || (isStalled && onBack)) && (
        <div className="mt-3.5 flex items-center justify-center gap-2">
          {onRetry && (
            <button
              type="button"
              data-testid={testId ? `${testId}-retry` : undefined}
              onClick={handleRetry}
              className={`inline-flex min-h-[2.25rem] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.97] ${
                isStalled
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] hover:brightness-110'
                  : 'bg-[var(--accent-soft)] text-[var(--accent-strong)] hover:brightness-105'
              }`}
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>重新載入</span>
            </button>
          )}
          {isStalled && onBack && (
            <button
              type="button"
              data-testid={testId ? `${testId}-back` : undefined}
              onClick={onBack}
              className="inline-flex min-h-[2.25rem] items-center rounded-xl bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-[0.97]"
            >
              {backLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
