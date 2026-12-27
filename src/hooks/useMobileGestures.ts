import { useEffect, useRef, useState } from 'react';
import {
  isInsideHorizontallyScrollableChild,
  isInteractiveControl,
} from './gestureTargets';

export const PTR_THRESHOLD = 56;
export const PTR_MAX_PULL = 88;
export const PULL_UP_BOTTOM_TOLERANCE = 24;
export const SWIPE_BACK_DISTANCE = 84;
export const SWIPE_BACK_FAST_DISTANCE = 44;
export const SWIPE_BACK_FAST_VELOCITY = 0.45; // px/ms

/**
 * True when a scroll container is within `tolerance` px of its bottom edge.
 */
export function isScrolledNearBottom(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  tolerance = PULL_UP_BOTTOM_TOLERANCE,
): boolean {
  return scrollHeight - scrollTop - clientHeight <= tolerance;
}

/**
 * Compute damped pull distance for pull-to-refresh so the gesture feels elastic.
 */
export function computeDampedPull(rawDy: number): number {
  if (rawDy <= 0) return 0;
  // Elastic damping curve that eases smoothly toward PTR_MAX_PULL
  const damped = rawDy * 0.48;
  if (damped <= PTR_THRESHOLD) return Math.round(damped);
  const extra = damped - PTR_THRESHOLD;
  return Math.round(Math.min(PTR_MAX_PULL, PTR_THRESHOLD + extra * 0.35));
}

/**
 * Decide whether a released horizontal right-swipe should trigger back navigation.
 */
export function shouldTriggerSwipeBack(dx: number, durationMs: number): boolean {
  if (dx >= SWIPE_BACK_DISTANCE) return true;
  if (dx >= SWIPE_BACK_FAST_DISTANCE && durationMs > 0) {
    return dx / durationMs >= SWIPE_BACK_FAST_VELOCITY;
  }
  return false;
}

function isInsideInteractiveHorizontal(
  target: EventTarget | null,
  boundary?: HTMLElement | null,
): boolean {
  return isInteractiveControl(target) || isInsideHorizontallyScrollableChild(target, boundary);
}

export type PullRefreshState = 'idle' | 'pulling' | 'ready' | 'refreshing';

export interface PullToRefreshResult {
  pullDistance: number;
  state: PullRefreshState;
  isDragging: boolean;
}

/**
 * Native-feeling touch Pull-to-Refresh attached to any vertical scroll container.
 */
export function usePullToRefresh(options: {
  target: HTMLElement | null;
  onRefresh: () => void | Promise<void>;
  refreshing?: boolean;
  enabled?: boolean;
}): PullToRefreshResult {
  const { target, onRefresh, refreshing = false, enabled = true } = options;
  const [pullDistance, setPullDistance] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(refreshing);
  refreshingRef.current = refreshing;

  useEffect(() => {
    const el = target;
    if (!enabled || !el) return;

    let active = false;
    let locked = false;
    let startX = 0;
    let startY = 0;
    let currentPull = 0;
    let startTarget: EventTarget | null = null;

    const reset = () => {
      active = false;
      locked = false;
      currentPull = 0;
      startTarget = null;
      setIsDragging(false);
      setPullDistance(0);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (active || locked) reset();
        return;
      }
      if (refreshingRef.current) return;
      if (el.scrollTop > 1) return;
      if (isInteractiveControl(e.target)) return;
      active = true;
      locked = false;
      currentPull = 0;
      startTarget = e.target;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!locked) {
        if (e.defaultPrevented) {
          active = false;
          startTarget = null;
          return;
        }
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Abort if scrolling upward, moved off top, horizontal swipe dominates, or inside horizontal scroller
        if (
          dy <= 0 ||
          el.scrollTop > 1 ||
          Math.abs(dx) > dy * 0.85 ||
          isInsideInteractiveHorizontal(startTarget, el)
        ) {
          active = false;
          startTarget = null;
          return;
        }
        locked = true;
        setIsDragging(true);
      }

      if (dy <= 0) {
        currentPull = 0;
        setPullDistance(0);
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      currentPull = computeDampedPull(dy);
      setPullDistance(currentPull);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 0) {
        reset();
        return;
      }
      const triggered = locked && currentPull >= PTR_THRESHOLD && !refreshingRef.current;
      reset();
      if (triggered) {
        void onRefreshRef.current();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', reset, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', reset);
      reset();
    };
  }, [target, enabled]);

  const state: PullRefreshState = refreshing
    ? 'refreshing'
    : pullDistance >= PTR_THRESHOLD
      ? 'ready'
      : pullDistance > 0
        ? 'pulling'
        : 'idle';

  return {
    pullDistance: refreshing ? Math.max(pullDistance, 44) : pullDistance,
    state,
    isDragging,
  };
}

/**
 * Elastic bottom Pull-Up-to-Refresh for Live threads when already scrolled to the bottom.
 */
