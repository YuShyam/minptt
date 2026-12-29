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

function isEditableElementFocused(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(active.isContentEditable);
}

/**
 * Syncs `--keyboard-height` and `data-keyboard-open` on `document.documentElement`
 * from `window.visualViewport` for iOS Safari PWA and mobile browsers, and also
 * detects Android `adjustResize` layout-viewport shrinkage (where `vv.height`
 * matches `window.innerHeight`, so `--keyboard-height` stays `0px` while
 * `data-keyboard-open` flips to `"true"` to clear redundant bottom safe-area gaps).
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
  let baselineWidth = window.innerWidth;
  let baselineHeight = window.innerHeight;
  let focusOutTimer: ReturnType<typeof setTimeout> | null = null;

  const sync = () => {
    if (root.getAttribute('data-native-keyboard') === 'ios') {
      if (vv && vv.offsetTop > 0) {
        window.scrollTo?.(0, 0);
      }
      return;
    }

    const curWidth = window.innerWidth;
    const curHeight = window.innerHeight;
    if (Math.abs(curWidth - baselineWidth) > 2 || curHeight > baselineHeight) {
      baselineWidth = curWidth;
      baselineHeight = curHeight;
    } else if (!isEditableElementFocused() && baselineHeight - curHeight >= KEYBOARD_INSET_MIN_PX) {
      // Desktop window resize with no focused editable input — adopt new resting height
      baselineHeight = curHeight;
    }

    const rawInset = vv ? Math.max(0, Math.round(curHeight - vv.height - vv.offsetTop)) : 0;
    const inset = rawInset >= KEYBOARD_INSET_MIN_PX ? rawInset : 0;
    const resizedByKeyboard =
      inset === 0 &&
      isEditableElementFocused() &&
      baselineHeight - curHeight >= KEYBOARD_INSET_MIN_PX;
    const isOpen = inset > 0 || resizedByKeyboard;

    root.style.setProperty('--keyboard-height', `${inset}px`);
    root.setAttribute('data-keyboard-open', isOpen ? 'true' : 'false');
    if (vv && vv.offsetTop > 0 && (inset > 0 || curHeight - vv.height >= KEYBOARD_INSET_MIN_PX)) {
      window.scrollTo?.(0, 0);
    }
  };

  const onFocusChange = () => {
    if (focusOutTimer !== null) {
      clearTimeout(focusOutTimer);
      focusOutTimer = null;
    }
    focusOutTimer = setTimeout(() => {
      focusOutTimer = null;
      sync();
    }, 0);
  };

  sync();
  vv?.addEventListener('resize', sync);
  vv?.addEventListener('scroll', sync);
  window.addEventListener('resize', sync);
  document.addEventListener('focusin', sync);
  document.addEventListener('focusout', onFocusChange);

  return () => {
    if (focusOutTimer !== null) {
      clearTimeout(focusOutTimer);
      focusOutTimer = null;
    }
    vv?.removeEventListener('resize', sync);
    vv?.removeEventListener('scroll', sync);
    window.removeEventListener('resize', sync);
    document.removeEventListener('focusin', sync);
    document.removeEventListener('focusout', onFocusChange);
  };
}
