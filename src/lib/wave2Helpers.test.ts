// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAbortError, isAbortError } from '../api/http';
import { EASE_OUT_EXPO, tryVibrate } from './motion';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './safeStorage';
import { deriveUrlReplacements, stripTrailingUrlPunct } from './urlReplacements';

describe('Wave 2A shared helpers', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalLocalStorage) {
      Object.defineProperty(window, 'localStorage', originalLocalStorage);
    }
  });

  it('stripTrailingUrlPunct trims sentence punctuation and unbalanced brackets while preserving balanced Wikipedia parens', () => {
    expect(stripTrailingUrlPunct('https://en.wikipedia.org/wiki/Rust_(programming_language)')).toBe(
      'https://en.wikipedia.org/wiki/Rust_(programming_language)',
    );
    expect(stripTrailingUrlPunct('(https://en.wikipedia.org/wiki/Rust_(programming_language)).'.slice(1))).toBe(
      'https://en.wikipedia.org/wiki/Rust_(programming_language)',
    );
    expect(stripTrailingUrlPunct('https://example.com/a[1].')).toBe('https://example.com/a[1]');
    expect(stripTrailingUrlPunct('https://example.com/a]!?')).toBe('https://example.com/a');
    expect(stripTrailingUrlPunct('https://example.com/test,;')).toBe('https://example.com/test');
  });

  it('deriveUrlReplacements extracts exact URL mappings and returns empty map on structural drift or identical text', () => {
    const src = '參考 https://example.com/very/long/path/one，還有 (https://en.wikipedia.org/wiki/Rust_(programming_language))！';
    const dst = '參考 https://is.gd/abc1，還有 (https://is.gd/abc2)！';
    expect(deriveUrlReplacements(src, dst)).toEqual(
      new Map([
        ['https://example.com/very/long/path/one', 'https://is.gd/abc1'],
        ['https://en.wikipedia.org/wiki/Rust_(programming_language)', 'https://is.gd/abc2'],
      ]),
    );

    // Unchanged URLs omitted
    expect(
      deriveUrlReplacements(
        'keep https://a.co/1 shorten https://example.com/long',
        'keep https://a.co/1 shorten https://is.gd/x',
      ),
    ).toEqual(new Map([['https://example.com/long', 'https://is.gd/x']]));

    // Identical or empty text
    expect(deriveUrlReplacements(src, src).size).toBe(0);
    expect(deriveUrlReplacements('', dst).size).toBe(0);
    expect(deriveUrlReplacements('no urls here', 'no urls here!').size).toBe(0);

    // Non-URL gap or tail mismatch returns empty map
    expect(deriveUrlReplacements('prefix https://example.com/long', 'changed https://is.gd/x').size).toBe(0);
    expect(deriveUrlReplacements('https://example.com/long tail', 'https://is.gd/x other').size).toBe(0);

    // Multi-line text with duplicate URLs
    const multiSrc = 'line1 https://example.com/dup\nline2 https://example.com/dup';
    const multiDst = 'line1 https://is.gd/d\nline2 https://is.gd/d';
    expect(deriveUrlReplacements(multiSrc, multiDst)).toEqual(
      new Map([['https://example.com/dup', 'https://is.gd/d']]),
    );
  });

  it('safeStorage handles reads/writes/removes and swallows SecurityError/QuotaExceededError', () => {
    const store = new Map<string, string>();
    const memStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } satisfies Storage;
    Object.defineProperty(window, 'localStorage', { value: memStorage, configurable: true });

    expect(safeStorageGet('missing')).toBeNull();
    expect(safeStorageSet('k', 'v')).toBe(true);
    expect(safeStorageGet('k')).toBe('v');
    safeStorageRemove('k');
    expect(safeStorageGet('k')).toBeNull();

    const throwingStorage: Storage = {
      ...memStorage,
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    Object.defineProperty(window, 'localStorage', { value: throwingStorage, configurable: true });
    expect(safeStorageSet('k', 'v')).toBe(false);
    expect(safeStorageGet('k')).toBeNull();
    expect(() => safeStorageRemove('k')).not.toThrow();
  });

  it('createAbortError & isAbortError work with DOMException, Error, custom messages, and plain AbortError objects', () => {
    const def = createAbortError();
    expect(def.name).toBe('AbortError');
    expect(isAbortError(def)).toBe(true);

    const custom = createAbortError('已取消');
    expect(custom.name).toBe('AbortError');
    expect(custom.message).toBe('已取消');
    expect(isAbortError(custom)).toBe(true);

    expect(isAbortError({ name: 'AbortError' })).toBe(true);
    expect(isAbortError({ name: 'TimeoutError' })).toBe(false);
    expect(isAbortError(new Error('other'))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(EASE_OUT_EXPO).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
  });

  it('tryVibrate invokes navigator.vibrate safely and swallows errors', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    tryVibrate(15);
    expect(vibrate).toHaveBeenCalledWith(15);
    tryVibrate();
    expect(vibrate).toHaveBeenCalledWith(12);

    vibrate.mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => tryVibrate(10)).not.toThrow();
  });
});
