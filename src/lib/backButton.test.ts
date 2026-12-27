import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllBackHandlers,
  dispatchBackButton,
  registerBackHandler,
} from './backButton';

describe('Android backButton LIFO handler stack', () => {
  beforeEach(() => {
    clearAllBackHandlers();
  });

  it('returns false when no handlers are registered', () => {
    expect(dispatchBackButton()).toBe(false);
  });

  it('dispatches in LIFO order and stops at the first consuming handler', () => {
    const calls: string[] = [];
    registerBackHandler(() => {
      calls.push('bottom');
      return true;
    });
    registerBackHandler(() => {
      calls.push('top');
      return true;
    });

    expect(dispatchBackButton()).toBe(true);
    expect(calls).toEqual(['top']);
  });

  it('falls through when a higher handler returns false', () => {
    const calls: string[] = [];
    registerBackHandler(() => {
      calls.push('bottom');
      return true;
    });
    registerBackHandler(() => {
      calls.push('top-pass');
      return false;
    });

    expect(dispatchBackButton()).toBe(true);
    expect(calls).toEqual(['top-pass', 'bottom']);
  });

  it('removes unregistered handlers cleanly', () => {
    const calls: string[] = [];
    const unsubA = registerBackHandler(() => {
      calls.push('a');
      return true;
    });
    const unsubB = registerBackHandler(() => {
      calls.push('b');
      return true;
    });

    unsubB();
    expect(dispatchBackButton()).toBe(true);
    expect(calls).toEqual(['a']);

    unsubA();
    expect(dispatchBackButton()).toBe(false);
  });

  it('iterates over a snapshot so self-unregistering handlers do not skip lower entries', () => {
    const called: string[] = [];
    registerBackHandler(() => {
      called.push('bottom');
      return true;
    });
    registerBackHandler(() => {
      called.push('middle');
      return false;
    });
    let unregTop: (() => void) | null = null;
    unregTop = registerBackHandler(() => {
      called.push('top');
      unregTop?.();
      return false;
    });

    expect(dispatchBackButton()).toBe(true);
    expect(called).toEqual(['top', 'middle', 'bottom']);
  });

  it('skips handlers explicitly unregistered by a higher handler during dispatch', () => {
    const called: string[] = [];
    const unregLower = registerBackHandler(() => {
      called.push('lower');
      return true;
    });
    registerBackHandler(() => {
      called.push('upper');
      unregLower();
      return false;
    });

    expect(dispatchBackButton()).toBe(false);
    expect(called).toEqual(['upper']);
  });

  it('continues dispatching when a handler throws an error', () => {
    const bottom = vi.fn(() => true);
    registerBackHandler(bottom);
    registerBackHandler(() => {
      throw new Error('boom');
    });

    expect(dispatchBackButton()).toBe(true);
    expect(bottom).toHaveBeenCalledTimes(1);
  });
});
