// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDetail, BbsAuthStatus, PushItem } from '../../../shared/types';
import { clearAllBackHandlers, dispatchBackButton } from '../../lib/backButton';

const mocks = vi.hoisted(() => ({
  demoMode: false,
  pushColorStyle: 'modern' as 'modern' | 'classic',
  openExternalUrl: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  bbsSnapshot: {
    status: 'logged_in' as BbsAuthStatus,
    statusText: '已連線',
    username: 'tester' as string | null,
    effectiveUsername: 'tester' as string | null,
    isAuthenticated: true,
    isBusy: false,
    hasSavedCredentials: true,
    accountState: 'connected' as 'logged_out' | 'reconnecting' | 'offline_ready' | 'connected',
    lastError: null as string | null,
  },
}));

vi.mock('../../api/linkPreview', () => ({
  getCachedLinkPreview: () => undefined,
  fetchLinkPreview: async () => null,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => false,
    getPlatform: () => 'web',
  },
  registerPlugin: () => ({}),
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT', Default: 'DEFAULT' },
  SystemBars: { setStyle: vi.fn(async () => {}) },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async () => ({ remove: async () => {} })),
  },
}));

vi.mock('../../hooks/useBbsSession', () => ({
  useBbsSession: () => mocks.bbsSnapshot,
}));

vi.mock('../../bbs/session', () => ({
  pttBbsSession: {
    getSnapshot: () => mocks.bbsSnapshot,
    pushArticle: vi.fn(async () => 1),
    deleteArticle: vi.fn(async () => {}),
    tryAutoLogin: vi.fn(async () => {}),
    handleAppResume: vi.fn(async () => {}),
  },
}));

vi.mock('../../lib/demoMode', () => ({
  isDemoMode: () => mocks.demoMode,
  DEMO_APP_DOWNLOAD_URL: 'https://github.com/example/minptt/releases',
}));

vi.mock('../../native/pttNative', async () => {
  const actual = await vi.importActual<typeof import('../../native/pttNative')>(
    '../../native/pttNative',
  );
  return {
    ...actual,
    isNativeApp: () => false,
    openExternalUrl: (...args: unknown[]) => mocks.openExternalUrl(...args),
    shareArticleNative: vi.fn(async () => 'copied' as const),
  };
});

vi.mock('../../store/useAppStore', async () => {
  const actual = await vi.importActual<typeof import('../../store/useAppStore')>(
    '../../store/useAppStore',
  );
  return {
    ...actual,
    useAppStore: () => {
      const store = actual.useAppStore();
      return {
        ...store,
        settings: {
          ...store.settings,
          pushColorStyle: mocks.pushColorStyle,
        },
      };
    },
  };
});

import { AppStoreProvider } from '../../store/useAppStore';
import { ArticleReader } from './ArticleReader';
import {
  PUSH_LONG_PRESS_DELAY_MS,
  PUSH_LONG_PRESS_GHOST_CLICK_MS,
} from './usePushRowLongPress';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function createTouchEvent(type: string, x: number, y: number): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true });
  const touchList = [{ clientX: x, clientY: y }];
  Object.defineProperty(evt, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : touchList });
  Object.defineProperty(evt, 'changedTouches', { value: touchList });
  return evt;
}

function makePush(floor: number, overrides?: Partial<PushItem>): PushItem {
  const content = overrides?.content ?? `推文內容 ${floor}`;
  return {
    floor,
    tag: '推',
    userId: `user${floor}`,
    content,
    segments: overrides?.segments ?? [{ type: 'text', text: content }],
    ipDatetime: '12/28 08:00',
    isOp: false,
    media: [],
    ...overrides,
  };
}

function makeArticle(pushes: PushItem[], overrides?: Partial<ArticleDetail>): ArticleDetail {
  return {
    id: 'M.1798372886.A.E01',
    aid: '#1eEnhTest',
    board: 'Gossiping',
    title: '[討論] 閱讀器增強測試',
    cleanTitle: '閱讀器增強測試',
    category: '討論',
    author: 'opAuthor (原PO)',
    authorId: 'opAuthor',
    date: 'Mon Dec 28 08:00:00 2026',
    url: 'https://www.ptt.cc/bbs/Gossiping/M.1798372886.A.E01.html',
    hasAnsiArt: false,
    lines: [
      { segments: [{ type: 'text', text: '內文第一段' }] },
      { segments: [{ type: 'text', text: '※ 引述原文' }], isQuote: true },
    ],
    pushes,
    stats: {
      total: pushes.length,
      push: pushes.filter((p) => p.tag === '推').length,
      boo: pushes.filter((p) => p.tag === '噓').length,
      arrow: pushes.filter((p) => p.tag === '→').length,
      score: pushes.filter((p) => p.tag === '推').length - pushes.filter((p) => p.tag === '噓').length,
    },
    media: [],
    ...overrides,
  };
}

function findButtonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes(text),
  );
}

const mountedViews: Array<{ unmount: () => void }> = [];

function renderReader(props: Partial<React.ComponentProps<typeof ArticleReader>> & { article: ArticleDetail | null }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const buildEl = (p: React.ComponentProps<typeof ArticleReader>) => (
    <AppStoreProvider>
      <ArticleReader {...p} />
    </AppStoreProvider>
  );
  const baseProps: React.ComponentProps<typeof ArticleReader> = {
    loading: false,
    error: null,
    onRefresh: () => {},
    onSearchInBoard: () => {},
    onOpenLogin: () => {},
    ...props,
  };
  act(() => {
    root.render(buildEl(baseProps));
  });
  let unmounted = false;
  const view = {
    container,
    rerender(next: Partial<React.ComponentProps<typeof ArticleReader>>) {
      Object.assign(baseProps, next);
      act(() => {
        root.render(buildEl(baseProps));
      });
    },
    unmount() {
      if (unmounted) return;
      unmounted = true;
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
  mountedViews.push(view);
  return view;
}

let writeTextMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  clearAllBackHandlers();
  mocks.demoMode = false;
  mocks.pushColorStyle = 'modern';
  mocks.openExternalUrl.mockReset();
  Object.defineProperty(window, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
  });
  writeTextMock = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: writeTextMock },
    configurable: true,
  });
  // Ensure scrollIntoView exists on HTMLElement in happy-dom
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  }
});

