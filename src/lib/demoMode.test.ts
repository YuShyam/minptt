import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEMO_SNAPSHOT_MISSING_NOTICE,
  formatSnapshotTimestamp,
  getDemoChannel,
  getDemoSnapshotUrl,
  isDemoMode,
  setDemoModeOverrideForTests,
} from './demoMode';
import {
  clearDemoSnapshotCacheForTests,
  getDemoArticleDetail,
  getDemoBoardPage,
  getDemoHotArticles,
  getDemoHotBoards,
  getLoadedDemoSnapshotMeta,
  loadDemoSnapshot,
  setDemoSnapshotForTests,
  subscribeDemoSnapshotMeta,
  type DemoSnapshot,
} from './demoSnapshot';

const SAMPLE_SNAPSHOT: DemoSnapshot = {
  version: 1,
  generatedAt: '2026-12-27T03:30:00.000Z',
  hotBoards: [
    { name: 'NBA', nuser: 5120, nuserRaw: '5120', className: '籃球', title: '◎[NBA] 季後賽' },
    { name: 'Soft_Job', nuser: 620, nuserRaw: '620', className: '軟體', title: '◎[Soft_Job]' },
  ],
  hotArticles: {
    mode: 'all',
    articles: [
      {
        id: 'M.1798265140.A.C62',
        board: 'NBA',
        title: '[BOX ] Nuggets 116:108 Warriors',
        category: 'BOX',
        cleanTitle: 'Nuggets 116:108 Warriors',
        isReply: false,
        author: 'Rambo',
        date: '12/27',
        pushRaw: '爆',
        pushScore: 100,
        url: 'https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html',
        aid: '#1hBraqnY',
        isPinned: false,
        isDeleted: false,
        createdAt: 1798265140,
        ageHours: 2.5,
        hotScore: 95,
        boardNuser: 5120,
      },
    ],
    scannedBoards: ['NBA', 'Soft_Job'],
    skippedOver18Boards: [],
    failedBoards: [],
    updatedAt: 1798342200000,
  },
  boards: {
    nba: {
      board: 'NBA',
      page: 1,
      prevPage: null,
      nextPage: null,
      query: null,
      articles: [
        {
          id: 'M.1798265140.A.C62',
          board: 'NBA',
          title: '[BOX ] Nuggets 116:108 Warriors',
          category: 'BOX',
          cleanTitle: 'Nuggets 116:108 Warriors',
          isReply: false,
          author: 'Rambo',
          date: '12/27',
          pushRaw: '爆',
          pushScore: 100,
          url: 'https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html',
          aid: '#1hBraqnY',
          isPinned: false,
          isDeleted: false,
        },
        {
          id: 'M.1798265999.A.111',
          board: 'NBA',
          title: 'Re: [BOX ] Nuggets 116:108 Warriors',
          category: 'BOX',
          cleanTitle: 'Nuggets 116:108 Warriors',
          isReply: true,
          author: 'curryFan',
          date: '12/27',
          pushRaw: '25',
          pushScore: 25,
          url: 'https://www.ptt.cc/bbs/NBA/M.1798265999.A.111.html',
          aid: '#1hBrb14H',
          isPinned: false,
          isDeleted: false,
        },
      ],
      pinnedArticles: [],
    },
  },
  articles: {
    'nba:M.1798265140.A.C62': {
      id: 'M.1798265140.A.C62',
      board: 'NBA',
      aid: '#1hBraqnY',
      author: 'Rambo',
      authorId: 'Rambo',
      title: '[BOX ] Nuggets 116:108 Warriors',
      category: 'BOX',
      cleanTitle: 'Nuggets 116:108 Warriors',
      date: 'Sun Dec 27 00:00:00 2026',
      url: 'https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html',
      lines: [{ segments: [{ type: 'text', text: 'BOXSCORE LINE', colorClass: 'f3 b4 hl' }] }],
      pushes: [],
      media: [],
      stats: { total: 100, push: 95, boo: 1, arrow: 4, score: 94 },
      hasAnsiArt: true,
    },
  },
  stats: {
    boardCount: 1,
    hotArticleCount: 1,
    articleDetailCount: 1,
    pinnedCount: 1,
  },
};

