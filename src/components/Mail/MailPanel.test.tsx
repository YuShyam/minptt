// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MailDetail, MailSummary } from '../../../shared/types';
import { clearAllBackHandlers } from '../../lib/backButton';

const mocks = vi.hoisted(() => ({
  bbsSnapshot: {
    status: 'logged_in' as
      | 'disconnected'
      | 'connecting'
      | 'logging_in'
      | 'logged_in'
      | 'busy'
      | 'error',
    statusMessage: '已登入',
    username: 'cmturtle' as string | null,
    savedUsername: 'cmturtle' as string | null,
    effectiveUsername: 'cmturtle' as string | null,
    isAuthenticated: true,
    isReconnecting: false,
    accountState: 'connected' as 'logged_out' | 'reconnecting' | 'offline_ready' | 'connected',
    hasSavedCredentials: true,
    savedAccounts: ['cmturtle'] as string[],
    isBusy: false,
    lastError: null as string | null,
  },
  cachedMails: [] as MailSummary[],
  cachedUpdatedAt: Date.now(),
  fetchMailList: vi.fn<() => Promise<MailSummary[]>>(async () => []),
  fetchOlderMails: vi.fn<(minIndex: number) => Promise<MailSummary[]>>(async () => []),
  fetchMailDetail: vi.fn<(index: number, fallback?: unknown) => Promise<MailDetail>>(
    async (index) => ({
      index,
      author: 'friend1',
      authorId: 'friend1',
      title: '測試信件',
      date: '12/27',
      lines: ['信件內文'],
    }),
  ),
  sendMail: vi.fn<(opts: unknown) => Promise<void>>(async () => {}),
  deleteMail: vi.fn<(index: number) => Promise<void>>(async () => {}),
  reconnectNow: vi.fn<() => Promise<boolean>>(async () => true),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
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
    getCachedMailList: () => ({ mails: mocks.cachedMails, updatedAt: mocks.cachedUpdatedAt }),
    getCachedMailDetail: () => null,
    fetchMailList: () => mocks.fetchMailList(),
    fetchOlderMails: (minIndex: number) => mocks.fetchOlderMails(minIndex),
    fetchMailDetail: (index: number, fallback?: unknown) => mocks.fetchMailDetail(index, fallback),
    sendMail: (opts: unknown) => mocks.sendMail(opts),
    deleteMail: (index: number) => mocks.deleteMail(index),
    reconnectNow: () => mocks.reconnectNow(),
    tryAutoLogin: vi.fn(async () => false),
    handleAppResume: vi.fn(async () => {}),
  },
}));

vi.mock('../../lib/demoMode', () => ({
  isDemoMode: () => false,
  DEMO_APP_DOWNLOAD_URL: 'https://github.com/chiehmin/minptt/releases/latest',
  DEMO_READONLY_NOTICE: '線上試用版僅供瀏覽',
}));

vi.mock('../../native/pttNative', async () => {
  const actual = await vi.importActual<typeof import('../../native/pttNative')>(
    '../../native/pttNative',
  );
  return {
    ...actual,
    isNativeApp: () => true,
    openExternalUrl: vi.fn(async () => {}),
  };
});

import { AppStoreProvider } from '../../store/useAppStore';
import { MailPanel } from './MailPanel';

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

function makeMail(index: number, title: string, isUnread = false): MailSummary {
  return {
    index,
    date: '12/27',
    author: 'friend1',
    title,
    isUnread,
    isReplied: false,
    isMarked: false,
    isReply: false,
  };
}

