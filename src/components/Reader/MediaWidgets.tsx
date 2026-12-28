import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Play,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaItem } from '../../../shared/types';
import { isPreviewableUrl, type LinkPreviewData } from '../../../shared/linkPreview';
import {
  getImageFallbackCandidates,
  upgradeKnownHttpsImageUrl,
} from '../../../shared/pttParserCore';
import { fetchLinkPreview, getCachedLinkPreview } from '../../api/linkPreview';
import { openExternalUrl } from '../../native/pttNative';
import {
  SHEET_DISMISS_OUT_MS,
  SHEET_SNAP_BACK_MS,
  SHEET_SNAP_EASING,
  computeRecentVelocity,
  computeSheetBackdropOpacity,
  shouldDismissSheet,
  type VelocitySample,
} from '../../hooks/useSheetSwipeDismiss';

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface ScrollAnchorContextValue {
  getScrollEl: () => HTMLDivElement | null;
  isUserInteracting: () => boolean;
}

export const ScrollAnchorContext = createContext<ScrollAnchorContextValue | null>(null);

function measureElementHeight(el: HTMLElement | null): number {
  if (!el) return 0;
  if (el.offsetHeight > 0) return el.offsetHeight;
  const rectH = el.getBoundingClientRect().height;
  return Number.isFinite(rectH) && rectH > 0 ? rectH : 0;
}

/**
 * Timeout-free above-viewport scroll compensation for media/preview cards:
 * when a card sitting strictly above the scroll container's top edge changes height
 * (e.g., image finishes decoding or link preview expands from 0px -> ~240px),
 * synchronously adjusts `scrollTop += delta` before paint — unless the user is
 * currently interacting (touch/pointer/wheel or within cooldown), in which case
 * we NEVER touch `scrollTop`.
 */
function useAboveViewportScrollAnchor(anchorKey: string) {
  const scrollAnchor = useContext(ScrollAnchorContext);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const hasMeasuredRef = useRef(false);
  const prevHeightRef = useRef(0);
  const lastKeyRef = useRef(anchorKey);

  if (lastKeyRef.current !== anchorKey) {
    lastKeyRef.current = anchorKey;
    hasMeasuredRef.current = false;
    prevHeightRef.current = 0;
  }

  const compensateHeightChange = useCallback(() => {
    const el = wrapperRef.current;
    const nextHeight = measureElementHeight(el);
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      prevHeightRef.current = nextHeight;
      return;
    }
    const prevHeight = prevHeightRef.current;
    const delta = nextHeight - prevHeight;
    prevHeightRef.current = nextHeight;
    if (!el || delta === 0 || !scrollAnchor) return;
    if (scrollAnchor.isUserInteracting()) return;
    const scroller = scrollAnchor.getScrollEl();
    if (!scroller || scroller.scrollTop <= 0) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const wrapperRect = el.getBoundingClientRect();
    if (wrapperRect.bottom - delta <= scrollerRect.top + 8) {
      scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    }
  }, [scrollAnchor]);

  return { wrapperRef, compensateHeightChange };
}

/**
 * Defense-in-depth URL validator for `<a href>` / `<img src>` attributes:
 * allows only `http:` or `https:` URLs so crafted schemes (`javascript:`, `data:`, etc.)
 * can never be rendered into raw anchor/image attributes.
 */
export function safeHttpUrl(raw: string | null | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // invalid URL
  }
  return undefined;
}

export function isValidYouTubeVideoId(videoId: string | null | undefined): boolean {
  return typeof videoId === 'string' && YOUTUBE_VIDEO_ID_RE.test(videoId);
}

interface AutoImageProps {
  url: string;
  originalUrl: string;
  autoLoad: boolean;
  onOpenLightbox: (url: string) => void;
  compact?: boolean;
}

