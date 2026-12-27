// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDetail, ArticleLine } from '../../../shared/types';
import type { LinkPreviewData } from '../../../shared/linkPreview';

const mocks = vi.hoisted(() => ({
  getCachedLinkPreview: vi.fn<(url: string) => LinkPreviewData | null | undefined>(() => undefined),
  fetchLinkPreview: vi.fn<
    (url: string, signal?: AbortSignal) => Promise<LinkPreviewData | null>
  >(async () => null),
  openExternalUrl: vi.fn<(url: string) => Promise<void>>(async () => {}),
  bbsSnapshot: {
    status: 'disconnected' as const,
    statusText: '未登入',
    username: null as string | null,
    isAuthenticated: false,
    hasSavedCredentials: false,
    lastError: null as string | null,
  },
}));

vi.mock('../../api/linkPreview', () => ({
  getCachedLinkPreview: mocks.getCachedLinkPreview,
  fetchLinkPreview: mocks.fetchLinkPreview,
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
  isDemoMode: () => false,
  DEMO_APP_DOWNLOAD_URL: 'https://github.com/example/minptt/releases',
}));

vi.mock('../../native/pttNative', async () => {
  const actual = await vi.importActual<typeof import('../../native/pttNative')>(
    '../../native/pttNative',
  );
  return {
    ...actual,
    isNativeApp: () => false,
    openExternalUrl: mocks.openExternalUrl,
    shareArticleNative: vi.fn(async () => 'copied' as const),
  };
});

import { AppStoreProvider } from '../../store/useAppStore';
import { LinkPreviewCard } from './MediaWidgets';
import { ArticleReader, collectArticleLinkPreviews } from './ArticleReader';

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