function renderMailPanel(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(<AppStoreProvider>{ui}</AppStoreProvider>);
  });
  return {
    container,
    rerender(nextUi: React.ReactElement) {
      act(() => {
        root.render(<AppStoreProvider>{nextUi}</AppStoreProvider>);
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

describe('MailPanel strict on-demand connection (no implicit background auto-reconnect)', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('localStorage', mem);
    Object.defineProperty(window, 'localStorage', { value: mem, configurable: true });
    clearAllBackHandlers();
    mocks.cachedMails = [];
    mocks.cachedUpdatedAt = Date.now();
    mocks.fetchMailList.mockReset();
    mocks.fetchMailList.mockResolvedValue([]);
    mocks.fetchOlderMails.mockReset();
    mocks.fetchOlderMails.mockResolvedValue([]);
    mocks.fetchMailDetail.mockReset();
    mocks.fetchMailDetail.mockImplementation(async (index) => ({
      index,
      author: 'friend1',
      authorId: 'friend1',
      title: `信件 #${index}`,
      date: '12/27',
      lines: ['測試內文'],
    }));
    mocks.sendMail.mockReset();
    mocks.sendMail.mockResolvedValue(undefined);
    mocks.deleteMail.mockReset();
    mocks.deleteMail.mockResolvedValue(undefined);
    mocks.reconnectNow.mockReset();
    mocks.reconnectNow.mockResolvedValue(true);
    mocks.bbsSnapshot = {
      status: 'logged_in',
      statusMessage: '已登入',
      username: 'cmturtle',
      savedUsername: 'cmturtle',
      effectiveUsername: 'cmturtle',
      isAuthenticated: true,
      isReconnecting: false,
      accountState: 'connected',
      hasSavedCredentials: true,
      savedAccounts: ['cmturtle'],
      isBusy: false,
      lastError: null,
    };
  });

  afterEach(() => {
    clearAllBackHandlers();
    vi.unstubAllGlobals();
  });

  it('calls reconnectNow() 0 times when connected -> offline_ready happens in background while parked on Mail tab, and keeps loaded mails visible', async () => {
    const loadedMails = [makeMail(10, '第一封站內信', true), makeMail(9, '第二封站內信', false)];
    mocks.fetchMailList.mockResolvedValueOnce(loadedMails);

    const view = renderMailPanel(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetchMailList).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain('第一封站內信');
    expect(view.container.textContent).toContain('第二封站內信');
    expect(mocks.reconnectNow).not.toHaveBeenCalled();

    // Simulate OS killing WebSocket in background: connected -> offline_ready (no error)
    mocks.bbsSnapshot = {
      ...mocks.bbsSnapshot,
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      isAuthenticated: false,
      isReconnecting: false,
      accountState: 'offline_ready',
      lastError: null,
    };
    view.rerender(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Must NOT implicitly reconnect on background disconnect!
    expect(mocks.reconnectNow).toHaveBeenCalledTimes(0);
    // Loaded mails remain cleanly visible along with the standby banner
    expect(view.container.textContent).toContain('第一封站內信');
    expect(view.container.textContent).toContain('第二封站內信');
    expect(view.container.querySelector('[data-testid="mail-offline-ready-banner"]')).not.toBeNull();

    view.unmount();
  });

  it('calls reconnectNow() 0 times on connected -> offline_ready even when inbox is empty', async () => {
    mocks.fetchMailList.mockResolvedValueOnce([]);

    const view = renderMailPanel(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.reconnectNow).toHaveBeenCalledTimes(0);

    mocks.bbsSnapshot = {
      ...mocks.bbsSnapshot,
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      isAuthenticated: false,
      isReconnecting: false,
      accountState: 'offline_ready',
      lastError: null,
    };
    view.rerender(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.reconnectNow).toHaveBeenCalledTimes(0);
    view.unmount();
  });

  it('mounting MailPanel in offline_ready WITH cached mails calls reconnectNow() 0 times and renders cached mails immediately', async () => {
    mocks.cachedMails = [makeMail(5, '快取裡的信件', true), makeMail(4, '更早的快取信件', false)];
    mocks.cachedUpdatedAt = Date.now() - 120_000;
    mocks.bbsSnapshot = {
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      savedUsername: 'cmturtle',
      effectiveUsername: 'cmturtle',
      isAuthenticated: false,
      isReconnecting: false,
      accountState: 'offline_ready',
      hasSavedCredentials: true,
      savedAccounts: ['cmturtle'],
      isBusy: false,
      lastError: null,
    };

    const view = renderMailPanel(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.reconnectNow).toHaveBeenCalledTimes(0);
    expect(view.container.textContent).toContain('快取裡的信件');
    expect(view.container.textContent).toContain('更早的快取信件');
    expect(view.container.querySelector('[data-testid="mail-offline-ready-banner"]')).not.toBeNull();

    view.unmount();
  });

  it('mounting MailPanel in offline_ready with an empty inbox triggers reconnectNow() once on demand, and never re-triggers after a later background drop', async () => {
    mocks.cachedMails = [];
    mocks.bbsSnapshot = {
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      savedUsername: 'cmturtle',
      effectiveUsername: 'cmturtle',
      isAuthenticated: false,
      isReconnecting: false,
      accountState: 'offline_ready',
      hasSavedCredentials: true,
      savedAccounts: ['cmturtle'],
      isBusy: false,
      lastError: null,
    };

    const view = renderMailPanel(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.reconnectNow).toHaveBeenCalledTimes(1);

    // Transition offline_ready -> connected -> offline_ready (OS background kill)
    mocks.fetchMailList.mockResolvedValueOnce([makeMail(20, '最新站內信', false)]);
    mocks.bbsSnapshot = {
      ...mocks.bbsSnapshot,
      status: 'logged_in',
      statusMessage: '已登入',
      username: 'cmturtle',
      isAuthenticated: true,
      accountState: 'connected',
    };
    view.rerender(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.container.textContent).toContain('最新站內信');

    mocks.bbsSnapshot = {
      ...mocks.bbsSnapshot,
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      isAuthenticated: false,
      accountState: 'offline_ready',
      lastError: null,
    };
    view.rerender(<MailPanel onOpenLogin={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Still only the initial mount-time on-demand connect; ZERO background reconnects!
    expect(mocks.reconnectNow).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain('最新站內信');

    view.unmount();
  });

  it('explicit user refresh, standby reconnect button, opening uncached mail, and loading older mails while offline_ready trigger on-demand operations', async () => {
    mocks.cachedMails = [makeMail(8, '快取信件 A', false), makeMail(7, '快取信件 B', false)];
    mocks.bbsSnapshot = {
      status: 'disconnected',
      statusMessage: '待命中 · 操作時自動連線',
      username: null,
      savedUsername: 'cmturtle',
      effectiveUsername: 'cmturtle',
      isAuthenticated: false,
      isReconnecting: false,
      accountState: 'offline_ready',
      hasSavedCredentials: true,
      savedAccounts: ['cmturtle'],
      isBusy: false,
      lastError: null,
    };
    mocks.fetchMailList.mockResolvedValueOnce([
      makeMail(9, '重新整理後的新信', true),
      makeMail(8, '快取信件 A', false),
    ]);
    mocks.fetchOlderMails.mockResolvedValueOnce([
      makeMail(9, '重新整理後的新信', true),
      makeMail(8, '快取信件 A', false),
      makeMail(6, '更早的信件', false),
    ]);

    const view = renderMailPanel(<MailPanel onOpenLogin={vi.fn()} />);
    expect(mocks.reconnectNow).toHaveBeenCalledTimes(0);

    // 1. Explicit Refresh button click triggers reconnectNow() + fetchMailList(1)
    const refreshBtn = view.container.querySelector(
      'button[aria-label="重新整理信箱"]',
    ) as HTMLButtonElement;
    expect(refreshBtn).not.toBeNull();
    await act(async () => {
      refreshBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.reconnectNow).toHaveBeenCalledTimes(1);
    expect(mocks.fetchMailList).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain('重新整理後的新信');

    // 2. Explicit standby banner 立即重連 button triggers reconnectNow()
    const bannerReconnectBtn = Array.from(
      view.container.querySelectorAll('[data-testid="mail-offline-ready-banner"] button'),
    ).find((b) => b.textContent?.includes('立即重連')) as HTMLButtonElement;
    expect(bannerReconnectBtn).toBeTruthy();
    await act(async () => {
      bannerReconnectBtn.click();
      await Promise.resolve();
    });
    expect(mocks.reconnectNow).toHaveBeenCalledTimes(2);

    // 3. Explicit 載入更早信件 calls fetchOlderMails (which invokes ensureAuthenticated internally)
    const loadOlderBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('載入更早信件'),
    ) as HTMLButtonElement;
    expect(loadOlderBtn).toBeTruthy();
    await act(async () => {
      loadOlderBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.fetchOlderMails).toHaveBeenCalledWith(8);
    expect(view.container.textContent).toContain('更早的信件');

    // 4. Explicit click on an uncached mail triggers fetchMailDetail (on-demand ensureAuthenticated)
    const mailRow = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('重新整理後的新信'),
    ) as HTMLButtonElement;
    expect(mailRow).toBeTruthy();
    await act(async () => {
      mailRow.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.fetchMailDetail).toHaveBeenCalledWith(9, {
      author: 'friend1',
      title: '重新整理後的新信',
      date: '12/27',
    });

    view.unmount();
  });
});
