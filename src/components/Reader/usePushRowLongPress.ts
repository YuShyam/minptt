import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { clearWindowSelection } from '../../hooks/useGhostClickGuard';

export const PUSH_LONG_PRESS_DELAY_MS = 450;
export const PUSH_LONG_PRESS_MOVE_THRESHOLD_PX = 10;
export const PUSH_LONG_PRESS_GHOST_CLICK_MS = 450;

const TOUCH_SKIP_SELECTOR = 'button, input, textarea, [data-no-long-press]';
const CONTEXT_MENU_SKIP_SELECTOR = `a, img, ${TOUCH_SKIP_SELECTOR}`;

function matchesTargetSelector(target: EventTarget | null, selector: string): boolean {
  if (!target || typeof target !== 'object') return false;
  const node = target as { closest?: (s: string) => unknown; parentElement?: Element | null };
  if (typeof node.closest === 'function') {
    return Boolean(node.closest(selector));
  }
  return Boolean(node.parentElement?.closest(selector));
}

export interface UsePushRowLongPressOptions {
  disabled?: boolean;
  onOpen: (source: 'touch' | 'contextmenu') => void;
  onLongPressTouchEnd?: () => void;
}

export interface PushRowLongPressHandlers {
  onTouchStart: (e: React.TouchEvent) => void;
  onTouchMove: (e: React.TouchEvent) => void;
  onTouchEnd: (e: React.TouchEvent) => void;
  onTouchCancel: (e: React.TouchEvent) => void;
  onClickCapture: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

/**
 * Touch long-press (450ms, 10px cancel, ghost-click guard) and desktop right-click
 * handler for a push row, matching ArticleList's `useRowLongPress` UX contract.
 */
export function usePushRowLongPress({
  disabled = false,
  onOpen,
  onLongPressTouchEnd,
}: UsePushRowLongPressOptions): PushRowLongPressHandlers {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const touchActiveRef = useRef(false);
  const longPressFiredRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onLongPressTouchEndRef = useRef(onLongPressTouchEnd);
  onLongPressTouchEndRef.current = onLongPressTouchEnd;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (disabled) {
      touchActiveRef.current = false;
      clearTimer();
      startPosRef.current = null;
    }
  }, [disabled, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      // Any fresh deliberate touch clears leftover ghost-click suppression.
      suppressClickUntilRef.current = 0;
      if (disabled || e.touches.length !== 1 || matchesTargetSelector(e.target, TOUCH_SKIP_SELECTOR)) {
        touchActiveRef.current = false;
        clearTimer();
        startPosRef.current = null;
        return;
      }
      const touch = e.touches[0];
      touchActiveRef.current = true;
      startPosRef.current = { x: touch.clientX, y: touch.clientY };
      longPressFiredRef.current = false;
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        longPressFiredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 700;
        clearWindowSelection();
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } catch {
          // ignore unsupported haptics
        }
        onOpenRef.current('touch');
      }, PUSH_LONG_PRESS_DELAY_MS);
    },
    [disabled, clearTimer],
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (timerRef.current === null || !startPosRef.current) return;
      if (e.touches.length !== 1) {
        clearTimer();
        startPosRef.current = null;
        return;
      }
      const dx = e.touches[0].clientX - startPosRef.current.x;
      const dy = e.touches[0].clientY - startPosRef.current.y;
      if (
        dx * dx + dy * dy >
        PUSH_LONG_PRESS_MOVE_THRESHOLD_PX * PUSH_LONG_PRESS_MOVE_THRESHOLD_PX
      ) {
        clearTimer();
        startPosRef.current = null;
      }
    },
    [clearTimer],
  );

  const onTouchEndOrCancel = useCallback(
    (e: React.TouchEvent) => {
      touchActiveRef.current = false;
      clearTimer();
      startPosRef.current = null;
      if (longPressFiredRef.current) {
        if (e.cancelable) {
          e.preventDefault();
        }
        suppressClickUntilRef.current = Date.now() + PUSH_LONG_PRESS_GHOST_CLICK_MS;
        longPressFiredRef.current = false;
        onLongPressTouchEndRef.current?.();
      }
    },
    [clearTimer],
  );

  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (longPressFiredRef.current || Date.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
      longPressFiredRef.current = false;
      suppressClickUntilRef.current = 0;
    }
  }, []);

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (disabled || matchesTargetSelector(e.target, CONTEXT_MENU_SKIP_SELECTOR)) {
        if (touchActiveRef.current) {
          clearTimer();
          startPosRef.current = null;
        }
        return;
      }
      const isTouch = touchActiveRef.current;
      const hadActiveTouchGesture = isTouch && startPosRef.current !== null;
      const alreadyHandled = longPressFiredRef.current || Date.now() < suppressClickUntilRef.current;
      if (isTouch && !hadActiveTouchGesture && !alreadyHandled) {
        return;
      }
      if (!isTouch) {
        const selectedText =
          typeof window !== 'undefined' ? (window.getSelection()?.toString().trim() ?? '') : '';
        if (selectedText.length > 0) return;
      }
      e.preventDefault();
      clearTimer();
      startPosRef.current = null;
      if (alreadyHandled) {
        return;
      }
      if (isTouch) {
        longPressFiredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 700;
        clearWindowSelection();
        onOpenRef.current('touch');
        return;
      }
      onOpenRef.current('contextmenu');
    },
    [disabled, clearTimer],
  );

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: onTouchEndOrCancel,
    onTouchCancel: onTouchEndOrCancel,
    onClickCapture,
    onContextMenu,
  };
}
