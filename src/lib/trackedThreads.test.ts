// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDetail, PushItem } from '../../shared/types';
import {
  countBadgeUnreadThreads,
  detectUnreadMentions,
  getLastMyFloor,
  getTrackedOwnerKey,
  getTrackedThreadKey,
  loadPersistedTrackedMap,
  MAX_TRACKED_THREADS_PER_OWNER,
  reconcileMyFloorsWithDetail,
  TRACKED_INACTIVE_TTL_MS,
  TRACKED_THREADS_STORAGE_KEY,
} from './trackedThreads';
import {
  TRACKED_AUTO_ACTIVE_WINDOW_MS,
  TRACKED_AUTO_CONCURRENCY,
  TRACKED_AUTO_YIELD_MS,
  TRACKED_GLOBAL_COOLDOWN_MS,
  TRACKED_MANUAL_CONCURRENCY,
  TRACKED_MAX_AUTO_CHECK,
  TRACKED_THREAD_COOLDOWN_MS,
  trackedThreadsStore,
} from './trackedThreadsStore';

function makePush(overrides: Partial<PushItem> & { floor: number; userId: string }): PushItem {
  return {
    tag: '推',
    content: '測試',
    segments: [{ type: 'text', text: overrides.content ?? '測試' }],
    ipDatetime: '12/29 12:00',
    isOp: false,
    media: [],
    ...overrides,
  };
}

function makeDetail(
  board: string,
  id: string,
  pushes: PushItem[],
  extra?: Partial<ArticleDetail>,
): ArticleDetail {
  return {
    id,
    board,
    aid: '#1hC7IIek',
    author: 'opUser (原PO)',
    authorId: 'opUser',
    title: '[討論] 測試文',
    category: '討論',
    cleanTitle: '測試文',
    date: 'Tue Dec 29 12:00:00 2026',
    url: `https://www.ptt.cc/bbs/${board}/${id}.html`,
    lines: [],
    pushes,
    media: [],
    stats: { total: pushes.length, push: pushes.length, boo: 0, arrow: 0, score: pushes.length },
    ...extra,
  };
}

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

beforeEach(() => {
  const mem = createMemoryStorage();
  vi.stubGlobal('localStorage', mem);
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true });
  trackedThreadsStore.resetForTests();
});