export function AutoImage({
  url,
  originalUrl,
  autoLoad,
  onOpenLightbox,
  compact = false,
}: AutoImageProps) {
  const [expanded, setExpanded] = useState(autoLoad);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const { wrapperRef, compensateHeightChange } = useAboveViewportScrollAnchor(
    `${url}|${originalUrl}`,
  );
  const setWrapperEl = useCallback(
    (node: HTMLElement | null) => {
      wrapperRef.current = node;
    },
    [wrapperRef],
  );

  const candidates = useMemo(
    () => getImageFallbackCandidates(url, originalUrl),
    [url, originalUrl],
  );
  const activeImgUrl = !failed && candidateIdx < candidates.length ? candidates[candidateIdx] : undefined;
  const safeOriginalUrl = safeHttpUrl(originalUrl);

  useEffect(() => {
    setExpanded(autoLoad);
    setCandidateIdx(0);
    setFailed(false);
    setLoaded(false);
  }, [autoLoad, url, originalUrl]);

  useLayoutEffect(() => {
    if (
      expanded &&
      !failed &&
      activeImgUrl &&
      imgRef.current?.complete &&
      imgRef.current.naturalWidth > 0
    ) {
      setLoaded(true);
    }
  }, [expanded, failed, activeImgUrl]);

  useLayoutEffect(() => {
    compensateHeightChange();
  }, [expanded, failed, loaded, activeImgUrl, compensateHeightChange]);

  if (failed || !activeImgUrl) {
    if (!safeOriginalUrl) {
      return (
        <span
          ref={setWrapperEl}
          className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-muted)]"
        >
          <span className="truncate">{originalUrl}</span>
        </span>
      );
    }
    return (
      <a
        ref={setWrapperEl}
        href={safeOriginalUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          void openExternalUrl(safeOriginalUrl);
        }}
        className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-sky-400 hover:underline"
      >
        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{originalUrl}</span>
      </a>
    );
  }

  if (!expanded) {
    return (
      <button
        ref={setWrapperEl}
        type="button"
        onClick={() => setExpanded(true)}
        className="my-1 inline-flex min-h-[2.25rem] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
      >
        <ImageIcon className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
        點擊展開圖片
      </button>
    );
  }

  return (
    <div ref={setWrapperEl} className={`my-2 ${compact ? 'max-w-sm' : 'max-w-full'}`}>
      <button
        type="button"
        onClick={() => onOpenLightbox(activeImgUrl)}
        className={`group relative block overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-left ${
          !loaded
            ? compact
              ? 'min-h-[8rem] w-60 max-w-full'
              : 'min-h-[10rem] w-72 max-w-full'
            : ''
        }`}
      >
        {!loaded && (
          <div
            aria-hidden="true"
            className="absolute inset-0 flex animate-pulse items-center justify-center bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)]"
          >
            載入圖片中…
          </div>
        )}
        <img
          ref={imgRef}
          src={activeImgUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => {
            compensateHeightChange();
            setLoaded(true);
          }}
          onError={() => {
            if (candidateIdx + 1 < candidates.length) {
              setLoaded(false);
              setCandidateIdx((prev) => prev + 1);
            } else {
              setFailed(true);
            }
          }}
          className={`block h-auto object-contain transition-opacity duration-200 group-hover:brightness-105 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${compact ? 'max-h-56 max-w-full' : 'max-h-[520px] max-w-full'}`}
        />
      </button>
    </div>
  );
}

export function YouTubeCard({ videoId, url }: { videoId: string; url: string }) {
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);
  const validVideoId = isValidYouTubeVideoId(videoId);
  const safeUrl = safeHttpUrl(url);
  const playing = validVideoId && playingVideoId === videoId;

  if (!validVideoId) {
    if (!safeUrl) {
      return (
        <span className="my-1 inline-flex max-w-full items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-muted)]">
          <span className="truncate">{url}</span>
        </span>
      );
    }
    return (
      <a
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          void openExternalUrl(safeUrl);
        }}
        className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-sky-400 hover:underline"
      >
        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{url}</span>
      </a>
    );
  }

  if (playing) {
    return (
      <div className="my-2.5 aspect-video w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black">
        <iframe
          src={`https://www.youtube.com/embed/${videoId}?autoplay=1`}
          title="YouTube video"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          className="h-full w-full border-0"
        />
      </div>
    );
  }

  return (
    <div className="my-2.5 max-w-md overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
      <button
        type="button"
        onClick={() => setPlayingVideoId(videoId)}
        className="group relative block aspect-video w-full overflow-hidden bg-black"
      >
        <img
          src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
          alt="YouTube thumbnail"
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover opacity-85 transition group-hover:scale-105 group-hover:opacity-100"
        />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-600/95 text-white shadow-lg transition group-hover:scale-110">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </div>
        </div>
      </button>
      <div className="flex items-center justify-between px-3 py-2 text-xs">
        <span className="truncate text-[var(--text-secondary)]">YouTube 影片 · {videoId}</span>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void openExternalUrl(safeUrl);
            }}
            className="ml-2 inline-flex min-h-[2rem] shrink-0 items-center rounded-md px-2 text-sky-400 hover:underline"
          >
            另開
          </a>
        )}
      </div>
    </div>
  );
}

