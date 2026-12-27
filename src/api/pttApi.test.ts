// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PushItem } from '../../shared/types';
import type { PttHttpGetOptions, PttHttpResponse } from '../native/pttNative';

const mockNativeState = vi.hoisted(() => ({
  isNative: false,
  httpGet: vi.fn<(opts: PttHttpGetOptions) => Promise<PttHttpResponse>>(),
}));

vi.mock('../native/pttNative', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../native/pttNative')>();
  return {
    ...actual,
    isNativeApp: () => mockNativeState.isNative,
    PttNative: {
      ...actual.PttNative,
      httpGet: (opts: PttHttpGetOptions) => mockNativeState.httpGet(opts),
    },
  };
});

import { buildPollingDeltaPath } from '../../shared/polling';
import {
  clearPttApiCacheForTests,
  extractArticlePollingMeta,
  fetchArticleDetail,
  fetchArticlePreviewDetail,
  fetchBoardPage,
  fetchHotArticles,
  fetchHotBoards,
  splicePollingContentHtml,
} from './pttApi';
import {
  DEMO_SNAPSHOT_MISSING_NOTICE,
  setDemoModeOverrideForTests,
} from '../lib/demoMode';
import { clearDemoSnapshotCacheForTests, loadDemoSnapshot } from '../lib/demoSnapshot';
import {
  formatOptimisticPushTime,
  reconcileOptimisticPushes,
  type OptimisticPushEntry,
} from '../components/Reader/ArticleReader';

const SAMPLE_ARTICLE_HTML = `
<div id="main-content" class="bbs-screen bbs-content">
  <div class="article-metaline"><span class="article-meta-tag">作者</span><span class="article-meta-value">opUser ()</span></div>
  <div class="article-metaline-right"><span class="article-meta-tag">看板</span><span class="article-meta-value">Test</span></div>
  <div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[測試] 快取測試</span></div>
  <div class="article-metaline"><span class="article-meta-tag">時間</span><span class="article-meta-value">Sun Dec 27 00:47:30 2026</span></div>
  Hello body
  --
  <span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc)</span>
</div>
<div id="article-polling" data-pollurl="/poll/Test/M.1798303652.A.D8E.html?cacheKey=2117-1&amp;offset=296&amp;offset-sig=abc" data-longpollurl="/v1/longpoll?id=deadbeef" data-offset="296"></div>
`;

