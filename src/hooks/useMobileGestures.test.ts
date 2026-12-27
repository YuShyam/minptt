// @vitest-environment happy-dom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PTR_MAX_PULL,
  PTR_THRESHOLD,
  PULL_UP_BOTTOM_TOLERANCE,
  SWIPE_BACK_DISTANCE,
  computeDampedPull,
  isScrolledNearBottom,
  shouldTriggerSwipeBack,
  usePullToRefresh,
  usePullUpToRefresh,
  useSwipeBack,
  type PullToRefreshResult,
  type SwipeBackResult,
} from './useMobileGestures';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeTouchEvent(
  type: string,
  x: number,
  y: number,
  opts: {
    touches?: Array<{ clientX: number; clientY: number }>;
    cancelable?: boolean;
  } = {},
): Event {
  const evt = new Event(type, { bubbles: true, cancelable: opts.cancelable ?? true });
  const touchList = opts.touches ?? (type === 'touchend' ? [] : [{ clientX: x, clientY: y }]);
  Object.defineProperty(evt, 'touches', { value: touchList });
  Object.defineProperty(evt, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
  return evt;
}

describe('mobile gesture helpers', () => {
  it('computes smooth damped pull-to-refresh distances bounded by max pull', () => {
    expect(computeDampedPull(-20)).toBe(0);
    expect(computeDampedPull(0)).toBe(0);
    expect(computeDampedPull(60)).toBeGreaterThan(0);
    expect(computeDampedPull(60)).toBeLessThan(PTR_THRESHOLD);
    expect(computeDampedPull(140)).toBeGreaterThanOrEqual(PTR_THRESHOLD);
    expect(computeDampedPull(1000)).toBeLessThanOrEqual(PTR_MAX_PULL);
  });

  it('triggers swipe-back on long drag or fast flick, and ignores short slow drags', () => {
    expect(shouldTriggerSwipeBack(SWIPE_BACK_DISTANCE, 400)).toBe(true);
    expect(shouldTriggerSwipeBack(55, 80)).toBe(true); // fast flick: 0.68 px/ms
    expect(shouldTriggerSwipeBack(55, 300)).toBe(false); // slow short drag
    expect(shouldTriggerSwipeBack(25, 20)).toBe(false); // too short even if fast
  });

  it('detects near-bottom scroll boundaries accurately', () => {
    expect(isScrolledNearBottom(400, 600, 1000)).toBe(true);
    expect(isScrolledNearBottom(376, 600, 1000)).toBe(true); // exactly 24px
    expect(isScrolledNearBottom(375, 600, 1000)).toBe(false); // 25px > 24px
    expect(isScrolledNearBottom(0, 600, 500)).toBe(true); // short non-scrolling content
    expect(isScrolledNearBottom(352, 600, 1000, 48)).toBe(true);
    expect(PULL_UP_BOTTOM_TOLERANCE).toBe(24);
  });
});

describe('usePullUpToRefresh', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function mountPullUpHarness(onRefresh: () => void) {
    let latest: PullToRefreshResult = { pullDistance: 0, state: 'idle', isDragging: false };
    let scrollerEl: HTMLDivElement | null = null;

    function Harness() {
      const [el, setEl] = useState<HTMLDivElement | null>(null);
      scrollerEl = el;
      latest = usePullUpToRefresh({ target: el, onRefresh });
      return React.createElement('div', { ref: setEl });
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
      root.render(React.createElement(Harness));
    });

    return {
      get el() {
        return scrollerEl!;
      },
      get state() {
        return latest;
      },
      unmount() {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  it('transitions idle -> pulling -> ready and triggers onRefresh when pulled up past threshold at bottom', () => {
    const onRefresh = vi.fn();
    const harness = mountPullUpHarness(onRefresh);

    Object.defineProperty(harness.el, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(harness.el, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(harness.el, 'scrollTop', { configurable: true, value: 585 }); // 15px from bottom

    // Pull up slightly -> pulling state
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 180, 440)); // dy = -60 -> damped ~29px
    });
    expect(harness.state.state).toBe('pulling');
    expect(harness.state.isDragging).toBe(true);
    expect(harness.state.pullDistance).toBeGreaterThan(0);
    expect(harness.state.pullDistance).toBeLessThan(PTR_THRESHOLD);

    // Pull up past threshold (dy = -150 -> damped >= 56px) -> ready state
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 180, 350));
    });
    expect(harness.state.state).toBe('ready');
    expect(harness.state.pullDistance).toBeGreaterThanOrEqual(PTR_THRESHOLD);

    // Release -> triggers onRefresh and resets to idle
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchend', 180, 350));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(harness.state.state).toBe('idle');
    expect(harness.state.pullDistance).toBe(0);

    harness.unmount();
  });

  it('ignores pull-up when not near bottom, when dragging downward, or when horizontal swipe dominates', () => {
    const onRefresh = vi.fn();
    const harness = mountPullUpHarness(onRefresh);

    Object.defineProperty(harness.el, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(harness.el, 'clientHeight', { configurable: true, value: 600 });

    // 1. Not at bottom (100px away) -> ignored
    Object.defineProperty(harness.el, 'scrollTop', { configurable: true, value: 500 });
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 180, 300));
      harness.el.dispatchEvent(makeTouchEvent('touchend', 180, 300));
    });
    expect(onRefresh).not.toHaveBeenCalled();

    // 2. At bottom, dragging DOWN (scrolling up) -> ignored
    Object.defineProperty(harness.el, 'scrollTop', { configurable: true, value: 600 });
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchstart', 180, 300));
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 180, 480));
      harness.el.dispatchEvent(makeTouchEvent('touchend', 180, 480));
    });
    expect(harness.state.state).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();

    // 3. At bottom, horizontal swipe dominates -> ignored
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchstart', 100, 500));
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 260, 460));
      harness.el.dispatchEvent(makeTouchEvent('touchend', 260, 460));
    });
    expect(harness.state.state).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();

    harness.unmount();
  });

  it('resets on multi-touch pinch and ignores Text-node targets inside [data-no-gesture="true"] and .ptt-board-mode', () => {
    const onRefresh = vi.fn();
    const harness = mountPullUpHarness(onRefresh);

    Object.defineProperty(harness.el, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(harness.el, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(harness.el, 'scrollTop', { configurable: true, value: 600 });

    // 1. Multi-touch added mid-pull -> resets immediately and lifting 2nd finger does NOT trigger onRefresh
    act(() => {
      harness.el.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      harness.el.dispatchEvent(makeTouchEvent('touchmove', 180, 340)); // locked & ready
    });
    expect(harness.state.state).toBe('ready');

    act(() => {
      harness.el.dispatchEvent(
        makeTouchEvent('touchstart', 180, 340, {
          touches: [
            { clientX: 180, clientY: 340 },
            { clientX: 240, clientY: 380 },
          ],
        }),
      );
      harness.el.dispatchEvent(
        makeTouchEvent('touchend', 240, 380, {
          touches: [{ clientX: 180, clientY: 340 }],
        }),
      );
    });
    expect(harness.state.state).toBe('idle');
    expect(harness.state.pullDistance).toBe(0);
    expect(onRefresh).not.toHaveBeenCalled();

    // 2. WebKit Text node inside [data-no-gesture="true"] -> ignored
    const noGesture = document.createElement('div');
    noGesture.setAttribute('data-no-gesture', 'true');
    const textNode = document.createTextNode('Interactive label');
    noGesture.appendChild(textNode);
    harness.el.appendChild(noGesture);

    act(() => {
      textNode.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      textNode.dispatchEvent(makeTouchEvent('touchmove', 180, 320));
      textNode.dispatchEvent(makeTouchEvent('touchend', 180, 320));
    });
    expect(onRefresh).not.toHaveBeenCalled();

    // 3. WebKit Text node inside overflowing .ptt-board-mode -> ignored
    const ansiBlock = document.createElement('div');
    ansiBlock.className = 'ptt-board-mode';
    Object.defineProperty(ansiBlock, 'scrollWidth', { configurable: true, value: 800 });
    Object.defineProperty(ansiBlock, 'clientWidth', { configurable: true, value: 360 });
    const ansiText = document.createTextNode('ANSI line');
    ansiBlock.appendChild(ansiText);
    harness.el.appendChild(ansiBlock);

    act(() => {
      ansiText.dispatchEvent(makeTouchEvent('touchstart', 180, 500));
      ansiText.dispatchEvent(makeTouchEvent('touchmove', 180, 320));
      ansiText.dispatchEvent(makeTouchEvent('touchend', 180, 320));
    });
    expect(onRefresh).not.toHaveBeenCalled();

    harness.unmount();
  });
});

