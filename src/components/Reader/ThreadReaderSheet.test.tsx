// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleSummary, BoardPageResponse } from '../../../shared/types';

const mocks = vi.hoisted(() => ({
  fetchBoardPage: vi.fn<(params: {
    board: string;
    page?: number | null;
    query?: string | null;
    over18?: boolean;
    refresh?: boolean;
    signal?: AbortSignal;
  }) => Promise<BoardPageResponse>>(),
}));

vi.mock('../../api/pttApi', () => ({
  fetchBoardPage: (params: {
    board: string;
    page?: number | null;
    query?: string | null;
    over18?: boolean;
    refresh?: boolean;
    signal?: AbortSignal;
  }) => mocks.fetchBoardPage(params),
}));

import { useSwipeLeftAction } from '../../hooks/useMobileGestures';
import {
  extractThreadQueryTitle,
  mergeAndSortThreadArticles,
  parseArticleTimestamp,
  ThreadReaderSheet,
  type ThreadCurrentArticle,
} from './ThreadReaderSheet';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeSummary(id: string, title: string, overrides: Partial<ArticleSummary> = {}): ArticleSummary {
  return {
    id,
    board: 'Tech_Job',
    title,
    category: '討論',
    cleanTitle: '遠端工作心得',
    isReply: /^Re:/i.test(title),
    author: 'user1',
    date: '12/30',
    pushRaw: '12',
    pushScore: 12,
    url: `https://www.ptt.cc/bbs/Tech_Job/${id}.html`,
    aid: '#1TestAid',
    isPinned: false,
    isDeleted: false,
    ...overrides,
  };
}

function makeCurrent(id: string, title: string, overrides: Partial<ThreadCurrentArticle> = {}): ThreadCurrentArticle {
  return {
    id,
    board: 'Tech_Job',
    title,
    cleanTitle: '遠端工作心得',
    category: '討論',
    author: 'author2 (暱稱)',
    authorId: 'author2',
    date: 'Wed Dec 30 12:00:00 2026',
    url: `https://www.ptt.cc/bbs/Tech_Job/${id}.html`,
    aid: '#1Current',
    ...overrides,
  };
}

function dispatchTouch(el: EventTarget, type: string, x: number, y: number): Event {
  const list = type === 'touchend' || type === 'touchcancel'
    ? []
    : [{ clientX: x, clientY: y, identifier: 1, target: el }];
  const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(ev, 'touches', { value: list });
  Object.defineProperty(ev, 'changedTouches', {
    value: [{ clientX: x, clientY: y, identifier: 1, target: el }],
  });
  el.dispatchEvent(ev);
  return ev;
}

describe('ThreadReaderSheet helpers', () => {
  it('extractThreadQueryTitle prefers cleanTitle and strips Re:/Fw:/[分類] prefixes', () => {
    expect(extractThreadQueryTitle('Re: [討論] 遠端工作心得', '遠端工作心得')).toBe('遠端工作心得');
    expect(extractThreadQueryTitle('Re: Re: [請益] 年終獎金比較', '')).toBe('年終獎金比較');
    expect(extractThreadQueryTitle('Fw: [情報] 徵才資訊', null)).toBe('徵才資訊');
    expect(extractThreadQueryTitle('  純標題  ')).toBe('純標題');
  });

  it('parseArticleTimestamp extracts numeric epoch from PTT article IDs', () => {
    expect(parseArticleTimestamp('M.1735000100.A.001')).toBe(1735000100);
    expect(parseArticleTimestamp('m.1735000200.a.fff')).toBe(1735000200);
    expect(parseArticleTimestamp('invalid-id')).toBe(0);
  });

  it('mergeAndSortThreadArticles deduplicates, inserts current article if absent, and sorts oldest -> newest', () => {
    const a1 = makeSummary('M.1735000100.A.001', '[討論] 遠端工作心得');
    const a3 = makeSummary('M.1735000300.A.003', 'Re: [討論] 遠端工作心得');
    const a3Dup = makeSummary('m.1735000300.a.003', 'Re: [討論] 遠端工作心得');
    const current = makeCurrent('M.1735000200.A.002', 'Re: [討論] 遠端工作心得');

    const sorted = mergeAndSortThreadArticles([a3, a1, a3Dup], current);
    expect(sorted.map((a) => a.id)).toEqual([
      'M.1735000100.A.001',
      'M.1735000200.A.002',
      'm.1735000300.a.003',
    ]);
    expect(sorted[1].author).toBe('author2');
  });
});