describe('PTT live push polling hydration & cache-busting', () => {
  afterEach(() => {
    mockNativeState.isNative = false;
    mockNativeState.httpGet.mockReset();
    setDemoModeOverrideForTests(null);
    clearDemoSnapshotCacheForTests();
    clearPttApiCacheForTests();
    vi.restoreAllMocks();
  });

  it('extracts #article-polling metadata and splices new push HTML inside #main-content', () => {
    const meta = extractArticlePollingMeta(SAMPLE_ARTICLE_HTML);
    expect(meta).not.toBeNull();
    expect(meta!.pollUrl).toBe('/poll/Test/M.1798303652.A.D8E.html?cacheKey=2117-1&offset=296&offset-sig=abc');
    expect(meta!.longPollUrl).toBe('/v1/longpoll?id=deadbeef');
    expect(meta!.offset).toBe(296);

    const deltaHtml =
      '<div class="push"><span class="push-tag">推 </span><span class="push-userid">alice</span><span class="push-content">: 即時推文</span><span class="push-ipdatetime"> 12/27 01:00</span></div>';
    const spliced = splicePollingContentHtml(SAMPLE_ARTICLE_HTML, meta!.tagStart, deltaHtml);
    expect(spliced).toContain('即時推文</span><span class="push-ipdatetime"> 12/27 01:00</span></div></div>');

    // Must reject protocol-relative // URLs
    const protoRelative = `<div id="article-polling" data-pollurl="//evil.example/poll" data-longpollurl="/v1/longpoll?id=1" data-offset="10"></div>`;
    expect(extractArticlePollingMeta(protoRelative)).toBeNull();
    const protoRelativeLp = `<div id="article-polling" data-pollurl="/poll/Test/M.1.A.1.html" data-longpollurl="//evil.example/lp" data-offset="10"></div>`;
    expect(extractArticlePollingMeta(protoRelativeLp)).toBeNull();
  });

  it('hydrates live pushes via /v1/longpoll + /poll and sets no-cache headers on native refresh: true', async () => {
    mockNativeState.isNative = true;
    const httpGetMock = mockNativeState.httpGet.mockImplementation(async (opts) => {
      if (opts.url.includes('/bbs/Test/M.1798303652.A.D8E.html')) {
        return { status: 200, body: SAMPLE_ARTICLE_HTML, url: opts.url };
      }
      if (opts.url.includes('/v1/longpoll?id=deadbeef')) {
        return {
          status: 200,
          body: JSON.stringify({ size: 512, sig: 'sig512' }),
          url: opts.url,
        };
      }
      if (opts.url.includes('/poll/Test/M.1798303652.A.D8E.html') && opts.url.includes('size=512')) {
        return {
          status: 200,
          body: JSON.stringify({
            success: true,
            contentHtml:
              '<div class="push"><span class="push-tag">→ </span><span class="push-userid">opUser</span><span class="push-content">: 剛推完馬上出現</span><span class="push-ipdatetime"> 12/27 01:02</span></div>',
          }),
          url: opts.url,
        };
      }
      throw new Error(`Unexpected URL: ${opts.url}`);
    });

    const detail = await fetchArticleDetail({
      board: 'Test',
      articleId: 'M.1798303652.A.D8E',
      over18: true,
      refresh: true,
    });

    expect(detail.pushes).toHaveLength(1);
    expect(detail.pushes[0]).toMatchObject({
      tag: '→',
      userId: 'opUser',
      content: '剛推完馬上出現',
      isOp: true,
    });

    // First call must include cache-buster and Cache-Control: no-cache
    const firstCall = httpGetMock.mock.calls[0][0];
    expect(firstCall.url).toMatch(/_t=\d+/);
    expect(firstCall.headers?.['Cache-Control']).toBe('no-cache');
    expect(firstCall.headers?.Pragma).toBe('no-cache');
  });

  it('sends cache: no-store and _t cache-buster on web refresh: true', async () => {
    mockNativeState.isNative = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'M.1798303652.A.D8E',
          board: 'Test',
          aid: '#1hB--asE',
          author: 'opUser',
          authorId: 'opUser',
          title: 'test',
          category: null,
          cleanTitle: 'test',
          date: '',
          url: 'https://www.ptt.cc/bbs/Test/M.1798303652.A.D8E.html',
          lines: [],
          pushes: [],
          media: [],
          stats: { total: 0, push: 0, boo: 0, arrow: 0, score: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await fetchArticleDetail({
      board: 'Test',
      articleId: 'M.1798303652.A.D8E',
      refresh: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/refresh=1&_t=\d+/);
    expect(init?.cache).toBe('no-store');
  });

  it('cache-busts fetchBoardPage on native and web when refresh: true', async () => {
    const sampleBoardHtml = `
      <div class="r-list-container action-bar-margin bbs-screen">
        <div class="r-ent">
          <div class="nrec"><span class="hl f2">1</span></div>
          <div class="title"><a href="/bbs/Test/M.1798305753.A.C7F.html">[測試] Fresh Post</a></div>
          <div class="meta"><div class="author">demo</div><div class="date">12/27</div></div>
        </div>
      </div>
    `;

    // Native path: refresh: true bypasses 10s nativeCache and sends no-cache + _t
    mockNativeState.isNative = true;
    const httpGetMock = mockNativeState.httpGet.mockResolvedValue({
      status: 200,
      body: sampleBoardHtml,
      url: 'https://www.ptt.cc/bbs/Test/index.html',
    });

    await fetchBoardPage({ board: 'Test', over18: true, refresh: false });
    await fetchBoardPage({ board: 'Test', over18: true, refresh: false });
    expect(httpGetMock).toHaveBeenCalledTimes(1);

    const refreshed = await fetchBoardPage({ board: 'Test', over18: true, refresh: true });
    expect(httpGetMock).toHaveBeenCalledTimes(2);
    expect(refreshed.articles).toHaveLength(1);
    const refreshOpts = httpGetMock.mock.calls[1][0];
    expect(refreshOpts.url).toMatch(/\/bbs\/Test\/index\.html\?_t=\d+/);
    expect(refreshOpts.headers?.['Cache-Control']).toBe('no-cache');
    expect(refreshOpts.headers?.Pragma).toBe('no-cache');

    // Web path: refresh: true sends refresh=1&_t=... + cache: no-store + no-cache headers
    mockNativeState.isNative = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          board: 'Test',
          page: null,
          prevPage: null,
          nextPage: null,
          query: null,
          requiresOver18: false,
          articles: [],
          pinnedArticles: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await fetchBoardPage({ board: 'Test', over18: true, refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [webUrl, webInit] = fetchMock.mock.calls[0];
    expect(String(webUrl)).toMatch(/\/api\/boards\/Test\/articles\?.*refresh=1&_t=\d+/);
    expect(webInit?.cache).toBe('no-store');
    expect((webInit?.headers as Record<string, string>)?.['Cache-Control']).toBe('no-cache');
    expect((webInit?.headers as Record<string, string>)?.Pragma).toBe('no-cache');
  });
});

describe('ArticleReader optimistic push reconciliation', () => {
  const makeRealPush = (floor: number, userId: string, content: string): PushItem => ({
    floor,
    tag: '推',
    userId,
    content,
    segments: [{ type: 'text', text: content }],
    ipDatetime: '12/27 01:05',
    isOp: false,
    media: [],
  });

  it('appends pending optimistic pushes immediately and deduplicates cleanly once server pushes arrive', () => {
    const existing = [makeRealPush(1, 'bob', 'earlier push')];
    const optimistic: OptimisticPushEntry[] = [
      { id: 'o1', tag: '推', userId: 'alice', content: '剛推的留言', ipDatetime: '12/27 01:06', baseCount: 1 },
      { id: 'o2', tag: '→', userId: 'alice', content: '第二行續推', ipDatetime: '12/27 01:06', baseCount: 1 },
    ];

    // Before server refresh includes them: both appear immediately at floors 2 & 3
    const before = reconcileOptimisticPushes(existing, optimistic, 'opUser');
    expect(before.mergedPushes).toHaveLength(3);
    expect(before.mergedPushes[1]).toMatchObject({ floor: 2, userId: 'alice', content: '剛推的留言' });
    expect(before.mergedPushes[2]).toMatchObject({ floor: 3, userId: 'alice', content: '第二行續推' });
    expect(before.remainingOptimistic).toHaveLength(2);

    // Partial arrival: first line arrives, second stays pending without duplicating first
    const partial = reconcileOptimisticPushes(
      [...existing, makeRealPush(2, 'alice', '剛推的留言')],
      optimistic,
      'opUser',
    );
    expect(partial.mergedPushes).toHaveLength(3);
    expect(partial.remainingOptimistic).toHaveLength(1);
    expect(partial.remainingOptimistic[0].id).toBe('o2');

    // Full arrival: both deduplicated cleanly
    const after = reconcileOptimisticPushes(
      [
        ...existing,
        makeRealPush(2, 'alice', '剛推的留言'),
        makeRealPush(3, 'alice', '第二行續推'),
      ],
      optimistic,
      'opUser',
    );
    expect(after.mergedPushes).toHaveLength(3);
    expect(after.remainingOptimistic).toHaveLength(0);
  });

  it('handles repeated identical pushes without collapsing two separate submissions into one', () => {
    const existing = [makeRealPush(1, 'alice', '推一個')];
    const optimistic: OptimisticPushEntry[] = [
      { id: 'o1', tag: '推', userId: 'alice', content: '推一個', ipDatetime: '12/27 01:06', baseCount: 1 },
      { id: 'o2', tag: '→', userId: 'alice', content: '推一個', ipDatetime: '12/27 01:06', baseCount: 1 },
    ];

    // Only one new server push arrived -> the second optimistic copy must remain visible
    const res = reconcileOptimisticPushes(
      [...existing, makeRealPush(2, 'alice', '推一個')],
      optimistic,
      'opUser',
    );
    expect(res.mergedPushes).toHaveLength(3);
    expect(res.remainingOptimistic).toHaveLength(1);
  });

  it('formats optimistic push timestamp as MM/DD HH:mm', () => {
    const sample = new Date(2026, 11, 27, 1, 5);
    expect(formatOptimisticPushTime(sample)).toBe('12/27 01:05');
  });
});

describe('Web Demo mode static snapshot routing (zero proxy, zero /api)', () => {
  afterEach(() => {
    mockNativeState.isNative = false;
    setDemoModeOverrideForTests(null);
    clearDemoSnapshotCacheForTests();
    clearPttApiCacheForTests();
    vi.restoreAllMocks();
  });

  it('serves hotboards, hotArticles, board lists, in-memory search, and article details from demo-snapshot.json with a single fetch', async () => {
    mockNativeState.isNative = false;
    setDemoModeOverrideForTests({
      demoMode: true,
      channel: 'stable',
      baseUrl: '/minptt/demo/',
    });

    const snapshotPayload = {
      version: 1,
      generatedAt: '2026-12-27T03:30:00.000Z',
      hotBoards: [
        { name: 'NBA', nuser: 4321, nuserRaw: '4321', className: '籃球', title: '◎[NBA] 季後賽' },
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
            ageHours: 1.5,
            hotScore: 98,
          },
        ],
        scannedBoards: ['NBA'],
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
          lines: [{ segments: [{ type: 'text', text: 'Nuggets 116:108', colorClass: 'f3 b4 hl' }] }],
          pushes: [],
          media: [],
          stats: { total: 100, push: 95, boo: 2, arrow: 3, score: 93 },
          hasAnsiArt: true,
        },
      },
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(snapshotPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const boards = await fetchHotBoards(false);
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ name: 'NBA', nuser: 4321 });

    const hot = await fetchHotArticles({ over18: true });
    expect(hot.articles).toHaveLength(1);

    const page = await fetchBoardPage({ board: 'NBA', query: 'Nuggets' });
    expect(page.articles).toHaveLength(1);

    const detail = await fetchArticleDetail({
      board: 'NBA',
      articleId: 'M.1798265140.A.C62',
      refresh: true,
    });
    expect(detail.hasAnsiArt).toBe(true);

    const preview = await fetchArticlePreviewDetail({
      board: 'NBA',
      articleId: 'M.1798265140.A.C62',
    });
    expect(preview.id).toBe('M.1798265140.A.C62');

    await expect(
      fetchArticleDetail({ board: 'NBA', articleId: 'M.1798265999.A.999' }),
    ).rejects.toThrow(DEMO_SNAPSHOT_MISSING_NOTICE);

    // Strictly ONE static snapshot request; zero /api or external proxy calls!
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/minptt/demo/demo-snapshot.json');
  });

  it('builds polling delta paths with ? or & and splices inside #main-content even with sibling divs', () => {
    expect(buildPollingDeltaPath('/poll/Test/M.1.A.1.html', 512, 'sig1')).toBe(
      '/poll/Test/M.1.A.1.html?size=512&size-sig=sig1',
    );
    expect(buildPollingDeltaPath('/poll/Test/M.1.A.1.html?offset=100', 512, 'sig1')).toBe(
      '/poll/Test/M.1.A.1.html?offset=100&size=512&size-sig=sig1',
    );

    const htmlWithSibling = [
      '<div id="main-content"><div class="push">old</div></div>',
      '<div class="sibling-ad">banner</div>',
      '<div id="article-polling" data-pollurl="/poll/Test/M.1.A.1.html" data-longpollurl="/v1/longpoll?id=1" data-offset="10"></div>',
    ].join('');
    const meta = extractArticlePollingMeta(htmlWithSibling)!;
    const spliced = splicePollingContentHtml(
      htmlWithSibling,
      meta.tagStart,
      '<div class="push">new</div>',
    );
    expect(spliced).toBe(
      '<div id="main-content"><div class="push">old</div><div class="push">new</div></div>' +
        '<div class="sibling-ad">banner</div>' +
        '<div id="article-polling" data-pollurl="/poll/Test/M.1.A.1.html" data-longpollurl="/v1/longpoll?id=1" data-offset="10"></div>',
    );
  });

  it('does not trigger unhandled rejections when fetchHotBoards or loadDemoSnapshot fails', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      mockNativeState.isNative = true;
      mockNativeState.httpGet.mockRejectedValueOnce(new Error('native hotboards boom'));
      await expect(fetchHotBoards(false)).rejects.toThrow('native hotboards boom');

      mockNativeState.isNative = false;
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('boom', { status: 500 }));
      await expect(loadDemoSnapshot()).rejects.toThrow('無法載入試用快照 (500)');

      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('passes AbortSignal to web fetches and aborts native requests cleanly', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ boards: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await fetchHotBoards(false, controller.signal);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/boards/hot',
      expect.objectContaining({ signal: controller.signal }),
    );

    controller.abort();
    await expect(fetchBoardPage({ board: 'Gossiping', signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(
      fetchArticleDetail({
        board: 'Gossiping',
        articleId: 'M.1798303652.A.D8E',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    // Native abort while in-flight
    mockNativeState.isNative = true;
    const nativeCtrl = new AbortController();
    mockNativeState.httpGet.mockImplementationOnce(() => new Promise(() => {}));
    const pending = fetchBoardPage({ board: 'Test', signal: nativeCtrl.signal });
    nativeCtrl.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
