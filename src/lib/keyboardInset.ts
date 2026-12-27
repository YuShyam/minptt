import { useEffect, useState } from 'react';

export const KEYBOARD_INSET_MIN_PX = 80;

export function readKeyboardOpenState(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-keyboard-open') === 'true';
}

/**
 * React hook returning whether the software keyboard is currently open,
 * driven by `html[data-keyboard-open="true"]` (updated by the native iOS
 * bridge or the web `visualViewport` fallback).
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState<boolean>(readKeyboardOpenState);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const sync = () => {
      setOpen(root.getAttribute('data-keyboard-open') === 'true');
    };
    sync();

    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-keyboard-open'],
    });
    return () => observer.disconnect();
  }, []);

  return open;
}

/**
 * Syncs `--keyboard-height` and `data-keyboard-open` on `document.documentElement`
 * from `window.visualViewport` for iOS Safari PWA and mobile browsers.
 *
 * When native iOS (`data-native-keyboard="ios"`) owns keyboard height updates
 * directly via UIKit notifications, this avoids mutating `--keyboard-height`
 * and only snaps stray viewport scroll offsets back to `(0, 0)`.
 */
export function installKeyboardInsetSync(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  const vv = window.visualViewport;
  if (!vv) {
    if (root.getAttribute('data-native-keyboard') !== 'ios') {
      root.style.setProperty('--keyboard-height', '0px');
      root.setAttribute('data-keyboard-open', 'false');
    }
    return () => {};
  }

  const sync = () => {
    if (root.getAttribute('data-native-keyboard') === 'ios') {
      if (vv.offsetTop > 0) {
        window.scrollTo?.(0, 0);
      }
      return;
    }

    const rawInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const inset = rawInset >= KEYBOARD_INSET_MIN_PX ? rawInset : 0;
    root.style.setProperty('--keyboard-height', `${inset}px`);
    root.setAttribute('data-keyboard-open', inset > 0 ? 'true' : 'false');
    if (inset > 0 && vv.offsetTop > 0) {
      window.scrollTo?.(0, 0);
    }
  };

  sync();
  vv.addEventListener('resize', sync);
  vv.addEventListener('scroll', sync);

  return () => {
    vv.removeEventListener('resize', sync);
    vv.removeEventListener('scroll', sync);
  };
}
