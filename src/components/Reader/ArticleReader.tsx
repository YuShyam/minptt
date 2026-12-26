import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUp,
  Ban,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Mail,
  MessageSquare,
  MoreHorizontal,
  Radio,
  RefreshCw,
  Reply,
  Search,
  Send,
  Share2,
  User,
  X,
} from 'lucide-react';
import type { ArticleDetail, PushItem, PushType, RichSegment } from '../../../shared/types';
import { getBig5ByteLength, splitPushText } from '../../../shared/aid';
import { useAppStore } from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { pttBbsSession } from '../../bbs/session';
import { openExternalUrl, shareArticleNative } from '../../native/pttNative';
import { useBackHandler } from '../../lib/backButton';
import { AutoImage, ImageLightbox, YouTubeCard } from './MediaWidgets';
import { usePullToRefresh, useSwipeBack } from '../../hooks/useMobileGestures';
import {
  PullToRefreshIndicator,
  SwipeBackEdgeBadge,
} from '../Layout/PullToRefreshIndicator';

type PushFilter = 'all' | 'op' | 'push' | 'boo' | 'media';

const INITIAL_PUSH_BATCH = 180;
const PUSH_BATCH_STEP = 200;
const LIVE_REFRESH_INTERVAL_MS = 15_000;

interface ArticleReaderProps {
  article: ArticleDetail | null;
  loading: boolean;
  error: string | null;
  showBackButton?: boolean;
  onBack?: () => void;
  onRefresh: () => void;
  onSearchInBoard: (query: string, board?: string) => void;
  onSelectBoard?: (board: string) => void;
  onComposeReply?: (article: ArticleDetail) => void;
  onSendMailToUser?: (userId: string, subjectHint?: string) => void;
  onOpenLogin: () => void;
}

function ansiClassToCss(colorClass?: string): string {
  if (!colorClass) return '';
  return colorClass
    .split(/\s+/)
    .map((c) => `ptt-ansi-${c}`)
    .join(' ');
}

function getFontSizeClass(scale: 'sm' | 'md' | 'lg' | 'xl'): string {
  switch (scale) {
    case 'sm':
      return 'text-[0.875rem] leading-relaxed';
    case 'lg':
      return 'text-[1.0625rem] leading-[1.78]';
    case 'xl':
      return 'text-[1.1875rem] leading-[1.82]';
    default:
      return 'text-[0.96875rem] leading-[1.72]';
  }
}

interface PushUserSheetTarget {
  userId: string;
  isOp: boolean;
  ip?: string;
}

interface PushRowProps {
  push: PushItem;
  sameAsPrev: boolean;
  isFirstNew: boolean;
  newCount: number;
  isNew: boolean;
  fontSize: 'sm' | 'md' | 'lg' | 'xl';
  autoLoadImages: boolean;
  onSelectUser: (target: PushUserSheetTarget) => void;
  onOpenLightbox: (url: string) => void;
}

function renderRichSegments(
  segments: RichSegment[],
  autoLoadImages: boolean,
  onOpenLightbox: (url: string) => void,
  compactImages = false,
) {
  return segments.map((seg, idx) => {
    if (seg.type === 'text') {
      return (
        <span key={idx} className={ansiClassToCss(seg.colorClass)}>
          {seg.text}
        </span>
      );
    }
    if (seg.type === 'link') {
      return (
        <a
          key={idx}
          href={seg.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.preventDefault();
            void openExternalUrl(seg.url);
          }}
          className="break-all text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:text-sky-300"
        >
          {seg.label}
        </a>
      );
    }
    if (seg.type === 'image') {
      return (
        <AutoImage
          key={idx}
          url={seg.url}
          originalUrl={seg.originalUrl}
          autoLoad={autoLoadImages}
          onOpenLightbox={onOpenLightbox}
          compact={compactImages}
        />
      );
    }
    if (seg.type === 'youtube') {
      return <YouTubeCard key={idx} videoId={seg.videoId} url={seg.url} />;
    }
    return null;
  });
}

