import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Play,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaItem } from '../../../shared/types';
import { openExternalUrl } from '../../native/pttNative';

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
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setExpanded(autoLoad);
    setFailed(false);
    setLoaded(false);
  }, [autoLoad, url]);

  useEffect(() => {
    if (expanded && !failed && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [expanded, failed, url]);

  if (failed) {
    return (
      <a
        href={originalUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          void openExternalUrl(originalUrl);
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
        type="button"
        onClick={() => setExpanded(true)}
        className="my-1 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
      >
        <ImageIcon className="h-3.5 w-3.5 text-[var(--accent-strong)]" />
        點擊展開圖片
      </button>
    );
  }

  return (
    <div className={`my-2 ${compact ? 'max-w-sm' : 'max-w-full'}`}>
      <button
        type="button"
        onClick={() => onOpenLightbox(url)}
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
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`block h-auto object-contain transition-opacity duration-200 group-hover:brightness-105 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${compact ? 'max-h-56 max-w-full' : 'max-h-[520px] max-w-full'}`}
        />
      </button>
    </div>
  );
}

export function YouTubeCard({ videoId, url }: { videoId: string; url: string }) {
  const [playing, setPlaying] = useState(false);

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
        onClick={() => setPlaying(true)}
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
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.preventDefault();
            void openExternalUrl(url);
          }}
          className="ml-2 shrink-0 text-sky-400 hover:underline"
        >
          另開
        </a>
      </div>
    </div>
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
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const touchRef = useRef<{ x: number; y: number; time: number; axis: 'none' | 'x' | 'y' } | null>(
    null,
  );

  const current = media[index];

  const resetZoom = () => {
    setZoomed(false);
    setZoomWidth(null);
  };

  const toggleZoom = () => {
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
  };

  const goPrev = () => {
    resetZoom();
    setIndex((i) => (i - 1 + media.length) % media.length);
  };

  const goNext = () => {
    resetZoom();
    setIndex((i) => (i + 1) % media.length);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') {
        setZoomed(false);
        setZoomWidth(null);
        setIndex((i) => (i + 1) % media.length);
      } else if (e.key === 'ArrowLeft') {
        setZoomed(false);
        setZoomWidth(null);
        setIndex((i) => (i - 1 + media.length) % media.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media.length, onClose]);

  const handleStageTouchStart = (e: React.TouchEvent) => {
    if (zoomed || e.touches.length !== 1) return;
    touchRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
      axis: 'none',
    };
  };

  const handleStageTouchMove = (e: React.TouchEvent) => {
    const start = touchRef.current;
    if (!start || zoomed || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;

    if (start.axis === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      start.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (start.axis === 'x' && media.length > 1) {
      setDragOffset({ x: Math.max(-160, Math.min(160, dx)), y: 0 });
    } else if (start.axis === 'y' && dy > 0) {
      setDragOffset({ x: 0, y: Math.min(180, dy) });
    }
  };

  const handleStageTouchEnd = () => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start) return;
    const { x, y } = dragOffset;
    setDragOffset({ x: 0, y: 0 });

    if (start.axis === 'y' && y >= 72) {
      onClose();
      return;
    }
    if (start.axis === 'x' && media.length > 1) {
      if (x <= -54) goNext();
      else if (x >= 54) goPrev();
    }
  };

  if (!current) return null;

  return (
    <div
      data-surface="dark"
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      {/* Top Bar */}
      <div className="pt-safe flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="min-w-0 text-xs">
          <span className="font-mono-num font-bold text-emerald-400">
            {index + 1} / {media.length}
          </span>
          <span className="ml-2 text-slate-300">
            {current.source === 'body'
              ? `內文圖片${current.author ? ` · ${current.author}` : ''}`
              : `${current.floor}F 推文圖片 · ${current.author || ''}`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleZoom}
            className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
            title={zoomed ? '縮小' : '放大'}
          >
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
          </button>
          <a
            href={current.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void openExternalUrl(current.originalUrl);
            }}
            className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
            title="開啟原圖"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
            title="關閉 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Image Stage (supports swipe left/right between photos & swipe down to close) */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {media.length > 1 && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="上一張圖片"
            className="absolute left-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <div
          onTouchStart={handleStageTouchStart}
          onTouchMove={handleStageTouchMove}
          onTouchEnd={handleStageTouchEnd}
          onTouchCancel={() => {
            touchRef.current = null;
            setDragOffset({ x: 0, y: 0 });
          }}
          style={{ touchAction: zoomed ? 'pan-x pan-y' : 'none' }}
          className="flex h-full w-full overflow-auto p-4"
        >
          <img
            ref={imgRef}
            src={current.url}
            alt=""
            referrerPolicy="no-referrer"
            onClick={toggleZoom}
            style={{
              ...(zoomed && zoomWidth
                ? { width: `${zoomWidth}px`, height: 'auto' }
                : undefined),
              ...(dragOffset.x !== 0 || dragOffset.y !== 0
                ? {
                    transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
                    opacity: dragOffset.y > 0 ? Math.max(0.45, 1 - dragOffset.y / 240) : 1,
                  }
                : undefined),
            }}
            className={`m-auto shrink-0 rounded-lg ${
              zoomed
                ? `max-h-none max-w-none cursor-zoom-out ${zoomWidth ? '' : 'w-[150%] h-auto'}`
                : 'max-h-[82vh] max-w-full cursor-zoom-in object-contain transition-transform duration-200'
            }`}
          />
        </div>

        {media.length > 1 && (
          <button
            type="button"
            onClick={goNext}
            aria-label="下一張圖片"
            className="absolute right-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Thumbnail Strip */}
      {media.length > 1 && (
        <div className="pb-safe flex items-center justify-center gap-2 overflow-x-auto border-t border-white/10 px-4 py-2.5">
          {media.map((m, idx) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                resetZoom();
                setIndex(idx);
              }}
              className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                idx === index ? 'border-emerald-400 opacity-100' : 'border-transparent opacity-50 hover:opacity-80'
              }`}
            >
              <img
                src={m.url}
                alt=""
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