function renderNode(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(nextUi: React.ReactElement) {
      act(() => {
        root.render(nextUi);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('LinkPreviewCard', () => {
  const originalIntersectionObserver = globalThis.IntersectionObserver;

  beforeEach(() => {
    mocks.getCachedLinkPreview.mockReset();
    mocks.getCachedLinkPreview.mockReturnValue(undefined);
    mocks.fetchLinkPreview.mockReset();
    mocks.fetchLinkPreview.mockResolvedValue(null);
    mocks.openExternalUrl.mockReset();
    mocks.openExternalUrl.mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
    // Default to no IntersectionObserver so tests exercise immediate fetch unless testing IO explicitly
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: originalIntersectionObserver,
      configurable: true,
      writable: true,
    });
    document.body.innerHTML = '';
  });

  it('renders OG image, title, description, and URL when preview resolves and opens external URL on click', async () => {
    const targetUrl = 'https://news.example.com/articles/42';
    mocks.fetchLinkPreview.mockResolvedValueOnce({
      url: targetUrl,
      title: 'Example Breaking Headline',
      description: 'Concise Open Graph summary for the linked story.',
      image: 'https://cdn.example.com/og-cover.jpg',
      siteName: 'Example News',
      domain: 'news.example.com',
    });

    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={true} />);
    await flushMicrotasks();

    const card = view.container.querySelector<HTMLAnchorElement>('[data-testid="link-preview-card"]');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('href')).toBe(targetUrl);
    expect(card?.textContent).toContain('Example Breaking Headline');
    expect(card?.textContent).toContain('Concise Open Graph summary for the linked story.');
    expect(card?.textContent).toContain(targetUrl);

    const img = card?.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/og-cover.jpg');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');

    act(() => {
      card?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(mocks.openExternalUrl).toHaveBeenCalledTimes(1);
    expect(mocks.openExternalUrl).toHaveBeenCalledWith(targetUrl);

    view.unmount();
  });

  it('renders synchronously from cache without triggering fetchLinkPreview', () => {
    const targetUrl = 'https://cached.example.com/post';
    mocks.getCachedLinkPreview.mockReturnValue({
      url: targetUrl,
      title: 'Cached Title',
      description: 'Rendered immediately with zero flicker.',
      domain: 'cached.example.com',
    });

    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={true} />);
    const card = view.container.querySelector('[data-testid="link-preview-card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Cached Title');
    expect(mocks.fetchLinkPreview).not.toHaveBeenCalled();

    view.unmount();
  });

  it('returns empty and never fetches when autoLoad is false', async () => {
    const targetUrl = 'https://news.example.com/disabled';
    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={false} />);
    await flushMicrotasks();

    expect(view.container.innerHTML).toBe('');
    expect(mocks.fetchLinkPreview).not.toHaveBeenCalled();

    view.unmount();
  });

  it('silently falls back (renders nothing) when fetchLinkPreview returns null', async () => {
    const targetUrl = 'https://news.example.com/no-og';
    mocks.fetchLinkPreview.mockResolvedValueOnce(null);

    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={true} />);
    await flushMicrotasks();

    expect(view.container.querySelector('[data-testid="link-preview-card"]')).toBeNull();
    expect(view.container.innerHTML).toBe('');

    view.unmount();
  });

  it('hides broken OG image gracefully on img error while preserving title and description', async () => {
    const targetUrl = 'https://news.example.com/broken-img';
    mocks.fetchLinkPreview.mockResolvedValueOnce({
      url: targetUrl,
      title: 'Title Survives Broken Image',
      description: 'Description stays readable even when image fails.',
      image: 'https://cdn.example.com/missing.jpg',
      domain: 'news.example.com',
    });

    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={true} />);
    await flushMicrotasks();

    const img = view.container.querySelector('img');
    expect(img).not.toBeNull();

    act(() => {
      img?.dispatchEvent(new Event('error'));
    });

    expect(view.container.querySelector('img')).toBeNull();
    const card = view.container.querySelector('[data-testid="link-preview-card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Title Survives Broken Image');
    expect(card?.textContent).toContain('Description stays readable even when image fails.');
    expect(card?.textContent).toContain(targetUrl);

    view.unmount();
  });

  it('rejects non-HTTP(S) URLs safely', async () => {
    const view = renderNode(<LinkPreviewCard url="javascript:alert(1)" autoLoad={true} />);
    await flushMicrotasks();

    expect(view.container.innerHTML).toBe('');
    expect(mocks.fetchLinkPreview).not.toHaveBeenCalled();

    view.unmount();
  });

  it('waits for IntersectionObserver before fetching and aborts on unmount', async () => {
    const targetUrl = 'https://news.example.com/lazy-io';
    let observerCallback: IntersectionObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = '240px';
      readonly thresholds = [0];
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
      takeRecords = () => [];
    }

    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: MockIntersectionObserver,
      configurable: true,
      writable: true,
    });

    let capturedSignal: AbortSignal | undefined;
    mocks.fetchLinkPreview.mockImplementationOnce(async (_url, signal) => {
      capturedSignal = signal;
      return new Promise<LinkPreviewData | null>(() => {
        // stays pending until unmount
      });
    });

    const view = renderNode(<LinkPreviewCard url={targetUrl} autoLoad={true} />);
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(mocks.fetchLinkPreview).not.toHaveBeenCalled();

    act(() => {
      observerCallback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    expect(mocks.fetchLinkPreview).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);

    view.unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe('ArticleReader link preview integration', () => {
  const originalIntersectionObserver = globalThis.IntersectionObserver;

  beforeEach(() => {
    mocks.getCachedLinkPreview.mockReset();
    mocks.getCachedLinkPreview.mockReturnValue(undefined);
    mocks.fetchLinkPreview.mockReset();
    mocks.fetchLinkPreview.mockResolvedValue(null);
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: originalIntersectionObserver,
      configurable: true,
      writable: true,
    });
    document.body.innerHTML = '';
  });

  it('collectArticleLinkPreviews skips meta/signature/quote/article.url, deduplicates, and caps at 10', () => {
    const articleUrl = 'https://www.ptt.cc/bbs/Gossiping/M.1700000000.A.001.html';
    const lines: ArticleLine[] = [
      {
        isMeta: true,
        segments: [{ type: 'link', url: 'https://news.example.com/meta', label: 'meta' }],
      },
      {
        isSignature: true,
        segments: [{ type: 'link', url: 'https://news.example.com/sig', label: 'sig' }],
      },
      {
        isQuote: true,
        segments: [{ type: 'link', url: 'https://news.example.com/quote', label: 'quote' }],
      },
      {
        segments: [{ type: 'link', url: articleUrl, label: articleUrl }],
      },
      {
        segments: [
          { type: 'link', url: 'https://news.example.com/1', label: '1' },
          { type: 'link', url: 'https://news.example.com/1', label: '1-dup' },
        ],
      },
      ...Array.from({ length: 12 }, (_, idx): ArticleLine => ({
        segments: [
          {
            type: 'link',
            url: `https://news.example.com/${idx + 2}`,
            label: `${idx + 2}`,
          },
        ],
      })),
    ];

    const collected = collectArticleLinkPreviews(lines, articleUrl, true);
    const allUrls = Array.from(collected.values()).flat();
    expect(allUrls).toHaveLength(10);
    expect(allUrls[0]).toBe('https://news.example.com/1');
    expect(allUrls[9]).toBe('https://news.example.com/10');
    expect(allUrls).not.toContain('https://news.example.com/meta');
    expect(allUrls).not.toContain('https://news.example.com/sig');
    expect(allUrls).not.toContain('https://news.example.com/quote');
    expect(allUrls).not.toContain(articleUrl);
  });

  it('renders LinkPreviewCard in normal reading mode but never in 80-col Board Mode', async () => {
    const previewUrl = 'https://news.example.com/reader-card';
    mocks.getCachedLinkPreview.mockImplementation((u) =>
      u === previewUrl
        ? {
            url: previewUrl,
            title: 'Reader Preview Card',
            description: 'Shown below body line in normal mode.',
            domain: 'news.example.com',
          }
        : undefined,
    );

    const baseArticle: ArticleDetail = {
      id: 'M.1700000001.A.123',
      aid: '#1bTest01',
      board: 'Tech_Job',
      title: '[情報] 測試連結預覽',
      cleanTitle: '測試連結預覽',
      category: '情報',
      author: 'tester (測試員)',
      authorId: 'tester',
      date: 'Sun Dec 27 13:00:00 2026',
      url: 'https://www.ptt.cc/bbs/Tech_Job/M.1700000001.A.123.html',
      hasAnsiArt: false,
      lines: [
        {
          segments: [
            { type: 'text', text: '新聞來源：' },
            { type: 'link', url: previewUrl, label: previewUrl },
          ],
        },
      ],
      pushes: [],
      stats: { total: 0, push: 0, boo: 0, arrow: 0, score: 0 },
      media: [],
    };

    const view = renderNode(
      <AppStoreProvider>
        <ArticleReader
          article={baseArticle}
          loading={false}
          error={null}
          onRefresh={() => {}}
          onSearchInBoard={() => {}}
          onOpenLogin={() => {}}
        />
      </AppStoreProvider>,
    );
    await flushMicrotasks();

    expect(view.container.querySelectorAll('[data-testid="link-preview-card"]')).toHaveLength(1);

    // Switch to an ANSI art article (opens directly in 80-col Board Mode)
    view.rerender(
      <AppStoreProvider>
        <ArticleReader
          article={{
            ...baseArticle,
            id: 'M.1700000002.A.456',
            hasAnsiArt: true,
          }}
          loading={false}
          error={null}
          onRefresh={() => {}}
          onSearchInBoard={() => {}}
          onOpenLogin={() => {}}
        />
      </AppStoreProvider>,
    );
    await flushMicrotasks();

    expect(view.container.querySelectorAll('[data-testid="link-preview-card"]')).toHaveLength(0);
    view.unmount();
  });
});
