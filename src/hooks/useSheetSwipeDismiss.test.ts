// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SHEET_DISMISS_OUT_MS,
  SHEET_DISMISS_THRESHOLD_PX,
  SHEET_SNAP_BACK_MS,
  computeRecentVelocity,
  computeSheetBackdropOpacity,
  shouldDismissSheet,
  useSheetSwipeDismiss,
  type UseSheetSwipeDismissOptions,
  type UseSheetSwipeDismissResult,
} from './useSheetSwipeDismiss';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeTouchEvent(type: string, x: number, y: number, count = 1): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true });
  const touchList = Array.from({ length: count }, (_, i) => ({
    clientX: x + i * 20,
    clientY: y + i * 20,
  }));
  Object.defineProperty(evt, 'touches', { value: type === 'touchend' ? [] : touchList });
  Object.defineProperty(evt, 'changedTouches', { value: touchList });
  return evt;
}

describe('useSheetSwipeDismiss pure helpers', () => {
  it('decides dismiss accurately on distance threshold or fast downward flick', () => {
    expect(shouldDismissSheet(0, 0)).toBe(false);
    expect(shouldDismissSheet(-40, 1.2)).toBe(false);
    expect(shouldDismissSheet(SHEET_DISMISS_THRESHOLD_PX, 0.05)).toBe(true);
    expect(shouldDismissSheet(40, 0.65)).toBe(true); // fast flick >= 32px & >= 0.45 px/ms
    expect(shouldDismissSheet(40, 0.25)).toBe(false); // slow short drag
    expect(shouldDismissSheet(24, 1.5)).toBe(false); // too short even if fast
    expect(shouldDismissSheet(48, -0.3)).toBe(false); // reversed upward before release
    expect(shouldDismissSheet(60, 0.1, { thresholdPx: 50 })).toBe(true);
  });

  it('computes proportional backdrop opacity bounded in [0.12, 1]', () => {
    expect(computeSheetBackdropOpacity(0)).toBe(1);
    expect(computeSheetBackdropOpacity(-10)).toBe(1);
    const mid = computeSheetBackdropOpacity(140, 400);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(0.5);
    expect(computeSheetBackdropOpacity(1000, 400)).toBe(0.12);
  });

  it('computes recent velocity while zeroing paused releases and preserving upward reversals', () => {
    expect(computeRecentVelocity([], 100)).toBe(0);
    expect(computeRecentVelocity([{ y: 100, t: 0 }], 50)).toBe(0);

    // Pause > 100ms before release -> velocity 0
    expect(
      computeRecentVelocity(
        [
          { y: 100, t: 0 },
          { y: 160, t: 50 },
        ],
        220,
      ),
    ).toBe(0);

    // Pause then fast flick in the last 60ms -> high positive velocity
    const flickV = computeRecentVelocity(
      [
        { y: 100, t: 0 },
        { y: 102, t: 300 },
        { y: 156, t: 360 },
      ],
      370,
    );
    expect(flickV).toBeGreaterThan(0.8);

    // Reversed upward before release -> negative velocity
    const upV = computeRecentVelocity(
      [
        { y: 100, t: 0 },
        { y: 160, t: 40 },
        { y: 130, t: 80 },
      ],
      85,
    );
    expect(upV).toBeLessThan(0);
  });
});

