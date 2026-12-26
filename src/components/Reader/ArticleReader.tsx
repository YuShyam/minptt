import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ban,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  RefreshCw,
  Send,
  User,
  X,
} from 'lucide-react';
import type { ArticleDetail, PushType, RichSegment } from '../../../shared/types';
import { getBig5ByteLength } from '../../../shared/aid';
import { useAppStore } from '../../store/useAppStore';
import { useBbsSession } from '../../hooks/useBbsSession';
import { pttBbsSession } from '../../bbs/session';
import { AutoImage, ImageLightbox, YouTubeCard } from './MediaWidgets';
import { usePullToRefresh, useSwipeBack } from '../../hooks/useMobileGestures';
import {
  PullToRefreshIndicator,
  SwipeBackEdgeBadge,
} from '../Layout/PullToRefreshIndicator';

type PushFilter = 'all' | 'op' | 'push' | 'boo' | 'media';

interface ArticleReaderProps {
  article: ArticleDetail | null;
  loading: boolean;
  error: string | null;
  showBackButton?: boolean;
  onBack?: () => void;
  onRefresh: () => void;
  onSearchInBoard: (query: string, board?: string) => void;
  onSelectBoard?: (board: string) => void;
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
      return 'text-[14px] leading-relaxed';
    case 'lg':
      return 'text-[17px] leading-[1.78]';
    case 'xl':
      return 'text-[19px] leading-[1.82]';
    default:
      return 'text-[15.5px] leading-[1.72]';
  }
}