describe('ThreadReaderSheet component', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('fetches thread:<title>, sorts chronologically, highlights current, and navigates prev/next', async () => {
    const a1 = makeSummary('M.1735000100.A.001', '[討論] 遠端工作心得', { pushRaw: '爆', pushScore: 100 });
    const a2 = makeSummary('M.1735000200.A.002', 'Re: [討論] 遠端工作心得', { pushRaw: '25', pushScore: 25 });
    const a3 = makeSummary('M.1735000300.A.003', 'Re: [討論] 遠端工作心得', { pushRaw: '5', pushScore: 5 });

    mocks.fetchBoardPage.mockResolvedValueOnce({
      board: 'Tech_Job',
      page: 1,
      articles: [a3, a1, a2],
      pinnedArticles: [],
      prevPage: null,
      nextPage: null,
      requiresOver18: false,
      query: 'thread:遠端工作心得',
    });

    const onSelectArticle = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <ThreadReaderSheet
          open={true}
          board="Tech_Job"
          currentArticle={makeCurrent(a2.id, a2.title)}
          over18Confirmed={true}
          onClose={onClose}
          onSelectArticle={onSelectArticle}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetchBoardPage).toHaveBeenCalledWith(
      expect.objectContaining({
        board: 'Tech_Job',
        query: 'thread:遠端工作心得',
        over18: true,
        refresh: false,
      }),
    );

    const badge = container.querySelector('[data-testid="thread-position-badge"]');
    expect(badge?.textContent).toBe('第 2 / 3 篇');

    const currentRow = container.querySelector('[data-current-thread-article="true"]');
    expect(currentRow?.textContent).toContain('目前');

    const prevBtn = container.querySelector('[data-testid="thread-prev-btn"]') as HTMLButtonElement;
    const nextBtn = container.querySelector('[data-testid="thread-next-btn"]') as HTMLButtonElement;
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);

    act(() => {
      prevBtn.click();
    });
    expect(onSelectArticle).toHaveBeenCalledWith(a1);
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      nextBtn.click();
    });
    expect(onSelectArticle).toHaveBeenCalledWith(a3);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('disables prev on first article and next on latest article', async () => {
    const a1 = makeSummary('M.1735000100.A.001', '[討論] 遠端工作心得');
    const a2 = makeSummary('M.1735000200.A.002', 'Re: [討論] 遠端工作心得');

    mocks.fetchBoardPage
      .mockResolvedValueOnce({
        board: 'Tech_Job',
        page: 1,
        articles: [a1, a2],
        pinnedArticles: [],
        prevPage: null,
        nextPage: null,
        requiresOver18: false,
        query: 'thread:遠端工作心得',
      })
      .mockResolvedValueOnce({
        board: 'Tech_Job',
        page: 1,
        articles: [a1, a2],
        pinnedArticles: [],
        prevPage: null,
        nextPage: null,
        requiresOver18: false,
        query: 'thread:遠端工作心得',
      });

    // At first article
    await act(async () => {
      root.render(
        <ThreadReaderSheet
          open={true}
          board="Tech_Job"
          currentArticle={makeCurrent(a1.id, a1.title)}
          over18Confirmed={false}
          onClose={vi.fn()}
          onSelectArticle={vi.fn()}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    const prevFirst = container.querySelector('[data-testid="thread-prev-btn"]') as HTMLButtonElement;
    const nextFirst = container.querySelector('[data-testid="thread-next-btn"]') as HTMLButtonElement;
    expect(prevFirst.disabled).toBe(true);
    expect(prevFirst.textContent).toContain('已是首篇');
    expect(nextFirst.disabled).toBe(false);

    // Unmount and render at latest article
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <ThreadReaderSheet
          open={true}
          board="Tech_Job"
          currentArticle={makeCurrent(a2.id, a2.title)}
          over18Confirmed={false}
          onClose={vi.fn()}
          onSelectArticle={vi.fn()}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    const prevLast = container.querySelector('[data-testid="thread-prev-btn"]') as HTMLButtonElement;
    const nextLast = container.querySelector('[data-testid="thread-next-btn"]') as HTMLButtonElement;
    expect(prevLast.disabled).toBe(false);
    expect(nextLast.disabled).toBe(true);
    expect(nextLast.textContent).toContain('已是最新');
  });

  it('shows error state and retries when fetch fails, and clicking a list row jumps to that article', async () => {
    const a1 = makeSummary('M.1735000100.A.001', '[討論] 遠端工作心得');
    const a2 = makeSummary('M.1735000200.A.002', 'Re: [討論] 遠端工作心得');
    mocks.fetchBoardPage
      .mockRejectedValueOnce(new Error('網路逾時'))
      .mockResolvedValueOnce({
        board: 'Tech_Job',
        page: 1,
        articles: [a1, a2],
        pinnedArticles: [],
        prevPage: null,
        nextPage: null,
        requiresOver18: false,
        query: 'thread:遠端工作心得',
      });

    const onSelectArticle = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <ThreadReaderSheet
          open={true}
          board="Tech_Job"
          currentArticle={makeCurrent(a1.id, a1.title)}
          over18Confirmed={true}
          onClose={onClose}
          onSelectArticle={onSelectArticle}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('網路逾時');
    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '重試',
    )!;
    await act(async () => {
      retryBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const replyRow = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Re: [討論] 遠端工作心得'),
    )!;
    act(() => {
      replyRow.click();
    });
    expect(onSelectArticle).toHaveBeenCalledWith(a2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('useSwipeLeftAction', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  function mountHost(onSwipeLeft: () => void, enabled = true) {
    let targetEl: HTMLDivElement | null = null;
    function Harness() {
      const ref = useRef<HTMLDivElement | null>(null);
      useSwipeLeftAction({ target: targetEl, onSwipeLeft, enabled });
      return (
        <div
          data-testid="swipe-left-host"
          ref={(el) => {
            ref.current = el;
            targetEl = el;
          }}
        />
      );
    }
    act(() => {
      root.render(<Harness />);
    });
    // Second render so `targetEl` state is attached cleanly
    act(() => {
      root.render(<Harness />);
    });
    return container.querySelector('[data-testid="swipe-left-host"]') as HTMLDivElement;
  }

  it('triggers on left-swipe >= 56px and on fast flick >= 30px', () => {
    const onSwipeLeft = vi.fn();
    const host = mountHost(onSwipeLeft);

    act(() => {
      dispatchTouch(host, 'touchstart', 260, 200);
      vi.advanceTimersByTime(100);
      dispatchTouch(host, 'touchmove', 190, 202);
      vi.advanceTimersByTime(100);
      dispatchTouch(host, 'touchend', 190, 202);
    });
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);

    act(() => {
      dispatchTouch(host, 'touchstart', 260, 200);
      vi.advanceTimersByTime(40);
      dispatchTouch(host, 'touchmove', 220, 200);
      vi.advanceTimersByTime(20);
      dispatchTouch(host, 'touchend', 220, 200);
    });
    expect(onSwipeLeft).toHaveBeenCalledTimes(2);
  });

  it('ignores right-swipes (never calls preventDefault) and vertical scrolls', () => {
    const onSwipeLeft = vi.fn();
    const host = mountHost(onSwipeLeft);

    let rightMoveEv!: Event;
    act(() => {
      dispatchTouch(host, 'touchstart', 80, 200);
      vi.advanceTimersByTime(40);
      rightMoveEv = dispatchTouch(host, 'touchmove', 180, 200);
      dispatchTouch(host, 'touchend', 180, 200);
    });
    expect(rightMoveEv.defaultPrevented).toBe(false);
    expect(onSwipeLeft).not.toHaveBeenCalled();

    let vertMoveEv!: Event;
    act(() => {
      dispatchTouch(host, 'touchstart', 200, 200);
      vi.advanceTimersByTime(40);
      vertMoveEv = dispatchTouch(host, 'touchmove', 190, 280);
      dispatchTouch(host, 'touchend', 190, 280);
    });
    expect(vertMoveEv.defaultPrevented).toBe(false);
    expect(onSwipeLeft).not.toHaveBeenCalled();
  });
});