const PushRow = React.memo(function PushRow({
  push: p,
  sameAsPrev,
  isFirstNew,
  newCount,
  isNew,
  fontSize,
  autoLoadImages,
  onSelectUser,
  onOpenLightbox,
}: PushRowProps) {
  const tagColor =
    p.tag === '推'
      ? 'text-emerald-400 bg-emerald-500/12'
      : p.tag === '噓'
        ? 'text-rose-400 bg-rose-500/12'
        : 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]';

  return (
    <React.Fragment>
      {isFirstNew && newCount > 0 && (
        <div
          id="minptt-new-pushes-divider"
          className="flex items-center gap-2 bg-emerald-500/10 px-3.5 py-1.5 text-[0.6875rem] font-semibold text-emerald-400"
        >
          <span className="h-px flex-1 bg-emerald-500/30" />
          <span>以下為 {newCount} 則新推文</span>
          <span className="h-px flex-1 bg-emerald-500/30" />
        </div>
      )}
      <div
        id={`minptt-floor-${p.floor}`}
        style={{ contentVisibility: 'auto', containIntrinsicSize: '68px' }}
        className={`px-3.5 py-2.5 transition ${
          isNew
            ? 'bg-emerald-500/[0.07]'
            : p.isOp
              ? 'bg-emerald-500/[0.04]'
              : ''
        } ${sameAsPrev && !isFirstNew ? 'border-t-0 pt-1.5' : ''}`}
      >
        <div className="flex items-start gap-2">
          <span
            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[0.6875rem] font-bold ${tagColor}`}
          >
            {p.tag}
          </span>

          <div
            className={`min-w-0 flex-1 ${
              sameAsPrev && !isFirstNew ? 'border-l-2 border-[var(--border-strong)] pl-2.5' : ''
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  const ipMatch = p.ipDatetime.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+/);
                  onSelectUser({
                    userId: p.userId,
                    isOp: p.isOp,
                    ip: ipMatch ? ipMatch[1] : undefined,
                  });
                }}
                title="點擊開啟此 ID 的快捷選單"
                className="min-w-0 truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent-strong)] hover:underline"
              >
                {p.userId}
              </button>
              {p.isOp && (
                <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.2 text-[0.625rem] font-bold text-[var(--accent-strong)]">
                  原PO
                </span>
              )}
              {(() => {
                const ipMatch = p.ipDatetime.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+(.+)$/);
                const ipOnly = ipMatch ? ipMatch[1] : null;
                const timeOnly = ipMatch ? ipMatch[2] : p.ipDatetime;
                return (
                  <span
                    title={p.ipDatetime}
                    className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap"
                  >
                    {ipOnly && (
                      <span className="font-mono-num hidden text-[0.65625rem] text-[var(--text-muted)] sm:inline">
                        {ipOnly}
                      </span>
                    )}
                    <span className="font-mono-num text-[0.65625rem] text-[var(--text-muted)]">
                      {timeOnly}
                    </span>
                    <span className="font-mono-num text-[0.65625rem] font-medium text-[var(--text-muted)]">
                      {p.floor}F
                    </span>
                  </span>
                );
              })()}
            </div>

            <div
              className={`mt-1 break-words text-[var(--text-primary)] ${
                fontSize === 'xl'
                  ? 'text-[1rem]'
                  : fontSize === 'lg'
                    ? 'text-[0.9375rem]'
                    : fontSize === 'sm'
                      ? 'text-[0.8125rem]'
                      : 'text-[0.875rem]'
              }`}
            >
              {renderRichSegments(p.segments, autoLoadImages, onOpenLightbox, true)}
            </div>
          </div>
        </div>
      </div>
    </React.Fragment>
  );
});

