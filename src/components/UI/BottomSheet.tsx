import type React from 'react';
import type { UseSheetSwipeDismissResult } from '../../hooks/useSheetSwipeDismiss';

export interface BottomSheetProps {
  ariaLabel: string;
  onClose: () => void;
  swipe: Pick<UseSheetSwipeDismissResult, 'sheetRef' | 'sheetStyle' | 'backdropStyle' | 'handleProps'>;
  children: React.ReactNode;
  testId?: string;
  maxWidthClass?: string;
  backdropClassName?: string;
  overlayClassName?: string;
  panelClassName?: string;
  grabberClassName?: string;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * Shared mobile bottom-sheet / desktop centered-modal shell enforcing
 * `keyboard-inset-overlay`, explicit safe-area padding (`pt-safe pl-safe pr-safe`
 * and `sm:` `max(1rem, env(safe-area-inset-*))`), `pb-sheet-safe`, swipe-dismiss
 * backdrop/grabber wiring, and `minptt-sheet-up minptt-popover-desktop`.
 */
export function BottomSheet({
  ariaLabel,
  onClose,
  swipe,
  children,
  testId,
  maxWidthClass = 'max-w-md',
  backdropClassName = 'bg-black/60',
  overlayClassName = '',
  panelClassName = '',
  grabberClassName = '',
  onContextMenu,
}: BottomSheetProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      data-testid={testId}
      data-no-swipe="true"
      className={`fixed inset-x-0 top-0 keyboard-inset-overlay pt-safe pl-safe pr-safe z-50 flex items-end justify-center sm:items-center sm:pt-[max(1rem,env(safe-area-inset-top,0px))] sm:pr-[max(1rem,env(safe-area-inset-right,0px))] sm:pl-[max(1rem,env(safe-area-inset-left,0px))] sm:pb-[max(1rem,var(--safe-area-bottom,env(safe-area-inset-bottom,0px)))] ${overlayClassName}`.trim()}
      onClick={onClose}
      onContextMenu={onContextMenu}
    >
      <div
        aria-hidden="true"
        style={swipe.backdropStyle}
        className={`minptt-fade-in pointer-events-none absolute inset-0 backdrop-blur-xs ${backdropClassName}`.trim()}
      />
      <div
        ref={swipe.sheetRef}
        style={swipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`no-touch-callout minptt-sheet-up minptt-popover-desktop pb-sheet-safe relative z-10 flex max-h-[min(85dvh,100%)] w-full ${maxWidthClass} select-none flex-col rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 shadow-2xl sm:origin-center sm:rounded-2xl sm:border sm:pt-3.5 sm:pb-4 ${panelClassName}`.trim()}
      >
        <div
          {...swipe.handleProps}
          data-sheet-grabber="true"
          className={`-mx-4 flex shrink-0 cursor-grab items-center justify-center py-3 touch-none active:cursor-grabbing sm:hidden ${grabberClassName}`.trim()}
        >
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>
        {children}
      </div>
    </div>
  );
}