describe('demoMode configuration & static snapshot helpers', () => {
  afterEach(() => {
    setDemoModeOverrideForTests(null);
    clearDemoSnapshotCacheForTests();
    vi.restoreAllMocks();
  });

  it('defaults to disabled outside Demo builds and resolves BASE_URL snapshot path', () => {
    setDemoModeOverrideForTests({ demoMode: false, channel: null, baseUrl: '/' });
    expect(isDemoMode()).toBe(false);
    expect(getDemoChannel()).toBeNull();
    expect(getDemoSnapshotUrl()).toBe('/demo-snapshot.json');

    setDemoModeOverrideForTests({
      demoMode: true,
      channel: 'stable',
      baseUrl: '/minptt/demo/',
    });
    expect(isDemoMode()).toBe(true);
    expect(getDemoChannel()).toBe('stable');
    expect(getDemoSnapshotUrl()).toBe('/minptt/demo/demo-snapshot.json');

    setDemoModeOverrideForTests({
      demoMode: true,
      channel: 'nightly',
      baseUrl: '/minptt/demo/nightly',
    });
    expect(getDemoChannel()).toBe('nightly');
    expect(getDemoSnapshotUrl()).toBe('/minptt/demo/nightly/demo-snapshot.json');
  });

  it('formats snapshot generatedAt in UTC+8 Taipei time', () => {
    expect(formatSnapshotTimestamp('2026-12-27T03:30:00.000Z')).toBe('12/27 11:30');
    expect(formatSnapshotTimestamp('invalid')).toBeNull();
    expect(formatSnapshotTimestamp(null)).toBeNull();
  });

  it('loads demo-snapshot.json once, caches in memory, and notifies meta subscribers', async () => {
    setDemoModeOverrideForTests({
      demoMode: true,
      channel: 'stable',
      baseUrl: '/minptt/demo/',
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_SNAPSHOT), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const metaEvents: Array<string | null> = [];
    const unsubscribe = subscribeDemoSnapshotMeta((meta) => {
      metaEvents.push(meta?.generatedAt ?? null);
    });

    const [a, b] = await Promise.all([loadDemoSnapshot(), loadDemoSnapshot()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/minptt/demo/demo-snapshot.json');
    expect(a.generatedAt).toBe('2026-12-27T03:30:00.000Z');
    expect(b).toBe(a);
    expect(getLoadedDemoSnapshotMeta()?.generatedAt).toBe('2026-12-27T03:30:00.000Z');
    expect(metaEvents).toContain('2026-12-27T03:30:00.000Z');
    unsubscribe();
  });

  it('serves boards, hot articles, in-memory search (keyword/author/recommend/thread), and friendly missing notices', async () => {
    setDemoSnapshotForTests(SAMPLE_SNAPSHOT);

    const boards = await getDemoHotBoards();
    expect(boards).toHaveLength(2);

    const hot = await getDemoHotArticles();
    expect(hot.articles).toHaveLength(1);

    const nbaPage = await getDemoBoardPage({ board: 'NBA' });
    expect(nbaPage.articles).toHaveLength(2);
    expect(nbaPage.prevPage).toBeNull();

    // Keyword search
    const kw = await getDemoBoardPage({ board: 'NBA', query: 'warriors' });
    expect(kw.articles).toHaveLength(2);

    // Author search
    const byAuthor = await getDemoBoardPage({ board: 'NBA', query: 'author:Rambo' });
    expect(byAuthor.articles).toHaveLength(1);
    expect(byAuthor.articles[0].id).toBe('M.1798265140.A.C62');

    // Recommend threshold search
    const byRec = await getDemoBoardPage({ board: 'NBA', query: 'recommend:80' });
    expect(byRec.articles).toHaveLength(1);

    // Thread search
    const byThread = await getDemoBoardPage({
      board: 'NBA',
      query: 'thread:[BOX ] Nuggets 116:108 Warriors',
    });
    expect(byThread.articles).toHaveLength(2);

    // Included showcase article opens cleanly
    const detail = await getDemoArticleDetail({
      board: 'NBA',
      articleId: 'M.1798265140.A.C62',
    });
    expect(detail.hasAnsiArt).toBe(true);

    // Missing board or uncached article throws the friendly snapshot notice
    await expect(getDemoBoardPage({ board: 'UnlistedBoard' })).rejects.toThrow(
      DEMO_SNAPSHOT_MISSING_NOTICE,
    );
    await expect(
      getDemoArticleDetail({ board: 'NBA', articleId: 'M.1798265999.A.111' }),
    ).rejects.toThrow(DEMO_SNAPSHOT_MISSING_NOTICE);
  });
});
