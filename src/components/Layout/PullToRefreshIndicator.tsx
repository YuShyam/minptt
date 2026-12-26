import React from 'react';
import { ArrowDown, ChevronLeft, RefreshCw } from 'lucide-react';
import type { PullRefreshState } from '../../hooks/useMobileGestures';

interface PullToRefreshIndicatorProps {
  pullDistance: number;
  state: PullRefreshState;
  isDragging: boolean;
}

export function PullToRefreshIndicator({
  pullDistance,
  state,
  isDragging,
}: PullToRefreshIndicatorProps) {
  const visible = pullDistance > 2 || state === 'refreshing';
  const height = visible ? Math.max(pullDistance, state === 'refreshing' ? 44 : 0) : 0;

  return (
    <div
      aria-hidden={!visible}
      style={{
        height: `${height}px`,
        transition: isDragging ? 'none' : 'height 200ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className="flex items-center justify-center overflow-hidden bg-[var(--bg-app)]"
    >
      {visible && (
        <div className="flex items-center gap-1.5 text-[0.71875rem] font-medium text-[var(--text-secondary)]">
          {state === 'refreshing' ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--accent-strong)]" />
              <span>更新中…</span>
            </>
          ) : (
            <>
              <ArrowDown
                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                  state === 'ready'
                    ? 'rotate-180 text-[var(--accent-strong)]'
                    : 'text-[var(--text-muted)]'
                }`}
              />
              <span className={state === 'ready' ? 'text-[var(--accent-strong)]' : ''}>
                {state === 'ready' ? '放開立即更新' : '下拉更新'}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface SwipeBackEdgeBadgeProps {
  offsetX: number;
  progress: number;
  label?: string;
}

export function SwipeBackEdgeBadge({
  offsetX,
  progress,
  label = '返回',
}: SwipeBackEdgeBadgeProps) {
  if (offsetX <= 6) return null;
  const ready = progress >= 1;
  const translateX = Math.min(20, Math.round(offsetX * 0.25)) - 12;

  return (
    <div
      aria-hidden="true"
      style={{
        transform: `translate3d(${translateX}px, -50%, 0)`,
        opacity: Math.min(1, progress * 1.4),
      }}
      className={`pointer-events-none fixed left-2 top-1/2 z-40 flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-bold shadow-lg backdrop-blur-md transition-colors md:hidden ${
        ready
          ? 'border-emerald-400/50 bg-emerald-500/90 text-[var(--accent-fg)]'
          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]/92 text-[var(--text-primary)]'
      }`}
    >
      <ChevronLeft className="h-4 w-4" />
      <span>{label}</span>
    </div>
  );
}