export interface LinkPreviewCardProps {
  url: string;
  autoLoad: boolean;
  compact?: boolean;
}

export function LinkPreviewCard({
  url,
  autoLoad,
  compact = false,
}: LinkPreviewCardProps) {
  const safeTargetUrl = safeHttpUrl(url);
  const eligible = Boolean(autoLoad && safeTargetUrl && isPreviewableUrl(url));

  const [previewState, setPreviewState] = useState<{
    url: string;
    data: LinkPreviewData | null | undefined;
  }>(() => ({
    url,
    data: eligible ? getCachedLinkPreview(url) : undefined,
  }));
  const [imgFallback, setImgFallback] = useState<{ src: string; idx: number }>({
    src: '',
    idx: 0,
  });
  const [loadedImgUrl, setLoadedImgUrl] = useState('');
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const { wrapperRef, compensateHeightChange } = useAboveViewportScrollAnchor(url);
  const setSentinelEl = useCallback(
    (node: HTMLDivElement | null) => {
      sentinelRef.current = node;
      wrapperRef.current = node;
    },
    [wrapperRef],
  );
  const setCardEl = useCallback(
    (node: HTMLAnchorElement | null) => {
      wrapperRef.current = node;
    },
    [wrapperRef],
  );

  const cachedSync = eligible ? getCachedLinkPreview(url) : undefined;
  const preview =
    previewState.url === url && previewState.data !== undefined
      ? previewState.data
      : cachedSync;

  const previewImgKey = preview?.image ?? '';
  const imgCandidates = useMemo(() => {
    if (!previewImgKey) return [];
    return getImageFallbackCandidates(upgradeKnownHttpsImageUrl(previewImgKey));
  }, [previewImgKey]);

  useEffect(() => {
    if (!eligible) return;

    const cached = getCachedLinkPreview(url);
    if (cached !== undefined) {
      setPreviewState((prev) =>
        prev.url === url && prev.data === cached ? prev : { url, data: cached },
      );
      return;
    }

    let cancelled = false;
    let started = false;
    const controller = new AbortController();
    let observer: IntersectionObserver | null = null;

    const startFetch = () => {
      if (started || cancelled) return;
      started = true;
      observer?.disconnect();
      observer = null;
      void fetchLinkPreview(url, controller.signal)
        .then((result) => {
          if (cancelled) return;
          setPreviewState({ url, data: result ?? null });
        })
        .catch(() => {
          if (cancelled) return;
          setPreviewState({ url, data: null });
        });
    };

    const sentinel = sentinelRef.current;
    if (typeof IntersectionObserver !== 'undefined' && sentinel) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            startFetch();
          }
        },
        { rootMargin: '240px' },
      );
      observer.observe(sentinel);
    } else {
      startFetch();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      controller.abort();
    };
  }, [url, eligible]);

  const activeImgIdx = imgFallback.src === previewImgKey ? imgFallback.idx : 0;
  const activeImgUrl =
    activeImgIdx < imgCandidates.length ? imgCandidates[activeImgIdx] : undefined;
  const showImage = Boolean(activeImgUrl);

  useLayoutEffect(() => {
    compensateHeightChange();
  }, [eligible, preview, showImage, activeImgUrl, loadedImgUrl, compensateHeightChange]);

  if (!eligible || !safeTargetUrl) {
    return null;
  }

  if (preview === undefined) {
    return <div ref={setSentinelEl} aria-hidden="true" className="h-0 w-full overflow-hidden" />;
  }

  if (!preview) {
    return null;
  }

  const hasContent = Boolean(preview.title || preview.description || showImage);
  if (!hasContent) {
    return null;
  }

  return (
    <a
      ref={setCardEl}
      href={safeTargetUrl}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="link-preview-card"
      onClick={(e) => {
        e.preventDefault();
        void openExternalUrl(safeTargetUrl);
      }}
      className={`my-2.5 block w-full ${
        compact ? 'max-w-sm' : 'max-w-xl'
      } overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 text-left whitespace-normal no-underline transition hover:border-[var(--accent)]/60`}
    >
      {showImage && activeImgUrl && (
        <div
          className={`aspect-[1.91/1] ${
            compact ? 'max-h-40' : 'max-h-52'
          } w-full overflow-hidden border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]`}
        >
          <img
            src={activeImgUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onLoad={() => {
              compensateHeightChange();
              setLoadedImgUrl(activeImgUrl);
            }}
            onError={() =>
              setImgFallback({
                src: previewImgKey,
                idx: activeImgIdx + 1,
              })
            }
            className="h-full w-full object-cover"
          />
        </div>
      )}
      <div className={compact ? 'px-3 py-2.5' : 'px-3.5 py-3'}>
        {preview.title && (
          <div className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--text-primary)]">
            {preview.title}
          </div>
        )}
        {preview.description && (
          <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            {preview.description}
          </div>
        )}
        <div
          className={`${
            preview.title || preview.description ? 'mt-1.5' : ''
          } flex items-center gap-1.5 text-xs text-[var(--text-muted)]`}
        >
          <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{preview.url || safeTargetUrl}</span>
        </div>
      </div>
    </a>
  );
}