export function usePullUpToRefresh(options: {
  target: HTMLElement | null;
  onRefresh: () => void | Promise<void>;
  refreshing?: boolean;
  enabled?: boolean;
  bottomTolerance?: number;
}): PullToRefreshResult {
  const {
    target,
    onRefresh,
    refreshing = false,
    enabled = true,
    bottomTolerance = PULL_UP_BOTTOM_TOLERANCE,
  } = options;
  const [pullDistance, setPullDistance] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(refreshing);
  refreshingRef.current = refreshing;

  useEffect(() => {
    const el = target;
    if (!enabled || !el) return;

    let active = false;
    let locked = false;
    let startX = 0;
    let startY = 0;
    let currentPull = 0;
    let startTarget: EventTarget | null = null;

    const reset = () => {
      active = false;
      locked = false;
      currentPull = 0;
      startTarget = null;
      setIsDragging(false);
      setPullDistance(0);
    };

    const nearBottom = () =>
      isScrolledNearBottom(el.scrollTop, el.clientHeight, el.scrollHeight, bottomTolerance);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (active || locked) reset();
        return;
      }
      if (refreshingRef.current) return;
      if (!nearBottom()) return;
      if (isInteractiveControl(e.target)) return;
      active = true;
      locked = false;
      currentPull = 0;
      startTarget = e.target;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!locked) {
        if (e.defaultPrevented) {
          active = false;
          startTarget = null;
          return;
        }
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Abort if dragging downward, moved away from bottom, horizontal swipe dominates, or inside horizontal scroller
        if (
          dy >= 0 ||
          !nearBottom() ||
          Math.abs(dx) > Math.abs(dy) * 0.85 ||
          isInsideInteractiveHorizontal(startTarget, el)
        ) {
          active = false;
          startTarget = null;
          return;
        }
        locked = true;
        setIsDragging(true);
      }

      if (dy >= 0) {
        currentPull = 0;
        setPullDistance(0);
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      currentPull = computeDampedPull(-dy);
      setPullDistance(currentPull);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 0) {
        reset();
        return;
      }
      const triggered = locked && currentPull >= PTR_THRESHOLD && !refreshingRef.current;
      reset();
      if (triggered) {
        void onRefreshRef.current();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', reset, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', reset);
      reset();
    };
  }, [target, enabled, bottomTolerance]);

  const state: PullRefreshState = refreshing
    ? 'refreshing'
    : pullDistance >= PTR_THRESHOLD
      ? 'ready'
      : pullDistance > 0
        ? 'pulling'
        : 'idle';

  return {
    pullDistance: refreshing ? Math.max(pullDistance, 44) : pullDistance,
    state,
    isDragging,
  };
}

export interface SwipeBackResult {
  offsetX: number;
  progress: number;
  isSwiping: boolean;
}

/**
 * Mobile swipe-right gesture to navigate back (e.g. Reader -> List, or left-edge List -> Boards).
 */
export function useSwipeBack(options: {
  target: HTMLElement | null;
  onBack: () => void;
  enabled?: boolean;
  /** When true, only starts when touch begins within 44px of the left screen edge */
  edgeOnly?: boolean;
}): SwipeBackResult {
  const { target, onBack, enabled = true, edgeOnly = false } = options;
  const [offsetX, setOffsetX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    const el = target;
    if (!enabled || !el) return;

    let active = false;
    let locked = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastDx = 0;
    let startTarget: EventTarget | null = null;

    const reset = () => {
      active = false;
      locked = false;
      lastDx = 0;
      startTarget = null;
      setIsSwiping(false);
      setOffsetX(0);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (active || locked) reset();
        return;
      }
      if (window.innerWidth >= 768) return;
      const touch = e.touches[0];
      if (edgeOnly && touch.clientX > 44) return;
      if (isInteractiveControl(e.target)) return;
      active = true;
      locked = false;
      lastDx = 0;
      startTarget = e.target;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!locked) {
        if (e.defaultPrevented) {
          active = false;
          startTarget = null;
          return;
        }
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        if (dx <= 0 || dx < Math.abs(dy) * 1.4 || isInsideInteractiveHorizontal(startTarget, el)) {
          active = false;
          startTarget = null;
          return;
        }
        locked = true;
        setIsSwiping(true);
      }

      if (dx <= 0) {
        lastDx = 0;
        setOffsetX(0);
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      lastDx = Math.min(220, dx);
      setOffsetX(lastDx);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 0) {
        reset();
        return;
      }
      const durationMs = Math.max(1, Date.now() - startTime);
      const triggered = locked && shouldTriggerSwipeBack(lastDx, durationMs);
      reset();
      if (triggered) {
        onBackRef.current();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', reset, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', reset);
      reset();
    };
  }, [target, enabled, edgeOnly]);

  return {
    offsetX,
    progress: Math.min(1, offsetX / SWIPE_BACK_DISTANCE),
    isSwiping,
  };
}
