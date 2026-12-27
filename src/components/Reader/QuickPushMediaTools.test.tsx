// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDetail } from '../../../shared/types';

const mocks = vi.hoisted(() => ({
  demoMode: false,
  uploadImageFile: vi.fn<(file: File) => Promise<{ url: string; provider: string }>>(
    async () => ({
      url: 'https://iili.io/abc1234.jpg',
      provider: 'freeimage',
    }),
  ),
  shortenUrlsInText: vi.fn<
    (
      text: string,
      minLength?: number,
    ) => Promise<{ text: string; shortenedCount: number; failedCount: number }>
  >(async (text) => ({
    text,
    shortenedCount: 0,
    failedCount: 0,
  })),
  bbsSnapshot: {
    status: 'logged_in' as const,
    statusText: '已登入',
    username: 'MyUser' as string | null,
    effectiveUsername: 'MyUser' as string | null,
    isAuthenticated: true,
    hasSavedCredentials: true,
    accountState: 'connected' as const,
    lastError: null as string | null,
  },
}));

vi.mock('../../api/mediaTools', () => ({
  uploadImageFile: mocks.uploadImageFile,
  shortenUrlsInText: mocks.shortenUrlsInText,
}));

vi.mock('../../api/linkPreview', () => ({
  getCachedLinkPreview: vi.fn(() => undefined),
  fetchLinkPreview: vi.fn(async () => null),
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
    rateArticle: vi.fn(async (_b: string, _a: string, vote: 1 | -1 | 0) => ({
      message: '',
      vote,
    })),
    fetchArticleRatingDetails: vi.fn(async () => ({ summary: null, items: [] })),
    editMyComment: vi.fn(async () => {}),
    deleteMyComment: vi.fn(async () => {}),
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
    openExternalUrl: vi.fn(async () => {}),
    shareArticleNative: vi.fn(async () => 'copied' as const),
  };
});

import { AppStoreProvider } from '../../store/useAppStore';
import { ArticleReader } from './ArticleReader';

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

function setNativeControlValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function dispatchFileSelection(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'files', {
    value: [file],
    configurable: true,
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function dispatchImagePaste(target: HTMLElement, file: File) {
  const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData?: {
      items: Array<{ kind: string; type: string; getAsFile: () => File | null }>;
      files: File[];
    };
  };
  Object.defineProperty(pasteEvent, 'clipboardData', {
    value: {
      items: [
        {
          kind: 'file',
          type: file.type,
          getAsFile: () => file,
        },
      ],
      files: [file],
    },
    configurable: true,
  });
  target.dispatchEvent(pasteEvent);
  return pasteEvent;
}

function renderArticle(article: ArticleDetail) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      <AppStoreProvider>
        <ArticleReader
          article={article}
          loading={false}
          error={null}
          onRefresh={() => {}}
          onSearchInBoard={() => {}}
          onOpenLogin={() => {}}
        />
      </AppStoreProvider>,
    );
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function createLegacyArticle(overrides?: Partial<ArticleDetail>): ArticleDetail {
  return {
    id: 'M.1798372886.A.AA1',
    aid: '#1eLegacy1',
    board: 'Gossiping',
    title: '[問卦] 推文圖床與縮網址測試',
    cleanTitle: '推文圖床與縮網址測試',
    category: '問卦',
    author: 'opAuthor (原PO)',
    authorId: 'opAuthor',
    date: 'Sun Dec 27 21:00:00 2026',
    url: 'https://www.ptt.cc/bbs/Gossiping/M.1798372886.A.AA1.html',
    hasAnsiArt: false,
    lines: [{ segments: [{ type: 'text', text: '傳統推文文章內文' }] }],
    pushes: [],
    stats: { total: 0, push: 0, boo: 0, arrow: 0, score: 0 },
    media: [],
    ...overrides,
  };
}

function createNestArticle(overrides?: Partial<ArticleDetail>): ArticleDetail {
  return {
    ...createLegacyArticle({
      id: 'M.1798372999.A.BB2',
      aid: '#1eNest001',
      board: 'TestNest',
      commentMode: 'nest',
      rating: {
        enabled: true,
        upvotes: 5,
        downvotes: 1,
        score: 4,
        myVote: 0,
        commentCount: 0,
      },
    }),
    ...overrides,
  };
}

