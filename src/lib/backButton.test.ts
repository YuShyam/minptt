import { beforeEach, describe, expect, it } from 'vitest';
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
});