describe('trackedThreads pure helpers', () => {
  it('normalizes keys case-insensitively and separates guest vs signed-in owners', () => {
    expect(getTrackedOwnerKey(null)).toBe('__guest__');
    expect(getTrackedOwnerKey('  Alice ')).toBe('alice');
    expect(getTrackedThreadKey('Gossiping', 'M.1798530555.A.1aa.html')).toBe(
      getTrackedThreadKey('gossiping', 'M.1798530555.A.1AA'),
    );
  });

  it('reconciles myFloors against authoritative pushes while keeping optimistic floors beyond max', () => {
    const pushes = [
      makePush({ floor: 1, userId: 'bob' }),
      makePush({ floor: 2, userId: 'Alice' }),
      makePush({ floor: 3, userId: 'carol' }),
    ];
    // Floor 1 was a stale optimistic guess that bob actually landed on; floor 5 is not yet in detail
    expect(reconcileMyFloorsWithDetail([1, 5], pushes, 'alice')).toEqual([2, 5]);
  });

  it('detects >>myFloor, @myId (ignoring emails and URLs), and OP replies while skipping self-mentions and deleted pushes', () => {
    const pushes: PushItem[] = [
      // At or before afterFloor -> ignored
      makePush({
        floor: 2,
        userId: 'bob',
        segments: [{ type: 'floorRef', floor: 1, raw: '>>1' }],
      }),
      // Self push mentioning own floor -> ignored for replyToMe
      makePush({
        floor: 3,
        userId: 'alice',
        segments: [{ type: 'floorRef', floor: 1, raw: '>>1' }],
      }),
      // Deleted push -> ignored
      makePush({
        floor: 4,
        userId: 'bob',
        isDeleted: true,
        segments: [{ type: 'text', text: '@alice hi' }],
      }),
      // Email & URL containing @alice -> NOT a mention
      makePush({
        floor: 5,
        userId: 'bob',
        segments: [
          { type: 'text', text: 'mail me test@alice.com or ' },
          { type: 'link', url: 'https://example.com/@alice', label: 'https://example.com/@alice' },
        ],
      }),
      // OP push -> opReply
      makePush({
        floor: 6,
        userId: 'opUser',
        isOp: true,
        segments: [{ type: 'text', text: '感謝大家' }],
      }),
      // Real @alice mention -> replyToMe
      makePush({
        floor: 7,
        userId: 'carol',
        segments: [{ type: 'text', text: '同意 @Alice 說的' }],
      }),
    ];

    expect(
      detectUnreadMentions(pushes, {
        afterFloor: 2,
        myFloors: [1],
        myUsernameLower: 'alice',
        articleAuthorId: 'opUser',
      }),
    ).toEqual({
      hasReplyToMe: true,
      firstReplyFloor: 7,
      hasOpReply: true,
      firstOpReplyFloor: 6,
    });

    // When viewer IS the OP, OP pushes do not raise hasOpReply
    expect(
      detectUnreadMentions([makePush({ floor: 3, userId: 'opUser', isOp: true })], {
        afterFloor: 1,
        myFloors: [],
        myUsernameLower: 'opuser',
        articleAuthorId: 'opUser',
      }),
    ).toEqual({
      hasReplyToMe: false,
      firstReplyFloor: null,
      hasOpReply: false,
      firstOpReplyFloor: null,
    });

    // OP inline reply directly on my floor triggers both replyToMe and opReply
    const withInline = [
      makePush({
        floor: 4,
        userId: 'alice',
        inlineReplies: [{ segments: [{ type: 'text', text: '謝謝回報' }] }],
      }),
    ];
    expect(
      detectUnreadMentions(withInline, {
        afterFloor: 2,
        myFloors: [4],
        myUsernameLower: 'alice',
        articleAuthorId: 'opUser',
      }),
    ).toEqual({
      hasReplyToMe: true,
      firstReplyFloor: 4,
      hasOpReply: true,
      firstOpReplyFloor: 4,
    });
  });

  it('excludes muted and deleted threads from badge unread summary', () => {
    const base = {
      board: 'Test',
      title: 't',
      author: 'op',
      date: '12/29',
      source: 'manual' as const,
      lastSeenFloor: 1,
      latestKnownFloor: 4,
      unreadCount: 3,
      myFloors: [],
      hasReplyToMe: false,
      firstReplyFloor: null,
      hasOpReply: false,
      firstOpReplyFloor: null,
      createdAt: 1,
      updatedAt: 1,
      lastCheckedAt: 0,
    };
    expect(
      countBadgeUnreadThreads([
        { ...base, articleId: 'M.1.A.001', hasReplyToMe: true },
        { ...base, articleId: 'M.1.A.002', muted: true, unreadCount: 10 },
        { ...base, articleId: 'M.1.A.003', deleted: true, unreadCount: 5 },
        { ...base, articleId: 'M.1.A.004', unreadCount: 0, latestKnownFloor: 1 },
      ]),
    ).toEqual({ totalUnreadPushes: 3, unreadThreadCount: 1, hasReplyToMe: true });
  });
});