afterEach(() => {
  while (mountedViews.length > 0) {
    mountedViews.pop()!.unmount();
  }
  clearAllBackHandlers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Issue #46: Highlight ID pushes (preserve context) & navigation', () => {
  it('highlights all matching pushes in place, anchors to tapped floor, wraps around prev/next, and supports back button', () => {
    const article = makeArticle([
      makePush(1, { userId: 'alice', tag: '推', content: '頭香' }),
      makePush(2, { userId: 'bob', tag: '推', content: '路過' }),
      makePush(3, { userId: 'alice', tag: '噓', content: '第二則' }),
      makePush(4, { userId: 'carol', tag: '→', content: '補充' }),
      makePush(5, { userId: 'alice', tag: '推', content: '第三則' }),
    ]);
    const view = renderReader({ article });

    const scroll1 = vi.fn();
    const scroll3 = vi.fn();
    const scroll5 = vi.fn();
    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    const row2 = view.container.querySelector<HTMLElement>('#minptt-floor-2')!;
    const row3 = view.container.querySelector<HTMLElement>('#minptt-floor-3')!;
    const row4 = view.container.querySelector<HTMLElement>('#minptt-floor-4')!;
    const row5 = view.container.querySelector<HTMLElement>('#minptt-floor-5')!;
    row1.scrollIntoView = scroll1;
    row3.scrollIntoView = scroll3;
    row5.scrollIntoView = scroll5;

    // Click alice on floor 3 (her 2nd of 3 pushes)
    act(() => {
      findButtonByText(row3, 'alice')!.click();
    });
    const dialog = view.container.querySelector('[role="dialog"][aria-label="alice 操作選單"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('3F');
    expect(dialog.textContent).toContain('凸顯此 ID 推文（保留上下文）');
    expect(dialog.textContent).toContain('只看此 ID 在本篇的所有推文');
    expect(dialog.textContent).toContain('複製這則推文');
    expect(dialog.textContent).toContain('引用 >>3 回覆');

    act(() => {
      findButtonByText(dialog, '凸顯此 ID 推文（保留上下文）')!.click();
    });

    // Sheet closed, ALL 5 pushes remain visible in order
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.querySelectorAll('[data-floor]').length).toBe(5);

    // Highlight bar shows 2 / 3 anchored on floor 3
    const bar = view.container.querySelector('[data-testid="push-highlight-bar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain('alice');
    expect(bar.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('2 / 3');

    // Highlight attributes & no rounded-r-md (#47)
    expect(row1.getAttribute('data-highlighted')).toBe('true');
    expect(row1.getAttribute('data-highlight-active')).toBeNull();
    expect(row1.className).toContain('border-l-2');
    expect(row1.className).toContain('border-l-[var(--accent)]');
    expect(row1.className).toContain('pl-[0.625rem]');
    expect(row1.className).toContain('sm:pl-[0.75rem]');
    expect(row1.className).not.toContain('rounded-r-md');
    expect(row2.getAttribute('data-highlighted')).toBeNull();
    expect(row3.getAttribute('data-highlighted')).toBe('true');
    expect(row3.getAttribute('data-highlight-active')).toBe('true');
    expect(row3.className).toContain('ring-[var(--accent)]/45');
    expect(row4.getAttribute('data-highlighted')).toBeNull();
    expect(row5.getAttribute('data-highlighted')).toBe('true');

    const prevBtn = bar.querySelector<HTMLButtonElement>('[data-testid="push-highlight-prev"]')!;
    const nextBtn = bar.querySelector<HTMLButtonElement>('[data-testid="push-highlight-next"]')!;
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);

    // Next: 2/3 -> 3/3 (floor 5)
    act(() => nextBtn.click());
    expect(bar.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('3 / 3');
    expect(row5.getAttribute('data-highlight-active')).toBe('true');
    expect(scroll5).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

    // Next wrap: 3/3 -> 1/3 (floor 1)
    act(() => nextBtn.click());
    expect(bar.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('1 / 3');
    expect(row1.getAttribute('data-highlight-active')).toBe('true');
    expect(scroll1).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

    // Prev wrap: 1/3 -> 3/3 (floor 5)
    act(() => prevBtn.click());
    expect(bar.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('3 / 3');
    expect(scroll5).toHaveBeenCalledTimes(2);

    // Re-open sheet while highlighted: shows cancel label; Android Back closes sheet first, then highlight
    act(() => {
      findButtonByText(row1, 'alice')!.click();
    });
    const reopened = view.container.querySelector('[role="dialog"][aria-label="alice 操作選單"]')!;
    expect(reopened.textContent).toContain('取消凸顯此 ID 推文');

    act(() => {
      expect(dispatchBackButton()).toBe(true);
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).not.toBeNull();

    // Hidden reader does not swallow back press
    view.rerender({ isVisible: false });
    act(() => {
      expect(dispatchBackButton()).toBe(false);
    });
    view.rerender({ isVisible: true });

    // Second back press clears highlight
    act(() => {
      expect(dispatchBackButton()).toBe(true);
    });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).toBeNull();
    expect(row1.getAttribute('data-highlighted')).toBeNull();
  });

  it('expands visiblePushLimit and scrolls via requestAnimationFrame when jumping to a match past INITIAL_PUSH_BATCH', () => {
    const pushes = Array.from({ length: 210 }, (_, i) => {
      const floor = i + 1;
      return makePush(floor, {
        userId: floor === 2 || floor === 205 ? 'alice' : `other${floor}`,
      });
    });
    const view = renderReader({ article: makeArticle(pushes) });
    expect(view.container.querySelector('#minptt-floor-205')).toBeNull();

    const row2 = view.container.querySelector<HTMLElement>('#minptt-floor-2')!;
    act(() => {
      findButtonByText(row2, 'alice')!.click();
    });
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });

    expect(view.container.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('1 / 2');

    const protoScroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="push-highlight-next"]')!.click();
    });

    const row205 = view.container.querySelector<HTMLElement>('#minptt-floor-205');
    expect(row205).not.toBeNull();
    expect(row205?.getAttribute('data-highlight-active')).toBe('true');

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(protoScroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  });

  it('handles single match / 0 matches, mutual exclusivity with filterUserId, OP inline reply matching, blocking, and article switching', () => {
    const articleA = makeArticle([
      makePush(1, { userId: 'solo', tag: '推', content: '只有一則推' }),
      makePush(2, {
        userId: 'bob',
        tag: '推',
        content: '發問',
        inlineReplies: [{ segments: [{ type: 'text', text: '原PO回覆你' }] }],
      }),
      makePush(3, { userId: 'opAuthor', isOp: true, tag: '→', content: '補充說明' }),
    ]);
    const view = renderReader({ article: articleA });

    // Single match disables prev/next
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-1')!, 'solo')!.click();
    });
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('1 / 1');
    expect(view.container.querySelector<HTMLButtonElement>('[data-testid="push-highlight-prev"]')!.disabled).toBe(true);
    expect(view.container.querySelector<HTMLButtonElement>('[data-testid="push-highlight-next"]')!.disabled).toBe(true);

    // Switch to 噓 tab -> 0 matches
    const booTab = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((t) =>
      t.textContent?.startsWith('噓'),
    )!;
    act(() => booTab.click());
    expect(view.container.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('0 則');

    // Back to 全部 tab, switch to 只看 via highlight bar -> clears highlight and sets filterUserId
    const allTab = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((t) =>
      t.textContent?.startsWith('全部'),
    )!;
    act(() => allTab.click());
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="push-highlight-only-btn"]')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).toBeNull();
    expect(view.container.querySelectorAll('[data-floor]').length).toBe(1);

    // Re-open solo sheet and toggle highlight -> clears filterUserId and restores all 3 pushes
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-1')!, 'solo')!.click();
    });
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });
    expect(view.container.querySelectorAll('[data-floor]').length).toBe(3);

    // Blocking highlighted user clears highlight
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-1')!, 'solo')!.click();
    });
    act(() => {
      findButtonByText(view.container, '封鎖 solo')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).toBeNull();

    // OP highlight matches both OP push (3F) and push with OP inline reply (2F)
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-3')!, 'opAuthor')!.click();
    });
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-count"]')?.textContent).toBe('2 / 2');
    expect(view.container.querySelector('#minptt-floor-2')?.getAttribute('data-highlighted')).toBe('true');
    expect(view.container.querySelector('#minptt-floor-3')?.getAttribute('data-highlight-active')).toBe('true');

    // Enabling 只看此 ID clears highlight
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-3')!, 'opAuthor')!.click();
    });
    act(() => {
      findButtonByText(view.container, '只看此 ID 在本篇的所有推文')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).toBeNull();

    // Switching article resets highlight
    act(() => {
      findButtonByText(view.container.querySelector('#minptt-floor-3')!, 'opAuthor')!.click();
    });
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).not.toBeNull();

    const articleB = makeArticle([makePush(1, { userId: 'dave' })], { id: 'M.1798372999.A.E02' });
    view.rerender({ article: articleB });
    expect(view.container.querySelector('[data-testid="push-highlight-bar"]')).toBeNull();
  });
});