export function ArticleReader({
  article,
  loading,
  error,
  showBackButton,
  onBack,
  onRefresh,
  onSearchInBoard,
  onSelectBoard,
  onOpenLogin,
}: ArticleReaderProps) {
  const [readerRootEl, setReaderRootEl] = useState<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const pushSectionRef = useRef<HTMLDivElement | null>(null);

  const [copiedAid, setCopiedAid] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [pushFilter, setPushFilter] = useState<PushFilter>('all');
  const [filterUserId, setFilterUserId] = useState<string | null>(null);
  const [floorJump, setFloorJump] = useState('');
  const [showAuthorMenu, setShowAuthorMenu] = useState(false);
  const [inPushZone, setInPushZone] = useState(false);

  // Pull-to-refresh inside article reader to fetch latest pushes
  const ptr = usePullToRefresh({
    target: scrollEl,
    onRefresh,
    refreshing: loading,
    enabled: Boolean(article) && lightboxIdx === null,
  });

  // Swipe right anywhere in mobile reader to return to article list
  const swipeBack = useSwipeBack({
    target: readerRootEl,
    onBack: () => onBack?.(),
    enabled: Boolean(showBackButton && onBack) && lightboxIdx === null,
    edgeOnly: false,
  });

  // Quick Push Composer state
  const [pushType, setPushType] = useState<PushType>('push');
  const [pushText, setPushText] = useState('');
  const [pushing, setPushing] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const {
    settings,
    isBookmarked,
    toggleBookmark,
    blockedAuthors,
    addBlockedAuthor,
  } = useAppStore();
  const bbs = useBbsSession();

  // Reset filters & scroll when switching articles
  useEffect(() => {
    setPushFilter('all');
    setFilterUserId(null);
    setFloorJump('');
    setShowAuthorMenu(false);
    setPushFeedback(null);
    setInPushZone(false);
    scrollEl?.scrollTo({ top: 0 });
  }, [article?.id, article?.board, scrollEl]);

  const blockedSet = useMemo(
    () => new Set(blockedAuthors.map((a) => a.toLowerCase())),
    [blockedAuthors],
  );

  const filteredPushes = useMemo(() => {
    if (!article) return [];
    return article.pushes.filter((p) => {
      if (blockedSet.has(p.userId.toLowerCase())) return false;
      if (filterUserId && p.userId !== filterUserId) return false;
      if (pushFilter === 'op') return p.isOp;
      if (pushFilter === 'push') return p.tag === '推';
      if (pushFilter === 'boo') return p.tag === '噓';
      if (pushFilter === 'media') return p.media.length > 0;
      return true;
    });
  }, [article, blockedSet, filterUserId, pushFilter]);

  const openLightboxByUrl = (url: string) => {
    if (!article) return;
    const idx = article.media.findIndex((m) => m.url === url);
    setLightboxIdx(idx >= 0 ? idx : 0);
  };

  const handleCopyAid = async () => {
    if (!article?.aid) return;
    try {
      await navigator.clipboard.writeText(`${article.aid} (${article.board})`);
      setCopiedAid(true);
      setTimeout(() => setCopiedAid(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleJumpToFloor = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(floorJump.trim(), 10);
    if (!Number.isFinite(num) || num <= 0) return;
    setPushFilter('all');
    setFilterUserId(null);
    setTimeout(() => {
      const el = document.getElementById(`minptt-floor-${num}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-2', 'ring-emerald-400/70');
        setTimeout(() => el.classList.remove('ring-2', 'ring-emerald-400/70'), 1800);
      }
    }, 60);
  };

  const handlePushSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!article) return;
    if (bbs.status !== 'logged_in') {
      onOpenLogin();
      return;
    }
    if (!article.aid) {
      setPushFeedback({ kind: 'err', text: '此文章無法換算 #AID，請改用終端機推文' });
      return;
    }
    const content = pushText.trim();
    if (!content) return;

    setPushing(true);
    setPushFeedback(null);
    try {
      await pttBbsSession.pushArticle(article.board, article.aid, pushType, content);
      setPushText('');
      setPushFeedback({ kind: 'ok', text: '推文送出成功！正在更新最新推文...' });
      setTimeout(() => {
        onRefresh();
      }, 900);
    } catch (err) {
      setPushFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : '推文失敗，可開啟終端機檢視狀態',
      });
    } finally {
      setPushing(false);
    }
  };

  const renderSegments = (segments: RichSegment[], compactImages = false) => {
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
            autoLoad={settings.autoLoadImages}
            onOpenLightbox={openLightboxByUrl}
            compact={compactImages}
          />
        );
      }
      if (seg.type === 'youtube') {
        return <YouTubeCard key={idx} videoId={seg.videoId} url={seg.url} />;
      }
      return null;
    });
  };

  // Empty Placeholder (Desktop / Tablet before picking an article)
  if (!article && !loading && !error) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--bg-app)] p-8 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-emerald-400 ring-1 ring-emerald-500/25">
          <MessageSquare className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-bold text-[var(--text-primary)]">選擇一篇文章開始閱讀</h2>
        <p className="mt-2 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
          MinPtt 專注純淨、零廣告的閱讀體驗。支援自動開圖、整篇相冊、只看原 PO、推文 ID 追蹤、同標題討論串與即時推文。
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2 text-[11px] text-[var(--text-muted)]">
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
  const byteLimit = 46;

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

      {/* Sticky Top Reader Bar */}
      <div className="pt-safe z-10 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-2.5 py-1.5 backdrop-blur-md sm:px-3 sm:py-2">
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
                  className="font-mono-num hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:inline-flex"
                >
                  {copiedAid ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {article.aid}
                </button>
              )}
              {/* Tap empty header bar space to jump to top (classic iOS habit) */}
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
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {article.cleanTitle && (
              <button
                type="button"
                onClick={() => onSearchInBoard(`thread:${article.cleanTitle}`, article.board)}
                title="搜尋同標題討論串"
                aria-label="搜尋同標題討論串"
                className="inline-flex h-9 items-center gap-1 rounded-xl bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)]"
              >
                <Layers className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
                <span className="hidden sm:inline">同標題串</span>
              </button>
            )}
            {article.media.length > 0 && (
              <button
                type="button"
                onClick={() => setLightboxIdx(0)}
                title="開啟本文＋推文完整相冊"
                aria-label="開啟相冊"
                className="inline-flex h-9 items-center gap-1 rounded-xl bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)]"
              >
                <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
                <span className="font-mono-num">{article.media.length}</span>
              </button>
            )}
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
            <a
              href={article.url}
              target="_blank"
              rel="noopener noreferrer"
              title="在 ptt.cc 開啟原文"
              aria-label="在 ptt.cc 開啟原文"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={onRefresh}
              title="重新整理推文"
              aria-label="重新整理推文"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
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
          <article className="mx-auto max-w-3xl px-4 pt-5 pb-10 sm:px-6">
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

                <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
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
                      {renderSegments(line.segments)}
                    </div>
                  );
                }
                if (line.isSignature) {
                  return (
                    <div
                      key={idx}
                      className="text-xs leading-relaxed text-[var(--text-muted)] opacity-85"
                    >
                      {renderSegments(line.segments)}
                    </div>
                  );
                }
                if (line.isQuote) {
                  return (
                    <div
                      key={idx}
                      className="border-l-2 border-emerald-500/40 pl-3 text-[0.94em] text-[var(--text-secondary)]"
                    >
                      {renderSegments(line.segments)}
                    </div>
                  );
                }
                return (
                  <div key={idx} className="min-h-[1.3em]">
                    {renderSegments(line.segments)}
                  </div>
                );
              })}
            </div>

            {article.truncatedWarning && (
              <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
                {article.truncatedWarning}
              </div>
            )}

            {/* Enhanced Push Section */}
            <section
              ref={pushSectionRef}
              id="minptt-pushes"
              className="mt-8 border-t border-[var(--border-strong)] pt-5"
            >
              {/* Stats & Filter Header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-[var(--text-primary)]">
                    推文討論
                  </h2>
                  <span className="font-mono-num rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-secondary)]">
                    {article.stats.total} 則
                  </span>
                  <div className="font-mono-num flex items-center gap-1.5 text-[11px]">
                    <span className="text-emerald-400">推 {article.stats.push}</span>
                    <span className="text-rose-400">噓 {article.stats.boo}</span>
                    <span className="text-[var(--text-muted)]">→ {article.stats.arrow}</span>
                  </div>
                </div>

                {/* Jump to Floor */}
                {article.pushes.length > 10 && (
                  <form onSubmit={handleJumpToFloor} className="flex items-center gap-1">
                    <input
                      type="number"
                      min={1}
                      max={article.pushes.length}
                      value={floorJump}
                      onChange={(e) => setFloorJump(e.target.value)}
                      placeholder="跳樓層"
                      className="font-mono-num w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-[11px]"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Go
                    </button>
                  </form>
                )}
              </div>

              {/* Push Filter Chips */}
              <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                {(
                  [
                    { id: 'all', label: `全部 ${article.stats.total}` },
                    { id: 'op', label: '原PO' },
                    { id: 'push', label: `推 ${article.stats.push}` },
                    { id: 'boo', label: `噓 ${article.stats.boo}` },
                    {
                      id: 'media',
                      label: `有圖 ${article.pushes.filter((p) => p.media.length > 0).length}`,
                    },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setFilterUserId(null);
                      setPushFilter(chip.id);
                    }}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      pushFilter === chip.id && !filterUserId
                        ? 'bg-[var(--accent)] text-slate-950'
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
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-300"
                  >
                    ID: {filterUserId}
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Push Items */}
              <div className="mt-3 divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                {filteredPushes.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                    {article.pushes.length === 0
                      ? '目前尚無推文，來搶頭香吧！'
                      : '此篩選條件下沒有符合的推文'}
                  </div>
                ) : (
                  filteredPushes.map((p, idx) => {
                    const prev = idx > 0 ? filteredPushes[idx - 1] : null;
                    const sameAsPrev = prev && prev.userId === p.userId;
                    const tagColor =
                      p.tag === '推'
                        ? 'text-emerald-400 bg-emerald-500/12'
                        : p.tag === '噓'
                          ? 'text-rose-400 bg-rose-500/12'
                          : 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]';

                    return (
                      <div
                        key={p.floor}
                        id={`minptt-floor-${p.floor}`}
                        className={`px-3.5 py-2.5 transition ${
                          p.isOp ? 'bg-emerald-500/[0.04]' : ''
                        } ${sameAsPrev ? 'border-t-0 pt-1.5' : ''}`}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold ${tagColor}`}
                          >
                            {p.tag}
                          </span>

                          <div
                            className={`min-w-0 flex-1 ${
                              sameAsPrev ? 'border-l-2 border-[var(--border-strong)] pl-2.5' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              <button
                                type="button"
                                onClick={() =>
                                  setFilterUserId((cur) => (cur === p.userId ? null : p.userId))
                                }
                                title="點擊只看此 ID 在本篇的所有推文"
                                className="font-semibold text-[var(--text-primary)] hover:text-[var(--accent-strong)] hover:underline"
                              >
                                {p.userId}
                              </button>
                              {p.isOp && (
                                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.2 text-[10px] font-bold text-[var(--accent-strong)]">
                                  原PO
                                </span>
                              )}
                              <span className="font-mono-num ml-auto text-[10.5px] text-[var(--text-muted)]">
                                {p.ipDatetime}
                              </span>
                              <span className="font-mono-num text-[10.5px] font-medium text-[var(--text-muted)]">
                                {p.floor}F
                              </span>
                            </div>

                            <div
                              className={`mt-1 break-words text-[var(--text-primary)] ${
                                settings.fontSize === 'xl'
                                  ? 'text-[16px]'
                                  : settings.fontSize === 'lg'
                                    ? 'text-[15px]'
                                    : 'text-[14px]'
                              }`}
                            >
                              {renderSegments(p.segments, true)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </article>
        )}
      </div>

      {/* Mobile Floating Quick-Jump Pill (Jump to Pushes / Back to Top) */}
      {article && (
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
          className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom,0px)*0.45+62px)] z-20 inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-3 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-lg backdrop-blur-md transition active:scale-95 sm:hidden"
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
      )}

      {/* Sticky Bottom Quick Push & JPTT-style Action Bar */}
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
            {/* Quick Jump Utilities */}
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
            </div>

            {/* Push Type Selector */}
            <div className="flex shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-xs font-bold">
              {(
                [
                  { id: 'push', label: '推', activeCls: 'bg-emerald-500 text-slate-950' },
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

            {/* Comment Input */}
            <form onSubmit={handlePushSubmit} className="flex min-w-0 flex-1 items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={pushText}
                  onChange={(e) => setPushText(e.target.value)}
                  onFocus={() => {
                    if (bbs.status !== 'logged_in') {
                      // Allow typing preview, prompt login on submit
                    }
                  }}
                  placeholder={
                    bbs.status === 'logged_in'
                      ? `以 ${bbs.username} 推文...`
                      : '輸入推文...'
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] py-2 pr-12 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
                />
                <span
                  className={`font-mono-num pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] ${
                    pushBytes > byteLimit ? 'font-bold text-rose-400' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {pushBytes}/{byteLimit}B
                </span>
              </div>
              <button
                type="submit"
                aria-label="送出推文"
                disabled={pushing || (bbs.status === 'logged_in' && !pushText.trim())}
                className="flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 text-xs font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{pushing ? '送出中' : '送出'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      </div>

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
