import { useEffect, useRef } from 'react';

export type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/**
 * Registers a LIFO back-button handler. Return `true` to consume the back event,
 * or `false` to let the next lower handler process it.
 */
export function registerBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const idx = handlers.lastIndexOf(handler);
    if (idx !== -1) handlers.splice(idx, 1);
  };
}

/**
 * Dispatches a back-button press through registered handlers in LIFO order.
 * Returns `true` if a handler consumed the press.
 */
export function dispatchBackButton(): boolean {
  const snapshot = [...handlers];
  for (let i = snapshot.length - 1; i >= 0; i--) {
    const handler = snapshot[i];
    if (!handlers.includes(handler)) continue;
    try {
      if (handler()) return true;
    } catch {
      // Ignore faulty handler and continue down the stack
    }
  }
  return false;
}

/**
 * React hook that intercepts Android hardware/gesture Back presses while `active` is true.
 * Most recently activated overlay wins (LIFO). Returning `false` delegates to lower handlers.
 */
export function useBackHandler(active: boolean, handler: () => boolean | void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) return;
    return registerBackHandler(() => {
      const res = handlerRef.current();
      return res !== false;
    });
  }, [active]);
}

export function clearAllBackHandlers(): void {
  handlers.length = 0;
}
