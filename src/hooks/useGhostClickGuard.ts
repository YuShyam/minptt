import { useCallback, useEffect, useRef, type RefObject } from 'react';

export function clearWindowSelection(): void {
  try {
    if (typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
  } catch {
    // ignore
  }
}

export interface UseGhostClickGuardOptions {
  /**
   * Optional ref holding the timestamp of the most recent touch event.
   * Used with `disarmOnPointerAndMouse` so synthetic compatibility `mousedown`
   * events immediately after a touch do not prematurely disarm the guard.
   */
  lastTouchTimeRef?: RefObject<number>;
  /** Also listen for non-touch `pointerdown` / `mousedown` to disarm early (e.g. desktop drag). */
  disarmOnPointerAndMouse?: boolean;
}

export interface GhostClickGuard {
  arm: (windowMs: number) => void;
  disarm: () => void;
  isSuppressed: () => boolean;
}

/**
 * Capture-phase window click suppressor for touch long-press or drag release:
 * swallows a single synthetic ghost `click` so it can neither trigger row selection
 * nor immediately dismiss/click a newly mounted bottom sheet. Disarms immediately
 * after swallowing that click, on any deliberate next touch/pointer press, on timeout,
 * or on unmount.
 */
export function useGhostClickGuard(options: UseGhostClickGuardOptions = {}): GhostClickGuard {
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressUntilRef = useRef(0);
  const lastTouchTimeRef = options.lastTouchTimeRef;
  const disarmOnPointerAndMouse = Boolean(options.disarmOnPointerAndMouse);

  const disarm = useCallback(() => {
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  }, []);

  const arm = useCallback(
    (windowMs: number) => {
      disarm();
      const expiresAt = Date.now() + windowMs;
      suppressUntilRef.current = expiresAt;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        suppressUntilRef.current = 0;
        window.removeEventListener('click', onCaptureClick, true);
        window.removeEventListener('touchstart', onNextTouchStart, true);
        if (disarmOnPointerAndMouse) {
          window.removeEventListener('pointerdown', onNextPointerDown, true);
          window.removeEventListener('mousedown', onNextMouseDown, true);
        }
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (cleanupRef.current === cleanup) {
          cleanupRef.current = null;
        }
      };

      const onCaptureClick = (ev: MouseEvent) => {
        if (Date.now() <= expiresAt) {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
        }
        cleanup();
      };

      const onNextTouchStart = () => {
        cleanup();
      };

      const onNextPointerDown = (ev: PointerEvent) => {
        if (ev.pointerType !== 'touch') {
          cleanup();
        }
      };

      const onNextMouseDown = () => {
        const lastTouch = lastTouchTimeRef?.current ?? 0;
        if (Date.now() - lastTouch >= 600) {
          cleanup();
        }
      };

      window.addEventListener('click', onCaptureClick, true);
      window.addEventListener('touchstart', onNextTouchStart, true);
      if (disarmOnPointerAndMouse) {
        window.addEventListener('pointerdown', onNextPointerDown, true);
        window.addEventListener('mousedown', onNextMouseDown, true);
      }
      timer = setTimeout(cleanup, windowMs);
      cleanupRef.current = cleanup;
    },
    [disarm, disarmOnPointerAndMouse, lastTouchTimeRef],
  );

  const isSuppressed = useCallback(() => Date.now() < suppressUntilRef.current, []);

  useEffect(() => disarm, [disarm]);

  return { arm, disarm, isSuppressed };
}