function getLegacyPushInput(container: HTMLElement): HTMLInputElement {
  const el = container.querySelector<HTMLInputElement>('input[type="text"]');
  if (!el) throw new Error('Expected legacy push text input');
  return el;
}

describe('QuickPushBar Media Tools (Image Upload & Contextual URL Shortener)', () => {
  beforeEach(() => {
    mocks.demoMode = false;
    mocks.uploadImageFile.mockReset().mockResolvedValue({
      url: 'https://iili.io/abc1234.jpg',
      provider: 'freeimage',
    });
    mocks.shortenUrlsInText.mockReset().mockImplementation(async (text) => ({
      text,
      shortenedCount: 0,
      failedCount: 0,
    }));
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders NO quick-push-shorten-pill on normal push typing or short URLs', () => {
    const view = renderArticle(createLegacyArticle());
    try {
      const input = getLegacyPushInput(view.container);
      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).toBeNull();
      expect(view.container.querySelector('[data-testid="quick-push-upload-btn"]')).not.toBeNull();

      act(() => {
        setNativeControlValue(input, '這是一則普通推文 https://iili.io/abc1234.jpg');
      });

      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it('reveals quick-push-shorten-pill for a long URL, shortens inline on click, updates counter, and hides the pill', async () => {
    const longUrl = 'https://example.com/very/long/article/path?foo=bar12345';
    const shortUrl = 'https://is.gd/abc12';
    mocks.shortenUrlsInText.mockResolvedValue({
      text: `看這篇 ${shortUrl}`,
      shortenedCount: 1,
      failedCount: 0,
    });

    const view = renderArticle(createLegacyArticle());
    try {
      const input = getLegacyPushInput(view.container);

      act(() => {
        setNativeControlValue(input, `看這篇 ${longUrl}`);
      });

      const pill = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="quick-push-shorten-pill"]',
      );
      expect(pill).not.toBeNull();
      expect(pill?.textContent).toContain('偵測到長網址 · 一鍵縮短');

      await act(async () => {
        pill?.click();
      });

      expect(mocks.shortenUrlsInText).toHaveBeenCalledTimes(1);
      expect(mocks.shortenUrlsInText).toHaveBeenCalledWith(`看這篇 ${longUrl}`, 28);
      expect(input.value).toBe(`看這篇 ${shortUrl}`);
      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).toBeNull();
      expect(
        view.container.querySelector('[data-testid="quick-push-feedback"]')?.textContent,
      ).toContain('已縮短網址');
    } finally {
      view.unmount();
    }
  });

  it('shows count label when multiple long URLs are typed in Nest multiline mode and shortens them', async () => {
    const url1 = 'https://example.com/very/long/first/article?ref=12345';
    const url2 = 'https://example.org/another/very/long/second/path?x=98765';
    mocks.shortenUrlsInText.mockResolvedValue({
      text: 'https://is.gd/one1\nhttps://is.gd/two2',
      shortenedCount: 2,
      failedCount: 0,
    });

    const view = renderArticle(createNestArticle());
    try {
      const textarea = view.container.querySelector<HTMLTextAreaElement>(
        '[data-testid="nest-comment-input"]',
      );
      expect(textarea).not.toBeNull();

      act(() => {
        setNativeControlValue(textarea!, `${url1}\n${url2}`);
      });

      const pill = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="quick-push-shorten-pill"]',
      );
      expect(pill).not.toBeNull();
      expect(pill?.textContent).toContain('縮短 2 個長網址');

      await act(async () => {
        pill?.click();
      });

      expect(mocks.shortenUrlsInText).toHaveBeenCalledWith(`${url1}\n${url2}`, 28);
      expect(textarea?.value).toBe('https://is.gd/one1\nhttps://is.gd/two2');
      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it('uploads selected image via quick-push-image-input, inserts 28-char URL cleanly, refocuses input, and shows feedback', async () => {
    const view = renderArticle(createLegacyArticle());
    try {
      const input = getLegacyPushInput(view.container);
      const fileInput = view.container.querySelector<HTMLInputElement>(
        '[data-testid="quick-push-image-input"]',
      );
      const uploadBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="quick-push-upload-btn"]',
      );
      expect(fileInput).not.toBeNull();
      expect(uploadBtn).not.toBeNull();
      expect(uploadBtn?.getAttribute('aria-label')).toBe('上傳圖片');

      act(() => {
        setNativeControlValue(input, '附圖支援');
      });

      const file = new File(['fake-jpeg'], 'photo.jpg', { type: 'image/jpeg' });
      await act(async () => {
        dispatchFileSelection(fileInput!, file);
      });

      expect(mocks.uploadImageFile).toHaveBeenCalledTimes(1);
      expect(mocks.uploadImageFile).toHaveBeenCalledWith(file);
      expect(input.value).toBe('附圖支援 https://iili.io/abc1234.jpg');
      expect(document.activeElement).toBe(input);
      expect(
        view.container.querySelector('[data-testid="quick-push-feedback"]')?.textContent,
      ).toContain('已上傳圖片');
    } finally {
      view.unmount();
    }
  });

  it('uploads and inserts URL when pasting an image into legacy push input and Nest textarea', async () => {
    const legacyView = renderArticle(createLegacyArticle());
    try {
      const input = getLegacyPushInput(legacyView.container);
      const file = new File(['fake-png'], 'clip.png', { type: 'image/png' });

      await act(async () => {
        const evt = dispatchImagePaste(input, file);
        expect(evt.defaultPrevented).toBe(true);
      });

      expect(mocks.uploadImageFile).toHaveBeenCalledTimes(1);
      expect(mocks.uploadImageFile).toHaveBeenCalledWith(file);
      expect(input.value).toBe('https://iili.io/abc1234.jpg');
      expect(
        legacyView.container.querySelector('[data-testid="quick-push-feedback"]')?.textContent,
      ).toContain('已上傳圖片');
    } finally {
      legacyView.unmount();
    }

    mocks.uploadImageFile.mockClear();
    const nestView = renderArticle(createNestArticle());
    try {
      const textarea = nestView.container.querySelector<HTMLTextAreaElement>(
        '[data-testid="nest-comment-input"]',
      )!;
      act(() => {
        setNativeControlValue(textarea, '第一行');
      });
      const file = new File(['fake-webp'], 'nest.webp', { type: 'image/webp' });

      await act(async () => {
        dispatchImagePaste(textarea, file);
      });

      expect(mocks.uploadImageFile).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe('第一行 https://iili.io/abc1234.jpg');
    } finally {
      nestView.unmount();
    }
  });

  it('surfaces inline error feedback on upload and shorten failures without losing typed push text', async () => {
    mocks.uploadImageFile.mockRejectedValueOnce(new Error('圖床服務暫時無法連線'));
    const longUrl = 'https://example.com/very/long/article/path?foo=bar12345';
    mocks.shortenUrlsInText.mockRejectedValueOnce(new Error('縮網址服務暫時忙碌'));

    const view = renderArticle(createLegacyArticle());
    try {
      const input = getLegacyPushInput(view.container);
      const fileInput = view.container.querySelector<HTMLInputElement>(
        '[data-testid="quick-push-image-input"]',
      )!;

      act(() => {
        setNativeControlValue(input, `保留這段文字 ${longUrl}`);
      });

      // 1) Upload failure preserves typed text
      const file = new File(['bad'], 'broken.png', { type: 'image/png' });
      await act(async () => {
        dispatchFileSelection(fileInput, file);
      });

      expect(input.value).toBe(`保留這段文字 ${longUrl}`);
      expect(
        view.container.querySelector('[data-testid="quick-push-feedback"]')?.textContent,
      ).toContain('圖床服務暫時無法連線');

      // 2) Shorten failure preserves typed text and keeps pill available to retry
      const pill = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="quick-push-shorten-pill"]',
      );
      expect(pill).not.toBeNull();

      await act(async () => {
        pill?.click();
      });

      expect(input.value).toBe(`保留這段文字 ${longUrl}`);
      expect(
        view.container.querySelector('[data-testid="quick-push-feedback"]')?.textContent,
      ).toContain('縮網址服務暫時忙碌');
      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).not.toBeNull();
    } finally {
      view.unmount();
    }
  });

  it('disables image input and hides push media tools in Demo mode', () => {
    mocks.demoMode = true;
    const view = renderArticle(createLegacyArticle());
    try {
      const fileInput = view.container.querySelector<HTMLInputElement>(
        '[data-testid="quick-push-image-input"]',
      );
      expect(fileInput?.disabled).toBe(true);
      expect(view.container.querySelector('[data-testid="quick-push-upload-btn"]')).toBeNull();
      expect(view.container.querySelector('[data-testid="quick-push-shorten-pill"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });
});