function LightboxThumbImage({ url, originalUrl }: { url: string; originalUrl: string }) {
  const candidates = useMemo(
    () => getImageFallbackCandidates(url, originalUrl),
    [url, originalUrl],
  );
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [url, originalUrl]);

  const activeUrl = idx < candidates.length ? candidates[idx] : undefined;
  if (!activeUrl) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white/10 text-slate-400">
        <ImageIcon className="h-4 w-4" />
      </div>
    );
  }

  return (
    <img
      src={activeUrl}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setIdx((prev) => prev + 1)}
      className="h-full w-full object-cover"
    />
  );
}

interface ImageLightboxProps {
  media: MediaItem[];
  initialIndex: number;
  onClose: () => void;
}

export function ImageLightbox({ media, initialIndex, onClose }: ImageLightboxProps) {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, media.length - 1)));
  const [zoomed, setZoomed] = useState(false);
  const [zoomWidth, setZoomWidth] = useState<number | null>(null);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSnappingBack, setIsSnappingBack] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const suppressClickUntilRef = useRef(0);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDismissingRef = useRef(false);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const closeImmediately = useCallback(() => {
    clearDismissTimer();
    isDismissingRef.current = false;
    setIsDismissing(false);
    setDragOffset({ x: 0, y: 0 });
    onCloseRef.current();
  }, [clearDismissTimer]);

  useEffect(
    () => () => {
      clearDismissTimer();
      isDismissingRef.current = false;
    },
    [clearDismissTimer],
  );

  const safeIndex = media.length > 0 ? Math.max(0, Math.min(index, media.length - 1)) : 0;
  const current = media[safeIndex];
  const currentCandidates = useMemo(
    () => (current ? getImageFallbackCandidates(current.url, current.originalUrl) : []),
    [current?.url, current?.originalUrl],
  );

  useEffect(() => {
    if (media.length === 0) {
      closeImmediately();
      return;
    }
    setIndex((prev) => {
      const clamped = Math.max(0, Math.min(prev, media.length - 1));
      return clamped === prev ? prev : clamped;
    });
  }, [media.length, closeImmediately]);

  useEffect(() => {
    setCandidateIdx(0);
    setImgFailed(false);
    const activeThumb = thumbRefs.current[safeIndex];
    if (activeThumb && typeof activeThumb.scrollIntoView === 'function') {
      activeThumb.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [safeIndex, current?.url, current?.originalUrl]);

  const resetZoom = useCallback(() => {
    setZoomed(false);
    setZoomWidth(null);
  }, []);

  const toggleZoom = useCallback((fromImageClick = false) => {
    if (isDismissingRef.current) return;
    if (fromImageClick && Date.now() < suppressClickUntilRef.current) return;
    if (imgFailed) return;
    if (zoomed) {
      resetZoom();
      return;
    }
    const img = imgRef.current;
    if (img) {
      const rect = img.getBoundingClientRect();
      const baseW = rect.width;
      const naturalW = img.naturalWidth;
      if (baseW > 0) {
        const targetW = Math.round(
          Math.max(baseW * 1.75, Math.min(naturalW || baseW * 1.75, baseW * 2.5)),
        );
        setZoomWidth(targetW);
      } else {
        setZoomWidth(null);
      }
    }
    setDragOffset({ x: 0, y: 0 });
    setZoomed(true);
  }, [zoomed, imgFailed, resetZoom]);

  const goPrev = useCallback(() => {
    if (isDismissingRef.current || media.length === 0) return;
    resetZoom();
    setIndex((i) => (i - 1 + media.length) % media.length);
  }, [media.length, resetZoom]);

  const goNext = useCallback(() => {
    if (isDismissingRef.current || media.length === 0) return;
    resetZoom();
    setIndex((i) => (i + 1) % media.length);
  }, [media.length, resetZoom]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeImmediately();
      else if (e.key === 'ArrowRight' && media.length > 1) {
        goNext();
      } else if (e.key === 'ArrowLeft' && media.length > 1) {
        goPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media.length, goNext, goPrev, closeImmediately]);

  // Native non-passive touch + mouse swipe-down-to-close (and horizontal album swipe) when zoom <= 1
  useEffect(() => {
    if (!stageEl || zoomed) {
      if (!isDismissingRef.current) {
        setDragOffset({ x: 0, y: 0 });
      }
      setIsDragging(false);
      setIsSnappingBack(false);
      return;
    }

    let mode: 'idle' | 'touch' | 'mouse' = 'idle';
    let axis: 'none' | 'x' | 'y' = 'none';
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let lastDy = 0;
    let samplesY: VelocitySample[] = [];
    let samplesX: VelocitySample[] = [];
    let lastTouchTime = 0;
    let snapBackTimer: ReturnType<typeof setTimeout> | null = null;
    let mouseCleanup: (() => void) | null = null;

    const clearTimers = () => {
      if (snapBackTimer !== null) {
        clearTimeout(snapBackTimer);
        snapBackTimer = null;
      }
    };

    const detachMouse = () => {
      if (mouseCleanup) {
        mouseCleanup();
        mouseCleanup = null;
      }
    };

    const resetSession = () => {
      mode = 'idle';
      axis = 'none';
      lastDx = 0;
      lastDy = 0;
      samplesY = [];
      samplesX = [];
      detachMouse();
    };

    const triggerSnapBack = () => {
      if (snapBackTimer !== null) clearTimeout(snapBackTimer);
      setIsSnappingBack(true);
      snapBackTimer = setTimeout(() => {
        snapBackTimer = null;
        setIsSnappingBack(false);
      }, SHEET_SNAP_BACK_MS);
    };

    const reducedMotion = () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const finishGesture = (cancelled: boolean) => {
      const finalAxis = axis;
      const finalDx = lastDx;
      const finalDy = lastDy;
      const now = Date.now();
      const velY = cancelled ? 0 : computeRecentVelocity(samplesY, now);
      const velX = cancelled ? 0 : computeRecentVelocity(samplesX, now);
      resetSession();

      if (finalAxis === 'none' || isDismissingRef.current) return;

      suppressClickUntilRef.current = now + 350;

      if (!cancelled && finalAxis === 'y' && shouldDismissSheet(finalDy, velY)) {
        isDismissingRef.current = true;
        setIsDragging(false);
        setIsSnappingBack(false);
        const dur = reducedMotion() ? 0 : SHEET_DISMISS_OUT_MS;
        if (dur <= 0) {
          closeImmediately();
          return;
        }
        setIsDismissing(true);
        setDragOffset({ x: 0, y: Math.max(finalDy + 120, 220) });
        clearDismissTimer();
        dismissTimerRef.current = setTimeout(() => {
          dismissTimerRef.current = null;
          isDismissingRef.current = false;
          setIsDismissing(false);
          setDragOffset({ x: 0, y: 0 });
          onCloseRef.current();
        }, dur);
        return;
      }

      if (!cancelled && finalAxis === 'x' && media.length > 1) {
        const fastLeft = finalDx <= -28 && velX <= -0.4;
        const fastRight = finalDx >= 28 && velX >= 0.4;
        setIsDragging(false);
        setDragOffset({ x: 0, y: 0 });
        if (finalDx <= -54 || fastLeft) {
          goNext();
          return;
        }
        if (finalDx >= 54 || fastRight) {
          goPrev();
          return;
        }
        triggerSnapBack();
        return;
      }

      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      if (finalDx !== 0 || finalDy !== 0) {
        triggerSnapBack();
      }
    };

    const handleMove = (clientX: number, clientY: number, ev: Event) => {
      const dx = clientX - startX;
      const dy = clientY - startY;

      if (axis === 'none') {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          if (media.length <= 1) {
            resetSession();
            return;
          }
          axis = 'x';
        } else if (dy > 0) {
          axis = 'y';
        } else {
          resetSession();
          return;
        }
        setIsDragging(true);
      }

      if (ev.cancelable) ev.preventDefault();
      const now = Date.now();

      if (axis === 'x') {
        const clampedX = Math.max(-200, Math.min(200, Math.round(dx)));
        lastDx = clampedX;
        samplesX.push({ y: clientX, t: now });
        if (samplesX.length > 10) samplesX.shift();
        setDragOffset({ x: clampedX, y: 0 });
      } else {
        const clampedY = Math.max(0, Math.round(dy));
        lastDy = clampedY;
        samplesY.push({ y: clientY, t: now });
        if (samplesY.length > 10) samplesY.shift();
        setDragOffset({ x: 0, y: clampedY });
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      lastTouchTime = Date.now();
      if (isDismissingRef.current) return;
      if (e.touches.length !== 1) {
        if (mode === 'touch' && axis !== 'none') finishGesture(true);
        else resetSession();
        return;
      }
      if (snapBackTimer !== null) {
        clearTimeout(snapBackTimer);
        snapBackTimer = null;
        setIsSnappingBack(false);
      }
      const touch = e.touches[0];
      mode = 'touch';
      axis = 'none';
      startX = touch.clientX;
      startY = touch.clientY;
      lastDx = 0;
      lastDy = 0;
      samplesY = [{ y: touch.clientY, t: Date.now() }];
      samplesX = [{ y: touch.clientX, t: Date.now() }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (mode !== 'touch' || isDismissingRef.current) return;
      if (e.touches.length !== 1) {
        if (axis !== 'none') finishGesture(true);
        else resetSession();
        return;
      }
      handleMove(e.touches[0].clientX, e.touches[0].clientY, e);
    };

    const onTouchEnd = () => {
      lastTouchTime = Date.now();
      if (mode !== 'touch') return;
      finishGesture(false);
    };

    const onTouchCancel = () => {
      lastTouchTime = Date.now();
      if (mode !== 'touch') return;
      finishGesture(true);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (isDismissingRef.current || e.button !== 0) return;
      if (Date.now() - lastTouchTime < 600) return;
      if (e.target instanceof Element && e.target.closest('button, a')) return;

      if (snapBackTimer !== null) {
        clearTimeout(snapBackTimer);
        snapBackTimer = null;
        setIsSnappingBack(false);
      }

      mode = 'mouse';
      axis = 'none';
      startX = e.clientX;
      startY = e.clientY;
      lastDx = 0;
      lastDy = 0;
      samplesY = [{ y: e.clientY, t: Date.now() }];
      samplesX = [{ y: e.clientX, t: Date.now() }];

      const onWinMove = (mv: MouseEvent) => {
        if (mode !== 'mouse' || isDismissingRef.current) return;
        handleMove(mv.clientX, mv.clientY, mv);
      };
      const onWinUp = () => {
        if (mode !== 'mouse') return;
        finishGesture(false);
      };
      const onWinBlur = () => {
        if (mode !== 'mouse') return;
        finishGesture(true);
      };

      window.addEventListener('mousemove', onWinMove, { passive: false });
      window.addEventListener('mouseup', onWinUp);
      window.addEventListener('blur', onWinBlur);
      mouseCleanup = () => {
        window.removeEventListener('mousemove', onWinMove);
        window.removeEventListener('mouseup', onWinUp);
        window.removeEventListener('blur', onWinBlur);
      };
    };

    stageEl.addEventListener('touchstart', onTouchStart, { passive: true });
    stageEl.addEventListener('touchmove', onTouchMove, { passive: false });
    stageEl.addEventListener('touchend', onTouchEnd, { passive: true });
    stageEl.addEventListener('touchcancel', onTouchCancel, { passive: true });
    stageEl.addEventListener('mousedown', onMouseDown);

    return () => {
      stageEl.removeEventListener('touchstart', onTouchStart);
      stageEl.removeEventListener('touchmove', onTouchMove);
      stageEl.removeEventListener('touchend', onTouchEnd);
      stageEl.removeEventListener('touchcancel', onTouchCancel);
      stageEl.removeEventListener('mousedown', onMouseDown);
      clearTimers();
      resetSession();
    };
  }, [stageEl, zoomed, media.length, goNext, goPrev, clearDismissTimer, closeImmediately]);

  if (!current) return null;

  const activeCurrentUrl =
    !imgFailed && candidateIdx < currentCandidates.length
      ? currentCandidates[candidateIdx]
      : undefined;
  const safeCurrentOriginalUrl = safeHttpUrl(current.originalUrl);
  const effectiveImgFailed = imgFailed || !activeCurrentUrl;

  const refHeight = typeof window !== 'undefined' ? Math.max(360, window.innerHeight * 0.6) : 480;
  const backdropOpacity = isDismissing
    ? 0
    : isDragging && dragOffset.y > 0
      ? computeSheetBackdropOpacity(dragOffset.y, refHeight)
      : 1;

  return (
    <div
      data-surface="dark"
      className="fixed inset-0 z-50 flex flex-col text-white"
      role="dialog"
      aria-modal="true"
      aria-label="圖片檢視器"
    >
      <div
        aria-hidden="true"
        style={{
          opacity: backdropOpacity,
          transition: isDragging
            ? 'none'
            : isDismissing
              ? `opacity ${SHEET_DISMISS_OUT_MS}ms ease-out`
              : `opacity ${SHEET_SNAP_BACK_MS}ms ease-out`,
        }}
        className="pointer-events-none absolute inset-0 bg-black/95 backdrop-blur-sm"
      />

      {/* Top Bar */}
      <div
        style={{
          opacity: isDismissing ? 0 : dragOffset.y > 0 ? Math.max(0, 1 - dragOffset.y / 140) : 1,
          transition: isDragging ? 'none' : 'opacity 160ms ease-out',
        }}
        className="relative z-10 flex shrink-0 items-center justify-between border-b border-white/10 px-4 pt-[calc(env(safe-area-inset-top,0px)+0.625rem)] pb-2.5"
      >
        <div className="flex min-w-0 items-center pr-2 text-xs">
          <span className="font-mono-num shrink-0 font-bold text-emerald-400">
            {safeIndex + 1} / {media.length}
          </span>
          <span className="ml-2 truncate text-slate-300">
            {current.source === 'body'
              ? `內文圖片${current.author ? ` · ${current.author}` : ''}`
              : `${current.floor}F 推文圖片 · ${current.author || ''}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={effectiveImgFailed || isDismissing}
            onClick={() => toggleZoom(false)}
            aria-label={zoomed ? '縮小圖片' : '放大圖片'}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 transition active:scale-95 hover:bg-white/20 disabled:opacity-40"
            title={zoomed ? '縮小' : '放大'}
          >
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
          </button>
          {safeCurrentOriginalUrl && (
            <a
              href={safeCurrentOriginalUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                if (isDismissingRef.current) return;
                void openExternalUrl(safeCurrentOriginalUrl);
              }}
              aria-label="開啟原圖"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 transition active:scale-95 hover:bg-white/20"
              title="開啟原圖"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <button
            type="button"
            onClick={closeImmediately}
            aria-label="關閉圖片檢視器"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 transition active:scale-95 hover:bg-white/20"
            title="關閉 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Image Stage (supports swipe left/right between photos & swipe down to close) */}
      <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
        {media.length > 1 && (
          <button
            type="button"
            disabled={isDismissing}
            onClick={goPrev}
            aria-label="上一張圖片"
            style={{
              opacity: isDismissing ? 0 : dragOffset.y > 0 ? Math.max(0, 1 - dragOffset.y / 140) : 1,
              pointerEvents: isDismissing ? 'none' : undefined,
              transition: isDragging ? 'none' : 'opacity 160ms ease-out',
            }}
            className="absolute left-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <div
          ref={setStageEl}
          data-testid="lightbox-stage"
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              !zoomed &&
              !isDismissingRef.current &&
              Date.now() >= suppressClickUntilRef.current
            ) {
              closeImmediately();
            }
          }}
          style={{ touchAction: zoomed ? 'pan-x pan-y' : 'pinch-zoom' }}
          className="flex h-full w-full overflow-auto overscroll-contain p-4"
        >
          {effectiveImgFailed ? (
            <div className="m-auto flex max-w-xs flex-col items-center gap-3 rounded-2xl border border-white/15 bg-white/5 px-6 py-5 text-center">
              <ImageIcon className="h-8 w-8 text-slate-400" />
              <p className="text-sm font-semibold text-white">圖片無法載入</p>
              {safeCurrentOriginalUrl && (
                <a
                  href={safeCurrentOriginalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    if (isDismissingRef.current) return;
                    void openExternalUrl(safeCurrentOriginalUrl);
                  }}
                  className="inline-flex min-h-[2.25rem] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition active:scale-95 hover:brightness-110"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  開啟原圖
                </a>
              )}
            </div>
          ) : (
            <img
              ref={imgRef}
              src={activeCurrentUrl}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
              onClick={() => toggleZoom(true)}
              onError={() => {
                if (candidateIdx + 1 < currentCandidates.length) {
                  setCandidateIdx((prev) => prev + 1);
                } else {
                  resetZoom();
                  setImgFailed(true);
                }
              }}
              style={{
                ...(zoomed && zoomWidth
                  ? { width: `${zoomWidth}px`, height: 'auto' }
                  : undefined),
                ...(isDragging || isSnappingBack || isDismissing
                  ? {
                      transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
                      opacity: isDismissing
                        ? 0
                        : dragOffset.y > 0
                          ? Math.max(0.45, 1 - dragOffset.y / 320)
                          : 1,
                      transition: isDragging
                        ? 'none'
                        : isDismissing
                          ? `transform ${SHEET_DISMISS_OUT_MS}ms ${SHEET_SNAP_EASING}, opacity ${SHEET_DISMISS_OUT_MS}ms ease-out`
                          : `transform ${SHEET_SNAP_BACK_MS}ms ${SHEET_SNAP_EASING}, opacity ${SHEET_SNAP_BACK_MS}ms ease-out`,
                      willChange: 'transform',
                    }
                  : undefined),
              }}
              className={`m-auto shrink-0 select-none rounded-lg ${
                zoomed
                  ? `max-h-none max-w-none cursor-zoom-out ${zoomWidth ? '' : 'w-[150%] h-auto'}`
                  : 'max-h-[82dvh] max-w-full cursor-zoom-in object-contain'
              }`}
            />
          )}
        </div>

        {media.length > 1 && (
          <button
            type="button"
            disabled={isDismissing}
            onClick={goNext}
            aria-label="下一張圖片"
            style={{
              opacity: isDismissing ? 0 : dragOffset.y > 0 ? Math.max(0, 1 - dragOffset.y / 140) : 1,
              pointerEvents: isDismissing ? 'none' : undefined,
              transition: isDragging ? 'none' : 'opacity 160ms ease-out',
            }}
            className="absolute right-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Thumbnail Strip */}
      {media.length > 1 && (
        <div
          data-testid="lightbox-thumb-strip"
          style={{
            opacity: isDismissing ? 0 : dragOffset.y > 0 ? Math.max(0, 1 - dragOffset.y / 140) : 1,
            pointerEvents: isDismissing ? 'none' : undefined,
            transition: isDragging ? 'none' : 'opacity 160ms ease-out',
          }}
          className="pb-safe relative z-10 shrink-0 overflow-x-auto overscroll-x-contain border-t border-white/10"
        >
          <div className="mx-auto flex w-max items-center gap-2 px-4 py-2.5">
            {media.map((m, idx) => (
                <button
                  key={m.id}
                  ref={(el) => {
                    thumbRefs.current[idx] = el;
                  }}
                  type="button"
                  disabled={isDismissing}
                  aria-label={`切換至第 ${idx + 1} 張圖片`}
                  aria-current={idx === safeIndex ? 'true' : undefined}
                  onClick={() => {
                    if (isDismissingRef.current) return;
                    resetZoom();
                    setIndex(idx);
                  }}
                  className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                    idx === safeIndex
                      ? 'border-emerald-400 opacity-100'
                      : 'border-transparent opacity-50 hover:opacity-80'
                  }`}
                >
                  <LightboxThumbImage url={m.url} originalUrl={m.originalUrl} />
                </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