export function ArticleReader({
  article,
  loading,
  error,
  showBackButton,
  onBack,
  onRefresh,
  onSearchInBoard,
  onSelectBoard,
  onComposeReply,
  onSendMailToUser,
  onOpenLogin,
}: ArticleReaderProps) {
  const [readerRootEl, setReaderRootEl] = useState<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const pushSectionRef = useRef<HTMLDivElement | null>(null);
  const pushMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  const [copiedAid, setCopiedAid] = useState(false);
  const [sharedToast, setSharedToast] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [pushFilter, setPushFilter] = useState<PushFilter>('all');
  const [filterUserId, setFilterUserId] = useState<string | null>(null);
  const [pushUserSheet, setPushUserSheet] = useState<PushUserSheetTarget | null>(null);
  const [showAuthorMenu, setShowAuthorMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [inPushZone, setInPushZone] = useState(false);

  // Incremental push rendering + Live 15s mode + New Push floor divider
  const [visiblePushLimit, setVisiblePushLimit] = useState(INITIAL_PUSH_BATCH);
  const [liveMode, setLiveMode] = useState(false);
  const [baselineFloor, setBaselineFloor] = useState(0);
  const trackedArticleKeyRef = useRef<string | null>(null);

  // Quick Push Composer state
  const [pushType, setPushType] = useState<PushType>('push');
  const [pushText, setPushText] = useState('');
  const [pushing, setPushing] = useState(false);
  const [pushProgress, setPushProgress] = useState<string | null>(null);
  const [pushFeedback, setPushFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const pushFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showPushFeedback = useCallback(
    (kind: 'ok' | 'err', text: string, autoHideMs?: number) => {
      if (pushFeedbackTimerRef.current) {
        clearTimeout(pushFeedbackTimerRef.current);
        pushFeedbackTimerRef.current = null;
      }
      setPushFeedback({ kind, text });
      if (autoHideMs && autoHideMs > 0) {
        pushFeedbackTimerRef.current = setTimeout(() => {
          setPushFeedback(null);
          pushFeedbackTimerRef.current = null;
        }, autoHideMs);
      }
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (pushFeedbackTimerRef.current) {
        clearTimeout(pushFeedbackTimerRef.current);
      }
    };
  }, []);

  const {
    settings,
    isBookmarked,
    toggleBookmark,
    blockedAuthors,
    addBlockedAuthor,
    removeBlockedAuthor,
    isBlockedAuthor,
    getLastReadFloor,
    setLastReadFloor,
  } = useAppStore();
  const bbs = useBbsSession();

  const ptr = usePullToRefresh({
    target: scrollEl,
    onRefresh,
    refreshing: loading,
    enabled: Boolean(article) && lightboxIdx === null && !pushUserSheet,
  });

  const swipeBack = useSwipeBack({
    target: readerRootEl,
    onBack: () => onBack?.(),
    enabled: Boolean(showBackButton && onBack) && lightboxIdx === null && !pushUserSheet,
    edgeOnly: false,
  });

  // Android back-button overlays in priority order (LIFO: lightbox > sheet > menus > user filter)
  useBackHandler(filterUserId !== null, () => {
    setFilterUserId(null);
  });
  useBackHandler(showAuthorMenu, () => {
    setShowAuthorMenu(false);
  });
  useBackHandler(showMoreMenu, () => {
    setShowMoreMenu(false);
  });
  useBackHandler(pushUserSheet !== null, () => {
    setPushUserSheet(null);
  });
  useBackHandler(lightboxIdx !== null, () => {
    setLightboxIdx(null);
  });

  useEffect(() => {
    if (!pushUserSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPushUserSheet(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pushUserSheet]);

  // Track article transitions & record baseline floor for "new pushes" highlight
  useEffect(() => {
    if (!article) return;
    const key = `${article.board.toLowerCase()}:${article.id}`;
    if (trackedArticleKeyRef.current !== key) {
      trackedArticleKeyRef.current = key;
      const prevSeen = getLastReadFloor(article.board, article.id);
      setBaselineFloor(prevSeen);
      setPushFilter('all');
      setFilterUserId(null);
      setPushUserSheet(null);
      setShowAuthorMenu(false);
      setShowMoreMenu(false);
      setPushFeedback(null);
      setLiveMode(false);
      setInPushZone(false);
      setVisiblePushLimit(
        prevSeen > 0 && article.pushes.length > prevSeen
          ? Math.max(INITIAL_PUSH_BATCH, prevSeen + 80)
          : INITIAL_PUSH_BATCH,
      );
      scrollEl?.scrollTo({ top: 0 });
    }
    if (article.pushes.length > 0) {
      setLastReadFloor(article.board, article.id, article.pushes.length);
    }
  }, [article, scrollEl, getLastReadFloor, setLastReadFloor]);

  // Live 15s auto-refresh mode for NBA / Baseball / Stock live threads
  useEffect(() => {
    if (!liveMode || !article) return;
    const timer = setInterval(() => {
      onRefresh();
    }, LIVE_REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [liveMode, article?.id, article?.board, onRefresh]);

  const blockedSet = useMemo(
    () => new Set(blockedAuthors.map((a) => a.toLowerCase())),
    [blockedAuthors],
  );

  const { filteredPushes, hiddenBlockedPushCount } = useMemo(() => {
    if (!article) return { filteredPushes: [], hiddenBlockedPushCount: 0 };
    let hidden = 0;
    const list = article.pushes.filter((p) => {
      if (blockedSet.has(p.userId.toLowerCase())) {
        hidden++;
        return false;
      }
      if (filterUserId && p.userId !== filterUserId) return false;
      if (pushFilter === 'op') return p.isOp;
      if (pushFilter === 'push') return p.tag === '推';
      if (pushFilter === 'boo') return p.tag === '噓';
      if (pushFilter === 'media') return p.media.length > 0;
      return true;
    });
    return { filteredPushes: list, hiddenBlockedPushCount: hidden };
  }, [article, blockedSet, filterUserId, pushFilter]);

  const pushUserStats = useMemo(() => {
    if (!article || !pushUserSheet) return null;
    let total = 0;
    let push = 0;
    let boo = 0;
    let arrow = 0;
    for (const p of article.pushes) {
      if (p.userId === pushUserSheet.userId) {
        total++;
        if (p.tag === '推') push++;
        else if (p.tag === '噓') boo++;
        else arrow++;
      }
    }
    return { total, push, boo, arrow };
  }, [article, pushUserSheet]);

  const mediaPushCount = useMemo(
    () => (article ? article.pushes.filter((p) => p.media.length > 0).length : 0),
    [article],
  );

  const renderedPushes = useMemo(
    () => filteredPushes.slice(0, visiblePushLimit),
    [filteredPushes, visiblePushLimit],
  );

  // Auto-expand more pushes smoothly as user scrolls near bottom of long threads
  useEffect(() => {
    const sentinel = pushMoreSentinelRef.current;
    if (!sentinel || !scrollEl || visiblePushLimit >= filteredPushes.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisiblePushLimit((n) => n + PUSH_BATCH_STEP);
        }
      },
      { root: scrollEl, rootMargin: '420px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [scrollEl, visiblePushLimit, filteredPushes.length]);

  const newPushCount =
    article && baselineFloor > 0 && article.pushes.length > baselineFloor
      ? article.pushes.length - baselineFloor
      : 0;

  const openLightboxByUrl = useCallback(
    (url: string) => {
      if (!article) return;
      const idx = article.media.findIndex((m) => m.url === url);
      setLightboxIdx(idx >= 0 ? idx : 0);
    },
    [article],
  );

  const handleSelectPushUser = useCallback((target: PushUserSheetTarget) => {
    setPushUserSheet(target);
  }, []);

  const handleCopyAid = async () => {
    if (!article?.aid) return;
    try {
      await navigator.clipboard.writeText(`${article.aid} (${article.board})`);
      setCopiedAid(true);
      setTimeout(() => setCopiedAid(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleShareArticle = async () => {
    if (!article) return;
    const res = await shareArticleNative({
      title: `${article.title} - ${article.board} | PTT`,
      text: `[${article.board}] ${article.title}${article.aid ? ` (${article.aid})` : ''}`,
      url: article.url,
    });
    if (res === 'copied') {
      setSharedToast(true);
      setTimeout(() => setSharedToast(false), 1800);
    }
  };

  const handleJumpToNewPushes = () => {
    if (!article) return;
    setPushFilter('all');
    setFilterUserId(null);
    setVisiblePushLimit((cur) => Math.max(cur, baselineFloor + 100));
    setTimeout(() => {
      document.getElementById('minptt-new-pushes-divider')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 60);
  };

  const handleScrollToLatestPushes = useCallback(() => {
    if (!article) return;
    setVisiblePushLimit((cur) => Math.max(cur, filteredPushes.length));
    // Wait one tick if incremental push batch just expanded, then scroll smoothly to bottom
    requestAnimationFrame(() => {
      setTimeout(() => {
        if (scrollEl) {
          scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' });
        }
      }, 40);
    });
  }, [article, filteredPushes.length, scrollEl]);

  const handlePushSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!article) return;
    if (!bbs.isAuthenticated && !bbs.hasSavedCredentials) {
      onOpenLogin();
      return;
    }
    if (!article.aid) {
      showPushFeedback('err', '此文章無法換算文章代碼，暫不支援快速推文', 4500);
      return;
    }
    const content = pushText.trim();
    if (!content) return;

    const plannedLines = splitPushText(content, 34);
    setPushing(true);
    setPushFeedback(null);
    setPushProgress(plannedLines.length > 1 ? `1/${plannedLines.length}` : null);
    try {
      const sentLines = await pttBbsSession.pushArticle(
        article.board,
        article.aid,
        pushType,
        content,
        (cur, total) => {
          if (total > 1) setPushProgress(`${cur}/${total}`);
        },
      );
      setPushText('');
      showPushFeedback(
        'ok',
        sentLines > 1
          ? `已自動拆成 ${sentLines} 行送出，正在更新最新推文…`
          : '推文已送出，正在更新最新推文…',
        3500,
      );
      // Refresh twice (PTT web cache can lag ~1-2s behind BBS) and jump straight to latest pushes
      setTimeout(() => {
        onRefresh();
        handleScrollToLatestPushes();
      }, 900);
      setTimeout(() => {
        onRefresh();
      }, 2400);
    } catch (err) {
      showPushFeedback(
        'err',
        err instanceof Error ? err.message : '推文失敗，請稍後重試',
        6000,
      );
    } finally {
      setPushing(false);
      setPushProgress(null);
    }
  };

  if (!article && !loading && !error) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--bg-app)] p-8 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
          <MessageSquare className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-bold text-[var(--text-primary)]">選擇一篇文章開始閱讀</h2>
        <p className="mt-2 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
          MinPtt 專注純淨、零廣告的閱讀體驗。支援自動開圖、整篇相冊、只看原 PO、推文 ID 追蹤、同標題討論串與即時推文。
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2 text-[0.6875rem] text-[var(--text-muted)]">
          <span className="rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 ring-1 ring-[var(--border-subtle)]">
            j / k 切換文章
          </span>
          <span className="rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 ring-1 ring-[var(--border-subtle)]">
            r 重新整理
          </span>
          <span className="rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 ring-1 ring-[var(--border-subtle)]">
            g 跳至推文區
          </span>
        </div>
      </div>
    );
  }

  const bookmarked = article ? isBookmarked(article.board, article.id) : false;
  const pushBytes = getBig5ByteLength(pushText);
  const byteLimit = 34;
  const splitLineCount = pushText.trim() ? splitPushText(pushText, byteLimit).length : 1;

  return (
    <div ref={setReaderRootEl} className="relative h-full w-full overflow-hidden bg-[var(--bg-app)]">
      <SwipeBackEdgeBadge
        offsetX={swipeBack.offsetX}
        progress={swipeBack.progress}
        label="返回列表"
      />

      <div
        style={
          swipeBack.offsetX > 0
            ? {
                transform: `translate3d(${Math.round(swipeBack.offsetX * 0.32)}px, 0, 0)`,
                transition: swipeBack.isSwiping ? 'none' : 'transform 180ms ease-out',
              }
            : undefined
        }
        className="relative flex h-full flex-col bg-[var(--bg-app)]"
      >
        {/* Backdrop to dismiss more-actions menu (placed outside backdrop-blur header so it covers full reader) */}
        {showMoreMenu && (
          <div
            className="absolute inset-0 z-20"
            onClick={() => setShowMoreMenu(false)}
            aria-hidden="true"
          />
        )}

        {/* Sticky Top Reader Bar */}
        <div className="pt-safe z-30 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-2.5 py-1.5 backdrop-blur-md sm:px-3 sm:py-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {showBackButton && (
              <button
                type="button"
                onClick={onBack}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-primary)] transition active:scale-95 hover:bg-[var(--bg-hover)] md:hidden"
                title="返回列表"
                aria-label="返回列表"
              >
                <ArrowLeft className="h-4.5 w-4.5" />
              </button>
            )}
            {article && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectBoard?.(article.board)}
                  title={`前往 ${article.board} 看板`}
                  className="shrink-0 rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-strong)] transition active:scale-95 hover:bg-[var(--accent-soft)]"
                >
                  {article.board}
                </button>
                {article.aid && (
                  <button
                    type="button"
                    onClick={handleCopyAid}
                    title="複製文章代碼 (#AID)"
                    className="font-mono-num hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.6875rem] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:inline-flex"
                  >
                    {copiedAid ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {article.aid}
                  </button>
                )}
                {/* Tap empty header bar space to jump to top */}
                <button
                  type="button"
                  aria-label="回到頂部"
                  onClick={() => scrollEl?.scrollTo({ top: 0, behavior: 'smooth' })}
                  className="h-8 flex-1"
                />
              </>
            )}
          </div>

          {article && (
            <div className="relative flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  toggleBookmark({
                    id: article.id,
                    board: article.board,
                    title: article.title,
                    author: article.authorId || article.author,
                    date: article.date,
                  })
                }
                title={bookmarked ? '取消收藏' : '收藏文章'}
                aria-label={bookmarked ? '取消收藏' : '收藏文章'}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition active:scale-95 hover:bg-[var(--bg-hover)] ${
                  bookmarked ? 'text-amber-400' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Bookmark className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => void handleShareArticle()}
                title={sharedToast ? '已複製文章連結' : '分享文章'}
                aria-label="分享文章"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
              >
                {sharedToast ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Share2 className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowMoreMenu((v) => !v)}
                title="更多功能"
                aria-label="更多功能"
                aria-expanded={showMoreMenu}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition active:scale-95 hover:bg-[var(--bg-hover)] ${
                  showMoreMenu
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <MoreHorizontal className="h-4.5 w-4.5" />
              </button>

              {showMoreMenu && (
                <div className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-2xl">
                    {onComposeReply && article.aid && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false);
                          onComposeReply(article);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[var(--accent-strong)] transition hover:bg-[var(--bg-hover)]"
                      >
                        <Reply className="h-4 w-4" />
                        回覆此篇文章
                      </button>
                    )}
                    {article.cleanTitle && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false);
                          onSearchInBoard(`thread:${article.cleanTitle}`, article.board);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                      >
                        <Layers className="h-4 w-4 text-[var(--accent-strong)]" />
                        搜尋同標題串
                      </button>
                    )}
                    {article.media.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false);
                          setLightboxIdx(0);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                      >
                        <span className="flex items-center gap-2.5">
                          <ImageIcon className="h-4 w-4 text-sky-400" />
                          整篇相冊
                        </span>
                        <span className="font-mono-num rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[0.65625rem] text-[var(--text-secondary)]">
                          {article.media.length}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        onRefresh();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                    >
                      <RefreshCw className={`h-4 w-4 text-[var(--text-secondary)] ${loading ? 'animate-spin' : ''}`} />
                      重新整理推文
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void openExternalUrl(article.url);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                    >
                      <ExternalLink className="h-4 w-4 text-[var(--text-secondary)]" />
                      在瀏覽器開啟原文
                    </button>
                    {article.aid && (
                      <button
                        type="button"
                        onClick={() => {
                          void handleCopyAid();
                          setShowMoreMenu(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                      >
                        <Copy className="h-4 w-4 text-[var(--text-secondary)]" />
                        複製代碼 ({article.aid})
                      </button>
                    )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Scrollable Content (Pull-to-Refresh for pushes) */}
        <div
          ref={setScrollEl}
          onScroll={(e) => {
            const scroller = e.currentTarget;
            const pushEl = pushSectionRef.current;
            if (!pushEl) return;
            const threshold = pushEl.offsetTop - scroller.clientHeight * 0.45;
            const nextInPush = scroller.scrollTop >= Math.max(120, threshold);
            setInPushZone((prev) => (prev === nextInPush ? prev : nextInPush));
          }}
          className="flex-1 overflow-y-auto overscroll-y-contain"
        >
          <PullToRefreshIndicator
            pullDistance={ptr.pullDistance}
            state={ptr.state}
            isDragging={ptr.isDragging}
          />

          {loading && !article && (
            <div className="mx-auto max-w-3xl space-y-4 p-5">
              <div className="h-7 w-4/5 animate-pulse rounded-lg bg-[var(--bg-elevated)]" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--bg-elevated)]" />
              <div className="mt-6 space-y-2.5">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="h-4 w-full animate-pulse rounded bg-[var(--bg-elevated)]" />
                ))}
              </div>
            </div>
          )}

          {error && !article && (
            <div className="mx-auto max-w-md p-6 text-center">
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-xs text-rose-300">
                <p className="font-medium">{error}</p>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="mt-3 rounded-lg bg-rose-500/20 px-4 py-1.5 font-semibold hover:bg-rose-500/30"
                >
                  重新載入
                </button>
              </div>
            </div>
          )}

          {article && (
            <article className="mx-auto max-w-3xl px-4 pt-5 pb-12 sm:px-6">
              {/* New Pushes Jump Banner (when returning to an article with newly arrived pushes) */}
              {newPushCount > 0 && (
                <button
                  type="button"
                  onClick={handleJumpToNewPushes}
                  className="mb-4 flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-left text-xs font-medium text-emerald-300 transition active:scale-[0.99] hover:bg-emerald-500/15"
                >
                  <span>
                    上次看到 {baselineFloor}F · 新增 <strong>{newPushCount}</strong> 則推文
                  </span>
                  <span className="shrink-0 font-bold text-emerald-400">跳至新推文 ↓</span>
                </button>
              )}

              {/* Article Header Card */}
              <header className="border-b border-[var(--border-subtle)] pb-4">
                {article.category && (
                  <span className="mb-2 inline-block rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-strong)]">
                    {article.category}
                  </span>
                )}
                <h1 className="text-xl font-bold leading-snug tracking-tight text-[var(--text-primary)] sm:text-2xl">
                  {article.title || '(無標題)'}
                </h1>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowAuthorMenu((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 font-medium text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] transition hover:ring-[var(--accent)]"
                    >
                      <User className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                      <span>{article.author || '未知作者'}</span>
                    </button>
                    {showAuthorMenu && article.authorId && (
                      <div className="absolute left-0 top-full z-20 mt-1.5 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAuthorMenu(false);
                            onSearchInBoard(`author:${article.authorId}`, article.board);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <User className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                          搜尋同作者在本板文章
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAuthorMenu(false);
                            setFilterUserId(article.authorId);
                            pushSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
                          只看原 PO 推文
                        </button>
                        {onSendMailToUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowAuthorMenu(false);
                              onSendMailToUser(article.authorId, `Re: ${article.title}`);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Mail className="h-3.5 w-3.5 text-emerald-400" />
                            寄站內信給原 PO
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowAuthorMenu(false);
                            addBlockedAuthor(article.authorId);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-rose-400 hover:bg-rose-500/10"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          加入黑名單 ({article.authorId})
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="font-mono-num text-[0.6875rem] text-[var(--text-muted)]">
                    {article.date}
                  </div>
                </div>
              </header>

              {/* Article Body */}
              <div
                className={`mt-5 break-words whitespace-pre-wrap ${getFontSizeClass(
                  settings.fontSize,
                )} text-[var(--text-primary)]`}
              >
                {article.lines.map((line, idx) => {
                  if (line.segments.length === 0) {
                    return <div key={idx} className="h-3.5" />;
                  }
                  if (line.isMeta) {
                    return (
                      <div
                        key={idx}
                        className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]"
                      >
                        {renderRichSegments(
                          line.segments,
                          settings.autoLoadImages,
                          openLightboxByUrl,
                        )}
                      </div>
                    );
                  }
                  if (line.isSignature) {
                    return (
                      <div
                        key={idx}
                        className="text-xs leading-relaxed text-[var(--text-muted)] opacity-85"
                      >
                        {renderRichSegments(
                          line.segments,
                          settings.autoLoadImages,
                          openLightboxByUrl,
                        )}
                      </div>
                    );
                  }
                  if (line.isQuote) {
                    return (
                      <div
                        key={idx}
                        className="border-l-2 border-emerald-500/40 pl-3 text-[0.94em] text-[var(--text-secondary)]"
                      >
                        {renderRichSegments(
                          line.segments,
                          settings.autoLoadImages,
                          openLightboxByUrl,
                        )}
                      </div>
                    );
                  }
                  return (
                    <div key={idx} className="min-h-[1.3em]">
                      {renderRichSegments(
                        line.segments,
                        settings.autoLoadImages,
                        openLightboxByUrl,
                      )}
                    </div>
                  );
                })}
              </div>

              {article.truncatedWarning && (
                <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
                  {article.truncatedWarning}
                </div>
              )}

              {/* Clean Push Section (No ugly floor jump input; includes Live 15s toggle!) */}
              <section
                ref={pushSectionRef}
                id="minptt-pushes"
                className="mt-8 border-t border-[var(--border-strong)] pt-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">推文討論</h2>
                    <span className="font-mono-num rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-secondary)]">
                      {article.stats.total} 則
                    </span>
                    <div className="font-mono-num flex items-center gap-1.5 text-[0.6875rem]">
                      <span className="text-emerald-400">推 {article.stats.push}</span>
                      <span className="text-rose-400">噓 {article.stats.boo}</span>
                      <span className="text-[var(--text-muted)]">→ {article.stats.arrow}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {filteredPushes.length > 0 && (
                      <button
                        type="button"
                        onClick={handleScrollToLatestPushes}
                        title="直接跳到底部看最新推文"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--bg-elevated)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)]"
                      >
                        <ArrowDownToLine className="h-3 w-3 text-[var(--accent-strong)]" />
                        <span>到底</span>
                      </button>
                    )}
                    {/* Live 15s Auto-Refresh Toggle */}
                    <button
                      type="button"
                      onClick={() => setLiveMode((v) => !v)}
                      title="開啟後每 15 秒自動更新最新推文（適合 Live 賽事／盤中閒聊）"
                      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold transition active:scale-95 ${
                        liveMode
                          ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Radio className={`h-3 w-3 ${liveMode ? 'animate-pulse text-rose-400' : ''}`} />
                      <span>{liveMode ? 'Live 追文中' : 'Live'}</span>
                    </button>
                  </div>
                </div>

                {/* Push Filter Chips */}
                <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                  {(
                    [
                      { id: 'all', label: `全部 ${article.stats.total}` },
                      { id: 'op', label: '原PO' },
                      { id: 'push', label: `推 ${article.stats.push}` },
                      { id: 'boo', label: `噓 ${article.stats.boo}` },
                      ...(mediaPushCount > 0
                        ? ([{ id: 'media', label: `有圖 ${mediaPushCount}` }] as const)
                        : []),
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setFilterUserId(null);
                        setPushFilter(chip.id);
                      }}
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[0.6875rem] font-medium transition ${
                        pushFilter === chip.id && !filterUserId
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}

                  {filterUserId && (
                    <button
                      type="button"
                      onClick={() => setFilterUserId(null)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/20 px-2.5 py-1 text-[0.6875rem] font-semibold text-sky-300"
                    >
                      ID: {filterUserId}
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  {hiddenBlockedPushCount > 0 && (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--bg-elevated)] px-2.5 py-1 text-[0.6875rem] text-[var(--text-muted)]">
                      已隱藏 {hiddenBlockedPushCount} 則黑名單推文
                    </span>
                  )}
                </div>

                {/* Memoized, Incrementally Rendered Push Items */}
                <div className="mt-3 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  {filteredPushes.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                      {article.pushes.length === 0
                        ? '目前尚無推文，來搶頭香吧！'
                        : '此篩選條件下沒有符合的推文'}
                    </div>
                  ) : (
                    <>
                      {renderedPushes.map((p, idx) => {
                        const prev = idx > 0 ? renderedPushes[idx - 1] : null;
                        const sameAsPrev = Boolean(prev && prev.userId === p.userId);
                        const isNew = newPushCount > 0 && p.floor > baselineFloor;
                        const isFirstNew =
                          isNew &&
                          pushFilter === 'all' &&
                          !filterUserId &&
                          (!prev || prev.floor <= baselineFloor);

                        return (
                          <PushRow
                            key={p.floor}
                            push={p}
                            sameAsPrev={sameAsPrev}
                            isFirstNew={isFirstNew}
                            newCount={newPushCount}
                            isNew={isNew}
                            fontSize={settings.fontSize}
                            autoLoadImages={settings.autoLoadImages}
                            onSelectUser={handleSelectPushUser}
                            onOpenLightbox={openLightboxByUrl}
                          />
                        );
                      })}

                      {visiblePushLimit < filteredPushes.length && (
                        <div ref={pushMoreSentinelRef} className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => setVisiblePushLimit((n) => n + PUSH_BATCH_STEP)}
                            className="rounded-xl bg-[var(--bg-elevated)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            載入更多推文（剩餘 {filteredPushes.length - visiblePushLimit} 則）
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
            </article>
          )}
        </div>

        {/* Mobile Floating Quick-Jump Pill Cluster (Jump to Pushes / Top + Direct to Bottom) */}
        {article && (
          <div
            className={`fixed right-3 z-20 flex items-center gap-1.5 transition-all sm:hidden ${
              pushFeedback
                ? 'bottom-[calc(env(safe-area-inset-bottom,0px)*0.45+112px)]'
                : 'bottom-[calc(env(safe-area-inset-bottom,0px)*0.45+64px)]'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (inPushZone) {
                  scrollEl?.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                  pushSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              aria-label={inPushZone ? '回到頂部' : '跳至推文區'}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-3 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-lg backdrop-blur-md transition active:scale-95"
            >
              {inPushZone ? (
                <>
                  <ArrowUp className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                  <span>頂部</span>
                </>
              ) : (
                <>
                  <ArrowDown className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                  <span>推文{article.stats.total > 0 ? ` (${article.stats.total})` : ''}</span>
                </>
              )}
            </button>

            {filteredPushes.length > 0 && (
              <button
                type="button"
                onClick={handleScrollToLatestPushes}
                aria-label="直接到底看最新推文"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-3 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-lg backdrop-blur-md transition active:scale-95"
              >
                <ArrowDownToLine className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                <span>最新</span>
              </button>
            )}
          </div>
        )}

        {/* Sticky Bottom Quick Push & Auto-Split Action Bar */}
        {article && (
          <div className="pb-safe-nav border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-3 pt-2 backdrop-blur-md">
            {pushFeedback && (
              <div
                className={`mb-2 flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                  pushFeedback.kind === 'ok'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-rose-500/15 text-rose-300'
                }`}
              >
                <span>{pushFeedback.text}</span>
                <button type="button" onClick={() => setPushFeedback(null)}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="mx-auto flex max-w-3xl items-center gap-2">
              {/* Desktop Quick Jump Utilities */}
              <div className="hidden shrink-0 items-center gap-1 sm:flex">
                <button
                  type="button"
                  onClick={() => scrollEl?.scrollTo({ top: 0, behavior: 'smooth' })}
                  title="回到頂部"
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => pushSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
                  title="跳至推文區 (g)"
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleScrollToLatestPushes}
                  title="跳至最底最新推文"
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                </button>
              </div>

              {/* Push Type Selector */}
              <div className="flex shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-xs font-bold">
                {(
                  [
                    { id: 'push', label: '推', activeCls: 'bg-emerald-500 text-[var(--accent-fg)]' },
                    { id: 'boo', label: '噓', activeCls: 'bg-rose-500 text-white' },
                    { id: 'arrow', label: '→', activeCls: 'bg-slate-500 text-white' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPushType(opt.id)}
                    className={`rounded-lg px-2 py-1.5 transition ${
                      pushType === opt.id
                        ? opt.activeCls
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Comment Input (with auto multi-line badge!) */}
              <form onSubmit={handlePushSubmit} className="flex min-w-0 flex-1 items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={pushText}
                    onChange={(e) => setPushText(e.target.value)}
                    placeholder={
                      bbs.isAuthenticated && bbs.username
                        ? `以 ${bbs.username} 推文...`
                        : '輸入推文...'
                    }
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2 pr-14 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
                  />
                  <span
                    className={`font-mono-num pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[0.625rem] ${
                      splitLineCount > 1
                        ? 'font-bold text-[var(--accent-strong)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {pushProgress
                      ? pushProgress
                      : splitLineCount > 1
                        ? `分 ${splitLineCount} 行`
                        : `${pushBytes}/${byteLimit}B`}
                  </span>
                </div>
                <button
                  type="submit"
                  aria-label="送出推文"
                  disabled={pushing || (bbs.isAuthenticated && !pushText.trim())}
                  className="flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110 disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{pushing ? '送出中' : '送出'}</span>
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Push User Action Bottom Sheet */}
      {article && pushUserSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setPushUserSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="pb-safe w-full max-w-md rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 pt-2.5 pb-4 shadow-2xl sm:rounded-2xl sm:border"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />

            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-base font-bold text-[var(--text-primary)]">
                    {pushUserSheet.userId}
                  </span>
                  {pushUserSheet.isOp && (
                    <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[0.625rem] font-bold text-[var(--accent-strong)]">
                      原PO
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.75rem] text-[var(--text-muted)]">
                  {pushUserStats && (
                    <span>
                      本篇 {pushUserStats.total} 則（推 {pushUserStats.push} · 噓 {pushUserStats.boo} · → {pushUserStats.arrow}）
                    </span>
                  )}
                  {pushUserSheet.ip && (
                    <span className="font-mono-num opacity-80">{pushUserSheet.ip}</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPushUserSheet(null)}
                aria-label="關閉 ID 選單"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-2.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  const next = filterUserId === pushUserSheet.userId ? null : pushUserSheet.userId;
                  setFilterUserId(next);
                  setPushUserSheet(null);
                  if (next) {
                    pushSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
                  }
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)]"
              >
                <MessageSquare className="h-4 w-4 text-sky-400" />
                {filterUserId === pushUserSheet.userId
                  ? '取消篩選，顯示本篇全部推文'
                  : '只看此 ID 在本篇的所有推文'}
              </button>

              <button
                type="button"
                onClick={() => {
                  const uid = pushUserSheet.userId;
                  setPushUserSheet(null);
                  onSearchInBoard(`author:${uid}`, article.board);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)]"
              >
                <Search className="h-4 w-4 text-[var(--accent-strong)]" />
                搜尋此作者在 {article.board} 板的文章
              </button>

              {onSendMailToUser && (
                <button
                  type="button"
                  onClick={() => {
                    const uid = pushUserSheet.userId;
                    setPushUserSheet(null);
                    onSendMailToUser(uid, `Re: ${article.title}`);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] hover:bg-[var(--bg-hover)]"
                >
                  <Mail className="h-4 w-4 text-emerald-400" />
                  寄站內信給 {pushUserSheet.userId}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const uid = pushUserSheet.userId;
                  if (isBlockedAuthor(uid)) {
                    removeBlockedAuthor(uid);
                  } else {
                    addBlockedAuthor(uid);
                    if (filterUserId === uid) setFilterUserId(null);
                  }
                  setPushUserSheet(null);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-rose-400 transition active:bg-rose-500/15 hover:bg-rose-500/10"
              >
                <Ban className="h-4 w-4" />
                {isBlockedAuthor(pushUserSheet.userId)
                  ? `將 ${pushUserSheet.userId} 移出黑名單`
                  : `封鎖 ${pushUserSheet.userId}（隱藏其文章與推文）`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Media Album Lightbox */}
      {article && lightboxIdx !== null && article.media.length > 0 && (
        <ImageLightbox
          media={article.media}
          initialIndex={lightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}
