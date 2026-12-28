// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDemoModeOverrideForTests } from '../../lib/demoMode';

const mocks = vi.hoisted(() => ({
  bbsSnapshot: {
    status: 'logged_in' as const,
    statusMessage: '已登入',
    username: 'myuser' as string | null,
    savedUsername: 'myuser' as string | null,
    effectiveUsername: 'myuser' as string | null,
    isAuthenticated: true,
    isReconnecting: false,
    accountState: 'connected' as const,
    hasSavedCredentials: true,
    savedAccounts: [] as string[],
    isBusy: false,
    lastError: null as string | null,
  },
  uploadImageFile: vi.fn<(file: File) => Promise<{ url: string; provider: string }>>(),
  shortenUrlsInText: vi.fn<
    (
      text: string,
      minLength?: number,
    ) => Promise<{ text: string; shortenedCount: number; failedCount: number }>
  >(),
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
  isEditPartialError: () => false,
  pttBbsSession: {
    getSnapshot: () => mocks.bbsSnapshot,
    postArticle: vi.fn(async () => ({ aid: '#1Kcjcttm', articleId: 'M.1419434423.A.DF0' })),
    replyArticle: vi.fn(async () => ({ aid: '#1Kcjcttm', articleId: 'M.1419434423.A.DF0' })),
    editArticle: vi.fn(async () => {}),
  },
}));

vi.mock('../../api/mediaTools', () => ({
  uploadImageFile: (file: File) => mocks.uploadImageFile(file),
  shortenUrlsInText: (text: string, minLength?: number) =>
    mocks.shortenUrlsInText(text, minLength),
}));

import { AppStoreProvider } from '../../store/useAppStore';
import { PostComposerModal } from './PostComposerModal';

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

function setNativeTextareaValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function renderComposer() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <AppStoreProvider>
        <PostComposerModal
          target={{ kind: 'post', board: 'Gossiping' }}
          onClose={vi.fn()}
          onOpenLogin={vi.fn()}
          onPublished={vi.fn()}
        />
      </AppStoreProvider>,
    );
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('PostComposerModal media tools (Image Upload & URL Shortener)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    setDemoModeOverrideForTests(null);
    Object.defineProperty(window, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    setDemoModeOverrideForTests(null);
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('uploads selected image via file input, inserts URL at cursor with smart spacing, and auto-clears feedback', async () => {
    mocks.uploadImageFile.mockResolvedValue({
      url: 'https://iili.io/HbSRqSD1.jpg',
      provider: 'freeimage.host',
    });

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const fileInput = container.querySelector(
      '[data-testid="composer-image-input"]',
    ) as HTMLInputElement;

    act(() => {
      setNativeTextareaValue(textarea, 'hello world');
      textarea.setSelectionRange(5, 5);
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', {
      value: [file],
      configurable: true,
    });

    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(mocks.uploadImageFile).toHaveBeenCalledTimes(1);
    expect(mocks.uploadImageFile).toHaveBeenCalledWith(file);
    expect(textarea.value).toBe('hello https://iili.io/HbSRqSD1.jpg world');

    const feedback = container.querySelector('[data-testid="composer-media-feedback"]');
    expect(feedback?.textContent).toContain('已上傳圖片並插入連結');

    act(() => {
      vi.advanceTimersByTime(3100);
    });
    expect(container.querySelector('[data-testid="composer-media-feedback"]')).toBeNull();

    unmount();
  });

  it('shortens long URLs inline with count badge and shows empty-state notice without network call when none exist', async () => {
    const longUrl = 'https://cmwang.dev/minptt/demo/?ref=long-test-query-string-12345';
    const shortUrl = 'https://is.gd/K9UlDI';
    mocks.shortenUrlsInText.mockResolvedValue({
      text: `參考連結 ${shortUrl}`,
      shortenedCount: 1,
      failedCount: 0,
    });

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    // Empty body -> clicking shorten shows empty-state feedback without calling network
    expect(container.querySelector('[data-testid="composer-shorten-count-badge"]')).toBeNull();
    await act(async () => {
      shortenBtn.click();
      await Promise.resolve();
    });
    expect(mocks.shortenUrlsInText).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('目前沒有需要縮短的長網址');

    // Type text with a long URL -> badge shows 1, clicking shortens inline
    act(() => {
      setNativeTextareaValue(textarea, `參考連結 ${longUrl}`);
    });
    expect(
      container.querySelector('[data-testid="composer-shorten-count-badge"]')?.textContent,
    ).toBe('1');

    await act(async () => {
      shortenBtn.click();
      await Promise.resolve();
    });

    expect(mocks.shortenUrlsInText).toHaveBeenCalledTimes(1);
    expect(mocks.shortenUrlsInText).toHaveBeenCalledWith(`參考連結 ${longUrl}`, undefined);
    expect(textarea.value).toBe(`參考連結 ${shortUrl}`);
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('已縮短 1 個網址');
    expect(container.querySelector('[data-testid="composer-shorten-count-badge"]')).toBeNull();

    unmount();
  });

  it('intercepts clipboard image paste in body textarea, uploads it, and inserts URL at cursor', async () => {
    mocks.uploadImageFile.mockResolvedValue({
      url: 'https://iili.io/49q6tu5c.png',
      provider: 'freeimage.host',
    });

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;

    act(() => {
      setNativeTextareaValue(textarea, '截圖如下\n');
      textarea.setSelectionRange(5, 5);
    });

    const pastedFile = new File([new Uint8Array([9, 8, 7])], 'clip.png', { type: 'image/png' });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => pastedFile,
          },
        ],
        files: [pastedFile],
      },
    });

    await act(async () => {
      textarea.dispatchEvent(pasteEvent);
      await Promise.resolve();
    });

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(mocks.uploadImageFile).toHaveBeenCalledTimes(1);
    expect(mocks.uploadImageFile).toHaveBeenCalledWith(pastedFile);
    expect(textarea.value).toBe('截圖如下\nhttps://iili.io/49q6tu5c.png');
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('已上傳圖片並插入連結');

    unmount();
  });

  it('displays inline error feedback on upload or shorten failure without losing draft text', async () => {
    mocks.uploadImageFile.mockRejectedValue(new Error('圖片太大，請小於 10 MB'));
    mocks.shortenUrlsInText.mockRejectedValue(new Error('縮網址服務暫時無法連線'));

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const fileInput = container.querySelector(
      '[data-testid="composer-image-input"]',
    ) as HTMLInputElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    const draftText = '重要草稿 https://example.com/very/long/article/path?foo=bar12345';
    act(() => {
      setNativeTextareaValue(textarea, draftText);
    });

    const file = new File([new Uint8Array([1])], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', {
      value: [file],
      configurable: true,
    });

    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(textarea.value).toBe(draftText);
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('圖片太大，請小於 10 MB');

    await act(async () => {
      shortenBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toBe(draftText);
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('縮網址服務暫時無法連線');

    unmount();
  });

  it('shows partial failure notice when some URLs fail to shorten', async () => {
    const urlA = 'https://example.com/very/long/first-article-path?a=123456';
    const urlB = 'https://example.com/very/long/second-article-path?b=123456';
    mocks.shortenUrlsInText.mockResolvedValue({
      text: `連結 https://is.gd/abc123 與 ${urlB}`,
      shortenedCount: 1,
      failedCount: 1,
    });

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    act(() => {
      setNativeTextareaValue(textarea, `連結 ${urlA} 與 ${urlB}`);
    });
    expect(
      container.querySelector('[data-testid="composer-shorten-count-badge"]')?.textContent,
    ).toBe('2');

    await act(async () => {
      shortenBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toBe(`連結 https://is.gd/abc123 與 ${urlB}`);
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('已縮短 1 個網址（1 個失敗）');

    unmount();
  });

  it('disables both media tool buttons in Demo mode', () => {
    setDemoModeOverrideForTests({ demoMode: true });

    const { container, unmount } = renderComposer();
    const uploadBtn = container.querySelector(
      '[data-testid="composer-upload-image-btn"]',
    ) as HTMLButtonElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    expect(uploadBtn.disabled).toBe(true);
    expect(shortenBtn.disabled).toBe(true);

    unmount();
  });

  it('preserves newly typed text when user keeps typing while URL shortening is in flight', async () => {
    const longUrl = 'https://example.com/very/long/article/path?ref=concurrent-edit-12345';
    const shortUrl = 'https://is.gd/live99';
    let resolveShorten!: (res: {
      text: string;
      shortenedCount: number;
      failedCount: number;
    }) => void;
    mocks.shortenUrlsInText.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveShorten = resolve;
        }),
    );

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    act(() => {
      setNativeTextareaValue(textarea, `原始草稿 ${longUrl}`);
    });

    // Start shortening while keeping textarea editable
    act(() => {
      shortenBtn.click();
    });
    expect(mocks.shortenUrlsInText).toHaveBeenCalledTimes(1);

    // User continues typing before shortening resolves
    act(() => {
      setNativeTextareaValue(textarea, `原始草稿 ${longUrl}\n這段是後來補打的重要內容`);
    });

    await act(async () => {
      resolveShorten({
        text: `原始草稿 ${shortUrl}`,
        shortenedCount: 1,
        failedCount: 0,
      });
      await Promise.resolve();
    });

    expect(textarea.value).toBe(`原始草稿 ${shortUrl}\n這段是後來補打的重要內容`);
    expect(
      container.querySelector('[data-testid="composer-media-feedback"]')?.textContent,
    ).toContain('已縮短 1 個網址');

    unmount();
  });

  it('skips overwriting and shows honest info notice if user edits away the URL while shortening is in flight', async () => {
    const longUrl = 'https://example.com/very/long/article/path?ref=removed-mid-flight-12345';
    const shortUrl = 'https://is.gd/gone99';
    let resolveShorten!: (res: {
      text: string;
      shortenedCount: number;
      failedCount: number;
    }) => void;
    mocks.shortenUrlsInText.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveShorten = resolve;
        }),
    );

    const { container, unmount } = renderComposer();
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const shortenBtn = container.querySelector(
      '[data-testid="composer-shorten-url-btn"]',
    ) as HTMLButtonElement;

    act(() => {
      setNativeTextareaValue(textarea, `先貼連結 ${longUrl}`);
    });

    act(() => {
      shortenBtn.click();
    });

    // User deletes the URL and writes brand new text before shortening resolves
    act(() => {
      setNativeTextareaValue(textarea, '改寫成完全不同的內容，不要被舊結果蓋掉');
    });

    await act(async () => {
      resolveShorten({
        text: `先貼連結 ${shortUrl}`,
        shortenedCount: 1,
        failedCount: 0,
      });
      await Promise.resolve();
    });

    expect(textarea.value).toBe('改寫成完全不同的內容，不要被舊結果蓋掉');
    const feedback = container.querySelector('[data-testid="composer-media-feedback"]');
    expect(feedback?.textContent).toContain('內文已變更，略過套用縮網址');
    expect(feedback?.textContent).not.toContain('已縮短');

    unmount();
  });
});