describe('usePullToRefresh & useSwipeBack hardening', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('prevents cross-gesture dual-lock when defaultPrevented is set and handles multi-touch & non-cancelable events', () => {
    const onRefresh = vi.fn();
    const onBack = vi.fn();
    let ptrState: PullToRefreshResult = { pullDistance: 0, state: 'idle', isDragging: false };
    let swipeState: SwipeBackResult = { offsetX: 0, progress: 0, isSwiping: false };
    let outerEl: HTMLDivElement | null = null;
    let innerEl: HTMLDivElement | null = null;

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });

    function NestedHarness() {
      const [outer, setOuter] = useState<HTMLDivElement | null>(null);
      const [inner, setInner] = useState<HTMLDivElement | null>(null);
      outerEl = outer;
      innerEl = inner;
      swipeState = useSwipeBack({ target: outer, onBack });
      ptrState = usePullToRefresh({ target: inner, onRefresh });
      return React.createElement(
        'div',
        { ref: setOuter },
        React.createElement('div', { ref: setInner }),
      );
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
      root.render(React.createElement(NestedHarness));
    });

    // Diagonal pull-down-right: inner PTR locks at 6px and calls preventDefault -> outer swipe-back must NOT dual-lock!
    act(() => {
      innerEl!.dispatchEvent(makeTouchEvent('touchstart', 50, 100));
      innerEl!.dispatchEvent(makeTouchEvent('touchmove', 65, 130)); // dy=30, dx=15 -> PTR locks and calls preventDefault
      innerEl!.dispatchEvent(makeTouchEvent('touchmove', 180, 160));
    });
    expect(ptrState.isDragging).toBe(true);
    expect(swipeState.isSwiping).toBe(false);

    // Multi-touch cancels active PTR cleanly without calling onRefresh
    act(() => {
      innerEl!.dispatchEvent(
        makeTouchEvent('touchmove', 180, 260, {
          touches: [
            { clientX: 180, clientY: 260 },
            { clientX: 220, clientY: 300 },
          ],
        }),
      );
      innerEl!.dispatchEvent(makeTouchEvent('touchend', 180, 260));
    });
    expect(ptrState.isDragging).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    // Non-cancelable touchmove during swipe-back does not throw and respects cancelable guard
    act(() => {
      outerEl!.dispatchEvent(makeTouchEvent('touchstart', 40, 200));
      outerEl!.dispatchEvent(makeTouchEvent('touchmove', 140, 204, { cancelable: false }));
      outerEl!.dispatchEvent(makeTouchEvent('touchend', 140, 204));
    });
    expect(onBack).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    container.remove();
  });
});