describe('Issue #46: Long-press, desktop contextmenu, copy push & quote floor', () => {
  it('supports 450ms long-press, cancels on >10px move, skips button targets, suppresses ghost clicks, and preserves desktop selection on right-click', async () => {
    const onNotify = vi.fn();
    const article = makeArticle([
      makePush(1, {
        userId: 'alice',
        tag: '推',
        content: '看這裡 https://example.com',
        segments: [
          { type: 'text', text: '看這裡 ' },
          { type: 'link', url: 'https://example.com', label: 'https://example.com' },
        ],
      }),
      makePush(2, {
        userId: 'bob',
        tag: '→',
        content: '',
        isDeleted: true,
      }),
    ]);
    const view = renderReader({ article, onNotify });
    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    const link1 = row1.querySelector<HTMLAnchorElement>('a')!;

    expect(row1.className).toContain('no-touch-callout');
    expect(row1.className).toContain('pointer-fine:select-text!');

    // 1. Move > 10px cancels long-press
    act(() => {
      row1.dispatchEvent(createTouchEvent('touchstart', 50, 50));
      row1.dispatchEvent(createTouchEvent('touchmove', 50, 65));
      vi.advanceTimersByTime(PUSH_LONG_PRESS_DELAY_MS + 50);
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // 2. Starting touch on a nested button does not trigger long-press
    const floorBtn = row1.querySelector<HTMLButtonElement>('[data-testid="floor-badge-1"]')!;
    act(() => {
      floorBtn.dispatchEvent(createTouchEvent('touchstart', 50, 50));
      vi.advanceTimersByTime(PUSH_LONG_PRESS_DELAY_MS + 50);
      floorBtn.dispatchEvent(createTouchEvent('touchend', 50, 50));
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // 3. Holding still for 450ms opens sheet & swallows ghost click on link + backdrop
    act(() => {
      link1.dispatchEvent(createTouchEvent('touchstart', 80, 80));
      vi.advanceTimersByTime(PUSH_LONG_PRESS_DELAY_MS);
    });
    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"][aria-label="alice 操作選單"]')!;
    expect(dialog).not.toBeNull();

    const endEvt = createTouchEvent('touchend', 80, 80);
    act(() => {
      link1.dispatchEvent(endEvt);
    });
    expect(endEvt.defaultPrevented).toBe(true);

    // Ghost click on newly mounted backdrop must NOT dismiss sheet, and ghost click on link must NOT open URL
    act(() => {
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      link1.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(mocks.openExternalUrl).not.toHaveBeenCalled();

    // Deliberate tap on backdrop closes sheet
    act(() => {
      dialog.dispatchEvent(createTouchEvent('touchstart', 10, 10));
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // Advance past post-long-press ghost-click guard before desktop right-click checks
    act(() => {
      vi.advanceTimersByTime(PUSH_LONG_PRESS_GHOST_CLICK_MS + 50);
    });

    // 4. Desktop right-click with active text selection lets native menu open
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => '選取文字',
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
    const nativeCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      row1.dispatchEvent(nativeCtx);
    });
    expect(nativeCtx.defaultPrevented).toBe(false);
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // 5. Desktop right-click with empty selection opens sheet & prevents native menu
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => '   ',
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
    const openCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      row1.dispatchEvent(openCtx);
    });
    expect(openCtx.defaultPrevented).toBe(true);
    const ctxDialog = view.container.querySelector('[role="dialog"][aria-label="alice 操作選單"]')!;
    expect(ctxDialog).not.toBeNull();

    // 6. Copy push copies formatted string and notifies
    await act(async () => {
      findButtonByText(ctxDialog, '複製這則推文')!.click();
    });
    expect(writeTextMock).toHaveBeenCalledWith('推 alice: 看這裡 https://example.com');
    expect(onNotify).toHaveBeenCalledWith('ok', '已複製推文');
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // 7. Quote floor prefills ">>1 " into QuickPushBar input
    act(() => {
      row1.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    act(() => {
      findButtonByText(view.container, '引用 >>1 回覆')!.click();
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    const input = view.container.querySelector<HTMLTextAreaElement>('[data-testid="quick-push-input"]')!;
    expect(input.value).toBe('>>1 ');

    // 8. Deleted tombstone omits copy action
    const row2 = view.container.querySelector<HTMLElement>('#minptt-floor-2')!;
    act(() => {
      row2.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const tombDialog = view.container.querySelector('[role="dialog"][aria-label="bob 操作選單"]')!;
    expect(tombDialog.textContent).not.toContain('複製這則推文');
  });
});

describe('Issue #40: Classic PTT push colors', () => {
  const pushes = [
    makePush(1, {
      userId: 'alice',
      tag: '推',
      content: '好文 https://example.com',
      segments: [
        { type: 'text', text: '好文 ' },
        { type: 'link', url: 'https://example.com', label: 'https://example.com' },
      ],
    }),
    makePush(2, { userId: 'bob', tag: '噓', content: '反對' }),
    makePush(3, { userId: 'carol', tag: '→', content: '路過' }),
  ];

  it('keeps modern push colors unchanged by default', () => {
    mocks.pushColorStyle = 'modern';
    const view = renderReader({ article: makeArticle(pushes) });

    expect(view.container.querySelector('[data-testid="push-tag-1"]')?.className).toContain('text-emerald-400');
    expect(view.container.querySelector('[data-testid="push-tag-2"]')?.className).toContain('text-rose-400');
    expect(view.container.querySelector('[data-testid="push-tag-3"]')?.className).toContain('text-[var(--text-secondary)]');
    expect(findButtonByText(view.container.querySelector('#minptt-floor-1')!, 'alice')?.className).toContain(
      'text-[var(--text-primary)]',
    );
    const selector = view.container.querySelector('[data-testid="legacy-push-type-selector"]')!;
    expect(findButtonByText(selector, '推')?.className).toContain('bg-emerald-500');
  });

  it('applies classic ANSI variables in PushRow and QuickPushBar while keeping links accented', () => {
    mocks.pushColorStyle = 'classic';
    const view = renderReader({ article: makeArticle(pushes) });

    expect(view.container.querySelector('[data-testid="push-tag-1"]')?.className).toContain('text-[var(--ansi-hl)]');
    expect(view.container.querySelector('[data-testid="push-tag-2"]')?.className).toContain('text-[var(--ansi-f1-hl)]');
    expect(view.container.querySelector('[data-testid="push-tag-3"]')?.className).toContain('text-[var(--ansi-f1-hl)]');

    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    expect(findButtonByText(row1, 'alice')?.className).toContain('text-[var(--ansi-f3-hl)]');

    const contentDiv = row1.querySelector<HTMLElement>('.text-\\[var\\(--ansi-f3\\)\\]');
    expect(contentDiv).not.toBeNull();
    expect(contentDiv?.textContent).toContain('好文');
    const link = contentDiv?.querySelector('a');
    expect(link?.className).toContain('text-sky-400');
    expect(link?.className).toContain('underline');

    const selector = view.container.querySelector('[data-testid="legacy-push-type-selector"]')!;
    const pushBtn = findButtonByText(selector, '推')!;
    const booBtn = findButtonByText(selector, '噓')!;
    const arrowBtn = findButtonByText(selector, '→')!;
    expect(pushBtn.className).toContain('text-[var(--ansi-hl)]');
    expect(pushBtn.className).toContain('bg-[var(--bg-segment-active)]');
    expect(booBtn.className).toContain('text-[var(--ansi-f1-hl)]');
    expect(arrowBtn.className).toContain('text-[var(--ansi-f1-hl)]');

    act(() => booBtn.click());
    expect(booBtn.className).toContain('bg-[var(--bg-segment-active)]');
    expect(pushBtn.className).not.toContain('bg-[var(--bg-segment-active)]');
  });
});

describe('Issue #42: Continuous font scale in Reader', () => {
  it('uses Tailwind v4 length:calc(--article-font-scale) anchored at md baseline without affecting boardMode or using px font sizes', () => {
    const article = makeArticle([
      makePush(1, {
        userId: 'alice',
        content: '推文文字',
        inlineReplies: [{ segments: [{ type: 'text', text: '原PO回覆文字' }] }],
      }),
    ]);
    const view = renderReader({ article });

    const body = view.container.querySelector<HTMLElement>('[data-testid="article-body"]')!;
    expect(body.className).toContain('text-[length:calc(0.96875rem*var(--article-font-scale,1))]');
    expect(body.className).toContain('leading-[1.72]');

    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    const scaledPushNodes = Array.from(row1.querySelectorAll<HTMLElement>('div')).filter((el) =>
      el.className.includes('text-[length:calc(0.875rem*var(--article-font-scale,1))]'),
    );
    // Push body + inlineReply body (siblings, not nested -> no double scaling)
    expect(scaledPushNodes.length).toBe(2);
    expect(scaledPushNodes[0].contains(scaledPushNodes[1])).toBe(false);
    expect(scaledPushNodes[1].contains(scaledPushNodes[0])).toBe(false);

    // Zero hardcoded text-[Npx] classes
    const allClassNames = Array.from(view.container.querySelectorAll('[class]'))
      .map((el) => el.getAttribute('class') ?? '')
      .join(' ');
    expect(allClassNames).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);

    // 80-col board mode keeps fixed ptt-board-mode rendering
    const ansiArticle = makeArticle([], { id: 'M.1798372999.A.ANSI', hasAnsiArt: true });
    view.rerender({ article: ansiArticle });
    expect(view.container.querySelector('.ptt-board-mode-content')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="article-body"]')).toBeNull();
  });
});

describe('Issue #47: Mobile full-bleed push list & inline push tag header', () => {
  it('renders full-bleed mobile push list, tablist, footer, and highlight bar while preserving sm+ card framing', () => {
    const article = makeArticle([
      makePush(1, { userId: 'alice', tag: '推', content: '第一則' }),
      makePush(2, { userId: 'alice', tag: '→', content: '同作者第二則' }),
      makePush(3, {
        userId: 'bob',
        tag: '噓',
        content: '帶原PO回覆',
        inlineReplies: [{ segments: [{ type: 'text', text: '回覆內容' }] }],
      }),
    ]);
    const view = renderReader({ article });

    const list = view.container.querySelector<HTMLElement>('[data-testid="push-list-container"]')!;
    const listTokens = list.className.split(/\s+/);
    expect(listTokens).toEqual(
      expect.arrayContaining([
        '-mx-4',
        'rounded-none',
        'border-x-0',
        'border-y',
        'sm:mx-0',
        'sm:rounded-2xl',
        'sm:border',
        'sm:overflow-hidden',
      ]),
    );
    expect(listTokens).not.toContain('overflow-hidden');

    const tablist = view.container.querySelector<HTMLElement>('[role="tablist"]')!;
    expect(tablist.className).toContain('-mx-4');
    expect(tablist.className).toContain('rounded-none');
    expect(tablist.className).toContain('border-x-0');
    expect(tablist.className).toContain('sm:mx-0');
    expect(tablist.className).toContain('sm:rounded-xl');

    const footer = view.container.querySelector<HTMLElement>('[data-testid="live-bottom-footer"]')!;
    expect(footer.className).toContain('-mx-4');
    expect(footer.className).toContain('rounded-none');
    expect(footer.className).toContain('border-x-0');
    expect(footer.className).toContain('px-3');
    expect(footer.className).toContain('sm:mx-0');
    expect(footer.className).toContain('sm:rounded-xl');
    expect(footer.className).toContain('sm:px-3.5');

    // PushRow uses px-3 sm:px-3.5 and places tag inline with userId (no dedicated outer tag column)
    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    expect(row1.className).toContain('px-3');
    expect(row1.className).toContain('sm:px-3.5');
    expect(row1.firstElementChild?.className).not.toContain('items-start');

    const tag1 = row1.querySelector<HTMLElement>('[data-testid="push-tag-1"]')!;
    const userBtn1 = findButtonByText(row1, 'alice')!;
    expect(tag1.parentElement).toBe(userBtn1.parentElement);

    // Consecutive sameAsPrev keeps border-t-0 and inner left connector
    const row2 = view.container.querySelector<HTMLElement>('#minptt-floor-2')!;
    expect(row2.className).toContain('border-t-0');
    expect(row2.firstElementChild?.className).toContain('border-l-2');
    expect(row2.firstElementChild?.className).toContain('border-l-[var(--border-strong)]');

    // inlineReplies is flush on mobile (no unprefixed ml-2) and indented on sm+
    const reply3 = view.container.querySelector<HTMLElement>('[data-testid="inline-reply-3"]')!;
    const replyTokens = reply3.className.split(/\s+/);
    expect(replyTokens).not.toContain('ml-2');
    expect(replyTokens).toContain('sm:ml-2');

    // Highlight bar aligns full-bleed on mobile; highlighted sameAsPrev switches connector to accent tint
    act(() => userBtn1.click());
    act(() => {
      findButtonByText(view.container, '凸顯此 ID 推文（保留上下文）')!.click();
    });
    const highlightBar = view.container.querySelector<HTMLElement>('[data-testid="push-highlight-bar"]')!;
    expect(highlightBar.className).toContain('-mx-4');
    expect(highlightBar.className).toContain('rounded-none');
    expect(highlightBar.className).toContain('border-x-0');
    expect(highlightBar.className).toContain('sm:mx-0');
    expect(highlightBar.className).toContain('sm:rounded-xl');
    expect(row2.firstElementChild?.className).toContain('border-l-[var(--accent)]/45');
  });

  it('keeps Nest mode MessageSquare tag inline inside the header row', () => {
    const article = makeArticle(
      [makePush(1, { userId: 'nestUser', tag: '→', mode: 'nest', content: '巢狀留言' })],
      { commentMode: 'nest' },
    );
    const view = renderReader({ article });
    const row1 = view.container.querySelector<HTMLElement>('#minptt-floor-1')!;
    const tag1 = row1.querySelector<HTMLElement>('[data-testid="push-tag-1"]')!;
    const userBtn1 = findButtonByText(row1, 'nestUser')!;
    expect(tag1.querySelector('svg')).not.toBeNull();
    expect(tag1.parentElement).toBe(userBtn1.parentElement);
  });

  it('applies px-3 sm:px-3.5 on #minptt-new-pushes-divider', () => {
    window.localStorage.setItem(
      'minptt_state_v1',
      JSON.stringify({ lastReadFloors: { 'gossiping:m.1798372886.a.div': 1 } }),
    );
    const article = makeArticle(
      [makePush(1, { userId: 'alice' }), makePush(2, { userId: 'bob' })],
      { id: 'm.1798372886.a.div' },
    );
    const view = renderReader({ article });
    const divider = view.container.querySelector<HTMLElement>('#minptt-new-pushes-divider');
    expect(divider).not.toBeNull();
    expect(divider?.className).toContain('px-3');
    expect(divider?.className).toContain('sm:px-3.5');
  });
});
