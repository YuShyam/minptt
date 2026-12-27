/**
 * Shared touch/pointer target classifiers used across mobile gesture hooks so
 * WebKit `Text`-node targets, `[data-no-gesture="true"]` opt-outs, form controls,
 * and horizontally scrollable ancestors (including `.ptt-board-mode` and `overlay`
 * scrollers) behave identically everywhere.
 */

const BASE_INTERACTIVE_CONTROL_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [data-no-gesture="true"]';

/**
 * Safely resolves an `EventTarget` to an `Element`, handling WebKit `Text` nodes
 * (and other non-Element DOM `Node`s) by walking to `parentElement`.
 */
export function resolveTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

/**
 * Returns true if the event target is inside an interactive form control,
 * contentEditable region, `[data-no-gesture="true"]`, or an optional extra selector.
 */
export function isInteractiveControl(
  target: EventTarget | null,
  extraSelector?: string,
): boolean {
  const el = resolveTargetElement(target);
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  const selector = extraSelector
    ? `${BASE_INTERACTIVE_CONTROL_SELECTOR}, ${extraSelector}`
    : BASE_INTERACTIVE_CONTROL_SELECTOR;
  return Boolean(el.closest(selector));
}

/**
 * Returns true if the event target is inside a descendant of `stopAt` that
 * overflows horizontally and can scroll along the X axis (`overflow-x: auto|scroll|overlay`,
 * Tailwind `overflow-x-auto`/`overflow-x-scroll`, or `.ptt-board-mode`).
 *
 * Short-circuits via `scrollWidth > clientWidth + 2` before calling `getComputedStyle`
 * so non-overflowing ancestors never force style/layout recalculation.
 */
export function isInsideHorizontallyScrollableChild(
  target: EventTarget | null,
  stopAt?: HTMLElement | null,
): boolean {
  let cur = resolveTargetElement(target);
  while (cur && cur !== stopAt && cur !== document.body && cur !== document.documentElement) {
    if (cur.scrollWidth > cur.clientWidth + 2) {
      const overflowX =
        typeof window !== 'undefined' ? window.getComputedStyle(cur).overflowX : '';
      if (
        overflowX === 'auto' ||
        overflowX === 'scroll' ||
        overflowX === 'overlay' ||
        cur.classList.contains('overflow-x-auto') ||
        cur.classList.contains('overflow-x-scroll') ||
        cur.classList.contains('ptt-board-mode')
      ) {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}