describe('useSheetSwipeDismiss hook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  function mountSheetHarness(options: Partial<UseSheetSwipeDismissOptions> & { onClose: () => void }) {
    let latest!: UseSheetSwipeDismissResult;
    let onHeaderCloseClick = vi.fn();
    let onItemClick = vi.fn();

    function Harness(props: Partial<UseSheetSwipeDismissOptions> & { onClose: () => void }) {
      const swipe = useSheetSwipeDismiss(props);
      latest = swipe;
      return React.createElement(
        'div',
        { role: 'dialog', 'aria-modal': 'true' },
        React.createElement('div', { 'data-testid': 'backdrop', style: swipe.backdropStyle }),
        React.createElement(
          'div',
          { ref: swipe.sheetRef, 'data-testid': 'sheet', style: swipe.sheetStyle },
          React.createElement(
            'div',
            { 'data-testid': 'handle', ...swipe.handleProps },
            React.createElement('div', { 'data-sheet-grabber': 'true', 'data-testid': 'grabber' }),
            React.createElement(
              'button',
              {
                type: 'button',
                'data-testid': 'header-close',
                onClick: () => onHeaderCloseClick(),
              },
              'Close',
            ),
          ),
          React.createElement(
            'div',
            { ref: swipe.scrollRef, 'data-testid': 'body' },
            React.createElement('input', { 'data-testid': 'input', type: 'text' }),
            React.createElement('textarea', { 'data-testid': 'textarea' }),
            React.createElement(
              'button',
              {
                type: 'button',
                'data-testid': 'item',
                onClick: () => onItemClick(),
              },
              'Item',
            ),
          ),
        ),
      );
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    const renderWith = (nextOpts: Partial<UseSheetSwipeDismissOptions> & { onClose: () => void }) => {
      act(() => {
        root.render(React.createElement(Harness, nextOpts));
      });
    };

    renderWith(options);

    return {
      container,
      renderWith,
      get state() {
        return latest;
      },
      get sheet() {
        return container.querySelector('[data-testid="sheet"]') as HTMLDivElement;
      },
      get handle() {
        return container.querySelector('[data-testid="handle"]') as HTMLDivElement;
      },
      get grabber() {
        return container.querySelector('[data-testid="grabber"]') as HTMLDivElement;
      },
      get headerClose() {
        return container.querySelector('[data-testid="header-close"]') as HTMLButtonElement;
      },
      get body() {
        return container.querySelector('[data-testid="body"]') as HTMLDivElement;
      },
      get input() {
        return container.querySelector('[data-testid="input"]') as HTMLInputElement;
      },
      get item() {
        return container.querySelector('[data-testid="item"]') as HTMLButtonElement;
      },
      onHeaderCloseClick,
      onItemClick,
      unmount() {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  it('tracks live translateY and proportional backdrop fade on handle drag and dismisses past threshold', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose });

    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(100);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 210)); // dy = 110 >= 84
    });

    expect(h.state.isDragging).toBe(true);
    expect(h.state.dragY).toBe(110);
    expect(h.state.backdropOpacity).toBeLessThan(1);
    expect(h.state.sheetStyle.transform).toBe('translate3d(0, 110px, 0)');
    expect(h.state.sheetStyle.transition).toBe('none');

    act(() => {
      vi.advanceTimersByTime(50);
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 210));
    });

    expect(h.state.isDismissing).toBe(true);
    expect(h.state.backdropOpacity).toBe(0);
    expect(h.state.sheetStyle.transform).toBe('translate3d(0, 100%, 0)');
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.unmount();
  });

  it('dismisses on fast downward flick (>= 32px & >= 0.45 px/ms) and springs back on slow short drag', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose });

    // Before any drag, entrance CSS animations are allowed to play normally
    expect(h.state.sheetStyle.animation).toBeUndefined();
    expect(h.state.backdropStyle.animation).toBeUndefined();

    // 1. Slow short drag: dy = 50px over 400ms (0.125 px/ms) -> spring back
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(400);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 150));
    });
    expect(h.state.dragY).toBe(50);

    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 150));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(h.state.isDragging).toBe(false);
    expect(h.state.isDismissing).toBe(false);
    expect(h.state.dragY).toBe(0);
    expect(h.state.sheetStyle.transition).toContain(`${SHEET_SNAP_BACK_MS}ms`);

    // After snap-back settles, animation: 'none' MUST persist so entrance animations never replay/flash!
    act(() => {
      vi.advanceTimersByTime(SHEET_SNAP_BACK_MS);
    });
    expect(h.state.sheetStyle.transition).toBeUndefined();
    expect(h.state.sheetStyle.animation).toBe('none');
    expect(h.state.backdropStyle.animation).toBe('none');

    // Re-opening (enabled false -> true) resets hasInteracted so entrance animations play fresh next time
    h.renderWith({ onClose, enabled: false });
    h.renderWith({ onClose, enabled: true });
    expect(h.state.sheetStyle.animation).toBeUndefined();
    expect(h.state.backdropStyle.animation).toBeUndefined();

    // 2. Fast flick: dy = 44px over 50ms (0.88 px/ms) -> dismisses!
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(50);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 144));
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 144));
    });
    expect(h.state.isDismissing).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.unmount();
  });

  it('clamps upward pull to 0 so the sheet never detaches from the bottom edge', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose });

    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(30);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 260)); // lock downward at dy=60
      vi.advanceTimersByTime(30);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 140)); // pull upward dy=-60
    });
    expect(h.state.isDragging).toBe(true);
    expect(h.state.dragY).toBe(0);
    expect(h.state.backdropOpacity).toBe(1);

    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 140));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).not.toHaveBeenCalled();

    h.unmount();
  });

  it('pulls down from scrollable body at scrollTop === 0, but never steals scroll when scrollTop > 0', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose });

    // Scrolled down inside body -> body pull-down MUST NOT drag the sheet
    Object.defineProperty(h.body, 'scrollTop', { configurable: true, writable: true, value: 120 });
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(40);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 180, 340));
      h.body.dispatchEvent(makeTouchEvent('touchend', 180, 340));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(h.state.isDragging).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    // Still scrolled down inside body, dragging the HANDLE still works!
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(40);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 220));
    });
    expect(h.state.isDragging).toBe(true);
    expect(h.state.dragY).toBe(120);
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchcancel', 180, 220));
      vi.advanceTimersByTime(SHEET_SNAP_BACK_MS);
    });

    // At scrollTop === 0, pulling UP inside body releases immediately for normal list scrolling
    h.body.scrollTop = 0;
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 180, 300));
      vi.advanceTimersByTime(30);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 180, 220)); // upward scroll
      h.body.dispatchEvent(makeTouchEvent('touchend', 180, 220));
    });
    expect(h.state.isDragging).toBe(false);

    // At scrollTop === 0, pulling DOWN inside body drags & dismisses smoothly!
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(40);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 180, 310));
    });
    expect(h.state.isDragging).toBe(true);
    expect(h.state.dragY).toBe(110);
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchend', 180, 310));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.unmount();
  });

  it('ignores horizontal swipes, editable inputs, and respects handleOnly + canDismiss veto', () => {
    const onClose = vi.fn();
    const canDismiss = vi.fn(() => false);
    const h = mountSheetHarness({ onClose, canDismiss });

    // 1. Horizontal gesture -> ignored
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 100, 200));
      vi.advanceTimersByTime(40);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 220, 230)); // |dx|=120 > |dy|=30
      h.body.dispatchEvent(makeTouchEvent('touchend', 220, 230));
    });
    expect(h.state.isDragging).toBe(false);

    // 2. Touch starting in <input> -> ignored
    act(() => {
      h.input.dispatchEvent(makeTouchEvent('touchstart', 120, 200));
      vi.advanceTimersByTime(40);
      h.input.dispatchEvent(makeTouchEvent('touchmove', 120, 340));
      h.input.dispatchEvent(makeTouchEvent('touchend', 120, 340));
    });
    expect(h.state.isDragging).toBe(false);

    // 3. canDismiss returns false -> vetoes dismissal and springs back
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(40);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 220));
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 220));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(canDismiss).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(h.state.isDismissing).toBe(false);
    expect(h.state.dragY).toBe(0);

    // 4. handleOnly: true -> body drag ignored even at scrollTop === 0, handle drag works
    canDismiss.mockReturnValue(true);
    h.renderWith({ onClose, handleOnly: true, canDismiss });
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(40);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 180, 320));
      h.body.dispatchEvent(makeTouchEvent('touchend', 180, 320));
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      h.grabber.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(40);
      h.grabber.dispatchEvent(makeTouchEvent('touchmove', 180, 220));
      h.grabber.dispatchEvent(makeTouchEvent('touchend', 180, 220));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.unmount();
  });

  it('supports desktop mouse drag on handle while keeping header close button clickable and suppressing stray post-drag clicks', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose });

    // Clicking the close button inside the handle header must NOT start a mouse drag
    act(() => {
      h.headerClose.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 100 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 220 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 220 }));
    });
    expect(h.state.isDragging).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    // Dragging a short distance on item suppresses stray synthetic click on release
    act(() => {
      h.item.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(300);
      h.item.dispatchEvent(makeTouchEvent('touchmove', 180, 240));
      h.item.dispatchEvent(makeTouchEvent('touchend', 180, 240));
      h.item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(h.onItemClick).not.toHaveBeenCalled();

    // Advance past 600ms synthetic-mouse guard after touch
    act(() => {
      vi.advanceTimersByTime(700);
    });

    // Desktop mouse drag on grabber dismisses cleanly
    act(() => {
      h.grabber.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 180, clientY: 100 }));
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 180, clientY: 220 }));
    });
    expect(h.state.isDragging).toBe(true);
    expect(h.state.dragY).toBe(120);

    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 180, clientY: 220 }));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.unmount();
  });

  it('ignores all gestures when enabled=false and dismisses immediately under prefers-reduced-motion', () => {
    const onClose = vi.fn();
    const h = mountSheetHarness({ onClose, enabled: false });

    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(40);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 260));
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 260));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(h.state.isDragging).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    // Enable with prefers-reduced-motion -> immediate onClose with 0ms delay
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));

    try {
      h.renderWith({ onClose, enabled: true });
      act(() => {
        h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
        vi.advanceTimersByTime(40);
        h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 230));
        h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 230));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.matchMedia = origMatchMedia;
    }

    h.unmount();
  });

  it('resets isDismissing & dragY when dismiss timer fires even if onClose does not unmount, and honors [data-no-gesture="true"] and defaultPrevented', () => {
    const onClose = vi.fn(); // deliberately does NOT unmount or disable the sheet
    const h = mountSheetHarness({ onClose });

    // 1. First dismiss swipe -> onClose called, AND isDismissing resets to false so sheet is NOT latched off-screen!
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(60);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 220));
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 220));
    });
    expect(h.state.isDismissing).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(h.state.isDismissing).toBe(false);
    expect(h.state.dragY).toBe(0);
    expect(h.state.sheetStyle.pointerEvents).toBeUndefined();

    // Subsequent swipe-down dismiss still works because dismissing latch was cleared!
    act(() => {
      h.handle.dispatchEvent(makeTouchEvent('touchstart', 180, 100));
      vi.advanceTimersByTime(60);
      h.handle.dispatchEvent(makeTouchEvent('touchmove', 180, 230));
      h.handle.dispatchEvent(makeTouchEvent('touchend', 180, 230));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(h.state.isDismissing).toBe(false);

    // 2. WebKit Text node inside [data-no-gesture="true"] is ignored
    const noGesture = document.createElement('div');
    noGesture.setAttribute('data-no-gesture', 'true');
    const textNode = document.createTextNode('Opt out');
    noGesture.appendChild(textNode);
    h.body.appendChild(noGesture);

    act(() => {
      textNode.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(40);
      textNode.dispatchEvent(makeTouchEvent('touchmove', 180, 340));
      textNode.dispatchEvent(makeTouchEvent('touchend', 180, 340));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    // 3. defaultPrevented on touchmove while undecided aborts sheet lock cleanly
    const preventFirst = (ev: Event) => ev.preventDefault();
    h.body.addEventListener('touchmove', preventFirst, { capture: true });
    act(() => {
      h.body.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
      vi.advanceTimersByTime(40);
      h.body.dispatchEvent(makeTouchEvent('touchmove', 180, 340));
      h.body.dispatchEvent(makeTouchEvent('touchend', 180, 340));
      vi.advanceTimersByTime(SHEET_DISMISS_OUT_MS);
    });
    h.body.removeEventListener('touchmove', preventFirst, { capture: true });
    expect(onClose).toHaveBeenCalledTimes(2);

    h.unmount();
  });
});