describe('trackedThreadsStore lifecycle & throttled HTTPS checker', () => {
  it('upgrades source priority, isolates accounts, prunes >30d non-pinned & caps per owner, and persists', () => {
    const now = 1_800_000_000_000;
    trackedThreadsStore.upsert('alice', {
      board: 'MobileComm',
      articleId: 'M.1.A.001',
      title: '測試',
      author: 'op',
      source: 'manual',
      now,
    });
    const pushed = trackedThreadsStore.recordOwnPush(
      'alice',
      {
        board: 'mobilecomm',
        articleId: 'M.1.A.001',
        title: '測試',
        author: 'op',
        committedFloors: [10],
        currentMaxFloor: 10,
      },
      now + 1000,
    );
    expect(pushed?.source).toBe('auto_push');
    expect(getLastMyFloor(pushed!)).toBe(10);

    // Bob's bucket is completely isolated
    expect(trackedThreadsStore.getSnapshot('bob').threads).toHaveLength(0);

    // Stale (>30d) non-pinned item is pruned, pinned stale item is kept
    trackedThreadsStore.upsert('alice', {
      board: 'Test',
      articleId: 'M.1.A.002',
      title: 'pinned-old',
      author: 'op',
      source: 'manual',
      now: now - TRACKED_INACTIVE_TTL_MS - 10_000,
    });
    trackedThreadsStore.togglePinned('alice', 'Test', 'M.1.A.002', now);
    // Simulate persisted old non-pinned entry
    const raw = JSON.parse(window.localStorage.getItem(TRACKED_THREADS_STORAGE_KEY) || '{}');
    raw.byOwner.alice.threads.push({
      board: 'Test',
      articleId: 'M.1.A.003',
      title: 'stale-old',
      author: 'op',
      date: '',
      source: 'manual',
      lastSeenFloor: 0,
      latestKnownFloor: 0,
      unreadCount: 0,
      myFloors: [],
      hasReplyToMe: false,
      firstReplyFloor: null,
      hasOpReply: false,
      firstOpReplyFloor: null,
      createdAt: 1,
      updatedAt: 1,
      lastCheckedAt: 0,
    });
    window.localStorage.setItem(TRACKED_THREADS_STORAGE_KEY, JSON.stringify(raw));
    const reloaded = loadPersistedTrackedMap(now);
    expect(reloaded.alice.map((t) => t.articleId)).toContain('M.1.A.001');
    expect(reloaded.alice.map((t) => t.articleId)).not.toContain('M.1.A.003');

    // Cap enforcement
    trackedThreadsStore.resetForTests();
    window.localStorage.clear();
    for (let i = 1; i <= MAX_TRACKED_THREADS_PER_OWNER + 15; i++) {
      trackedThreadsStore.upsert('alice', {
        board: 'Test',
        articleId: `M.${i}.A.001`,
        title: `T${i}`,
        author: 'op',
        source: 'manual',
        now: now + i,
      });
    }
    expect(trackedThreadsStore.getSnapshot('alice').threads).toHaveLength(
      MAX_TRACKED_THREADS_PER_OWNER,
    );
  });

  it('enforces concurrency=2, cooldowns, Demo/18+/404 guards, active-article skip, and warm poll reuse', async () => {
    const t0 = 1_800_000_000_000;
    for (let i = 1; i <= 4; i++) {
      trackedThreadsStore.upsert('alice', {
        board: i === 4 ? 'Gossiping' : 'Test',
        articleId: `M.${i}.A.001`,
        title: `Art ${i}`,
        author: 'opUser',
        source: 'auto_push',
        lastSeenFloor: 1,
        latestKnownFloor: 1,
        myFloors: [1],
        now: t0,
      });
    }
    // Demo mode makes zero requests
    const fetchSpy = vi.fn();
    const pollSpy = vi.fn();
    const demoRes = await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: false,
      now: t0 + 1000,
      deps: {
        fetchDetail: fetchSpy,
        pollOnce: pollSpy,
        hasPollingSession: () => false,
        isNative: () => false,
        isDemo: () => true,
      },
    });
    expect(demoRes.checkedCount).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    let inFlight = 0;
    let maxInFlight = 0;
    const pollMock = vi.fn(async ({ articleId }: { articleId: string }) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      if (articleId === 'M.1.A.001') {
        return {
          status: 'updated' as const,
          basePushCount: 1,
          totalPushes: 2,
          pushes: [
            makePush({
              floor: 2,
              userId: 'bob',
              segments: [{ type: 'floorRef', floor: 1, raw: '>>1' }],
            }),
          ],
          media: [],
        };
      }
      return { status: 'idle' as const };
    });
    const fetchMock = vi.fn(async ({ board, articleId }: { board: string; articleId: string }) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      if (articleId === 'M.2.A.001') {
        throw new Error('文章不存在或已被刪除');
      }
      if (board === 'Gossiping') {
        return makeDetail(board, articleId, [], { requiresOver18: true });
      }
      return makeDetail(board, articleId, [
        makePush({ floor: 1, userId: 'alice' }),
        makePush({ floor: 2, userId: 'carol' }),
      ]);
    });

    const sleepSpy = vi.fn(async () => {});
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    setItemSpy.mockClear();

    const deps = {
      fetchDetail: fetchMock,
      pollOnce: pollMock,
      hasPollingSession: (_b: string, id: string) => id === 'M.1.A.001',
      isNative: () => true,
      isDemo: () => false,
      sleep: sleepSpy,
    };

    const res = await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: false,
      activeArticleKey: 'Test:M.3.A.001', // actively open -> skipped
      now: t0 + 1000,
      deps,
    });
    expect(res.checkedCount).toBe(3); // M.1 (poll), M.2 (404), M.4 (over18); M.3 skipped
    expect(maxInFlight).toBe(TRACKED_AUTO_CONCURRENCY); // auto check runs sequentially (1)
    expect(sleepSpy).toHaveBeenCalledTimes(2); // yields between 3 items (not before 1st or after last)
    expect(sleepSpy).toHaveBeenCalledWith(TRACKED_AUTO_YIELD_MS, undefined);
    expect(setItemSpy).toHaveBeenCalledTimes(1); // single batched localStorage flush
    expect(pollMock).toHaveBeenCalledTimes(1);

    const t1 = trackedThreadsStore.getThread('alice', 'Test', 'M.1.A.001')!;
    expect(t1.unreadCount).toBe(1);
    expect(t1.hasReplyToMe).toBe(true);
    expect(t1.firstReplyFloor).toBe(2);

    const t2 = trackedThreadsStore.getThread('alice', 'Test', 'M.2.A.001')!;
    expect(t2.deleted).toBe(true);

    const t4 = trackedThreadsStore.getThread('alice', 'Gossiping', 'M.4.A.001')!;
    expect(t4.requiresOver18).toBe(true);

    // Immediate re-check is blocked by global cooldown
    const skipped = await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: false,
      now: t0 + 2000,
      deps,
    });
    expect(skipped.skippedByCooldown).toBe(true);
    expect(skipped.checkedCount).toBe(0);

    // After cooldown expires (still over18Confirmed=false): M.2 (deleted) and M.4 (over18) are skipped; M.3 is checked now that it's closed
    fetchMock.mockClear();
    pollMock.mockClear();
    const afterCooldown = t0 + 1000 + Math.max(TRACKED_GLOBAL_COOLDOWN_MS, TRACKED_THREAD_COOLDOWN_MS) + 100;
    await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: false,
      now: afterCooldown,
      deps,
    });
    expect(pollMock).toHaveBeenCalledTimes(1); // M.1
    expect(fetchMock).toHaveBeenCalledTimes(1); // M.3 only (M.2 deleted, M.4 over18)

    // Opening M.1 clears unread count & mention flags
    trackedThreadsStore.syncOpenedArticle(
      'alice',
      makeDetail('Test', 'M.1.A.001', [
        makePush({ floor: 1, userId: 'alice' }),
        makePush({ floor: 2, userId: 'bob' }),
      ]),
      afterCooldown + 50,
    );
    const synced = trackedThreadsStore.getThread('alice', 'Test', 'M.1.A.001')!;
    expect(synced.unreadCount).toBe(0);
    expect(synced.hasReplyToMe).toBe(false);
    expect(synced.firstReplyFloor).toBeNull();
  });

  it('caps auto checks at 10 active (<=7d or pinned) threads and allows concurrency=2 + >7d on manual force refresh', async () => {
    const now = 1_800_000_000_000;
    // 12 fresh non-pinned threads
    for (let i = 1; i <= 12; i++) {
      trackedThreadsStore.upsert('alice', {
        board: 'Test',
        articleId: `M.${100 + i}.A.001`,
        title: `Fresh ${i}`,
        author: 'op',
        source: 'manual',
        now: now - i * 60_000,
      });
    }
    // 1 stale (>7d) pinned thread -> MUST still be auto-checked
    trackedThreadsStore.upsert('alice', {
      board: 'Test',
      articleId: 'M.201.A.001',
      title: 'Stale pinned',
      author: 'op',
      source: 'manual',
      now: now - TRACKED_AUTO_ACTIVE_WINDOW_MS - 60_000,
    });
    trackedThreadsStore.togglePinned('alice', 'Test', 'M.201.A.001', now);
    // 1 stale (>7d) non-pinned thread -> skipped on auto, checked on manual force
    trackedThreadsStore.upsert('alice', {
      board: 'Test',
      articleId: 'M.202.A.001',
      title: 'Stale unpinned',
      author: 'op',
      source: 'manual',
      now: now - TRACKED_AUTO_ACTIVE_WINDOW_MS - 120_000,
    });

    const checkedIds: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const sleepSpy = vi.fn(async () => {});
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    setItemSpy.mockClear();

    const deps = {
      fetchDetail: vi.fn(async ({ board, articleId }: { board: string; articleId: string }) => {
        checkedIds.push(articleId);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 10));
        inFlight--;
        return makeDetail(board, articleId, []);
      }),
      pollOnce: vi.fn(async () => ({ status: 'idle' as const })),
      hasPollingSession: () => false,
      isNative: () => true,
      isDemo: () => false,
      sleep: sleepSpy,
    };

    const autoRes = await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: true,
      now,
      deps,
    });
    expect(autoRes.checkedCount).toBe(TRACKED_MAX_AUTO_CHECK);
    expect(maxInFlight).toBe(TRACKED_AUTO_CONCURRENCY);
    expect(checkedIds).toContain('M.201.A.001'); // pinned stale included
    expect(checkedIds).not.toContain('M.202.A.001'); // unpinned stale excluded
    expect(sleepSpy).toHaveBeenCalledTimes(TRACKED_MAX_AUTO_CHECK - 1);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // Manual force refresh bypasses cooldown, 7d window, and 10-item cap, and uses concurrency=2 with 0 yields
    checkedIds.length = 0;
    maxInFlight = 0;
    sleepSpy.mockClear();
    setItemSpy.mockClear();
    const forceRes = await trackedThreadsStore.checkForUpdates('alice', {
      over18Confirmed: true,
      force: true,
      now: now + 1000,
      deps,
    });
    expect(forceRes.checkedCount).toBe(14);
    expect(checkedIds).toContain('M.202.A.001');
    expect(maxInFlight).toBe(TRACKED_MANUAL_CONCURRENCY);
    expect(sleepSpy).not.toHaveBeenCalled();
    expect(setItemSpy).toHaveBeenCalledTimes(1);
  });
});
