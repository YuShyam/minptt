import {
  DEFAULT_SHORTEN_MIN_LENGTH,
  extractShortenableUrls,
  inferImageMimeFromFilename,
  isSafeHttpsUrl,
  isValidShortenTargetUrl,
  MAX_IMAGE_UPLOAD_BYTES,
  normalizeImageMimeType,
  replaceUrlsInText,
  sanitizeUploadFilename,
  type AllowedImageMimeType,
} from '../../shared/mediaTools';
import { isDemoMode } from '../lib/demoMode';
import { bytesToBase64, isNativeApp, PttNative } from '../native/pttNative';

const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_GIF_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_EDGE_PX = 1920;
const JPEG_PRIMARY_QUALITY = 0.85;
const JPEG_FALLBACK_QUALITY = 0.72;
const SMALL_PNG_MAX_BYTES = 2 * 1024 * 1024;

const MAX_SHORTEN_CACHE_ENTRIES = 200;
const SHORTEN_CONCURRENCY = 3;
const SHORTEN_FETCH_TIMEOUT_MS = 14_000;
const UPLOAD_FETCH_TIMEOUT_MS = 45_000;

export interface PreparedImageUpload {
  dataBase64: string;
  filename: string;
  mimeType: AllowedImageMimeType;
  originalBytes: number;
  finalBytes: number;
}

export interface ShortenUrlResult {
  shortUrl: string;
  provider: string;
}

export interface ShortenUrlsInTextResult {
  text: string;
  shortenedCount: number;
  failedCount: number;
}

export interface UploadImageResult {
  url: string;
  provider: string;
}

const shortenCache = new Map<string, ShortenUrlResult>();
const shortenInflight = new Map<string, Promise<ShortenUrlResult>>();

function getCachedShorten(key: string): ShortenUrlResult | undefined {
  const existing = shortenCache.get(key);
  if (!existing) return undefined;
  shortenCache.delete(key);
  shortenCache.set(key, existing);
  return existing;
}

function setCachedShorten(key: string, value: ShortenUrlResult): void {
  shortenCache.delete(key);
  shortenCache.set(key, value);
  while (shortenCache.size > MAX_SHORTEN_CACHE_ENTRIES) {
    const oldestKey = shortenCache.keys().next().value;
    if (oldestKey === undefined) break;
    shortenCache.delete(oldestKey);
  }
}

export function clearMediaToolsCache(): void {
  shortenCache.clear();
  shortenInflight.clear();
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('無法讀取圖片資料'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('無法讀取圖片資料'));
    reader.readAsArrayBuffer(blob);
  });
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const b64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: AllowedImageMimeType,
  quality?: number,
): Promise<Uint8Array | null> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), mimeType, quality);
      } catch {
        resolve(null);
      }
    });
    if (blob && blob.size > 0) {
      return readBlobBytes(blob);
    }
  }
  if (typeof canvas.toDataURL === 'function') {
    try {
      const dataUrl = canvas.toDataURL(mimeType, quality);
      if (dataUrl.startsWith(`data:${mimeType};base64,`)) {
        return dataUrlToBytes(dataUrl);
      }
    } catch {
      return null;
    }
  }
  return null;
}

function canvasHasTransparency(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    const { data } = ctx.getImageData(0, 0, width, height);
    // Sample every 16th pixel for fast transparency detection
    for (let i = 3; i < data.length; i += 64) {
      if (data[i] < 255) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function decodeImageForCanvas(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            if (typeof bitmap.close === 'function') {
              bitmap.close();
            }
          },
        };
      }
      if (typeof bitmap.close === 'function') {
        bitmap.close();
      }
    } catch {
      // Fall through to HTMLImageElement loader
    }
  }

  if (
    typeof Image !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width > 0 && height > 0) {
        return {
          source: img,
          width,
          height,
          cleanup: () => URL.revokeObjectURL(objectUrl),
        };
      }
    } catch {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    URL.revokeObjectURL(objectUrl);
  }

  return null;
}

function canUseCanvas(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

export async function prepareImageForUpload(file: File): Promise<PreparedImageUpload> {
  if (!file) {
    throw new Error('請選擇圖片檔案');
  }

  const rawMime = (file.type || '').trim().toLowerCase();
  const normalizedMime = normalizeImageMimeType(rawMime) ?? inferImageMimeFromFilename(file.name);
  const isGenericImage = rawMime.startsWith('image/');

  if (!normalizedMime && !isGenericImage) {
    throw new Error('不支援的檔案格式，請選擇 JPG、PNG、WebP 或 GIF 圖片');
  }

  const originalBytes = file.size;
  if (originalBytes <= 0) {
    throw new Error('圖片檔案為空');
  }
  if (originalBytes > MAX_RAW_IMAGE_BYTES) {
    throw new Error('圖片檔案過大（上限 25 MB）');
  }

  // Keep GIF as-is so animation frames are preserved
  if (normalizedMime === 'image/gif') {
    if (originalBytes > MAX_GIF_BYTES) {
      throw new Error('GIF 動圖超過 8 MB 上限，請壓縮後再上傳');
    }
    const rawBytes = await readBlobBytes(file);
    return {
      dataBase64: bytesToBase64(rawBytes),
      filename: sanitizeUploadFilename(file.name, 'image/gif'),
      mimeType: 'image/gif',
      originalBytes,
      finalBytes: rawBytes.byteLength,
    };
  }

  // Re-encode via canvas when available: shrinks large mobile photos and strips EXIF GPS metadata
  if (canUseCanvas()) {
    const decoded = await decodeImageForCanvas(file);
    if (decoded) {
      try {
        const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(decoded.width, decoded.height));
        const targetW = Math.max(1, Math.round(decoded.width * scale));
        const targetH = Math.max(1, Math.round(decoded.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(decoded.source, 0, 0, targetW, targetH);

          const preferPng =
            normalizedMime === 'image/png' &&
            originalBytes <= SMALL_PNG_MAX_BYTES &&
            canvasHasTransparency(ctx, targetW, targetH);

          let outMime: AllowedImageMimeType = preferPng ? 'image/png' : 'image/jpeg';
          let outBytes = await canvasToBytes(
            canvas,
            outMime,
            outMime === 'image/jpeg' ? JPEG_PRIMARY_QUALITY : undefined,
          );

          // If PNG still exceeds limit or failed, retry as JPEG
          if (
            outMime === 'image/png' &&
            (!outBytes || outBytes.byteLength > MAX_IMAGE_UPLOAD_BYTES)
          ) {
            outMime = 'image/jpeg';
            outBytes = await canvasToBytes(canvas, 'image/jpeg', JPEG_PRIMARY_QUALITY);
          }

          // Second pass at lower JPEG quality if still over 10 MB
          if (outBytes && outBytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
            outMime = 'image/jpeg';
            outBytes = await canvasToBytes(canvas, 'image/jpeg', JPEG_FALLBACK_QUALITY);
          }

          if (outBytes && outBytes.byteLength > 0) {
            if (outBytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
              throw new Error('壓縮後圖片仍超過 10 MB 上限');
            }
            return {
              dataBase64: bytesToBase64(outBytes),
              filename: sanitizeUploadFilename(file.name, outMime),
              mimeType: outMime,
              originalBytes,
              finalBytes: outBytes.byteLength,
            };
          }
        }
      } finally {
        decoded.cleanup();
      }
    }
  }

  // Fallback path when canvas decoding is unavailable (e.g. headless/jsdom environments)
  if (!normalizedMime) {
    throw new Error('不支援的圖片格式，請選擇 JPG、PNG、WebP 或 GIF');
  }
  const rawBytes = await readBlobBytes(file);
  if (rawBytes.byteLength === 0) {
    throw new Error('圖片檔案為空');
  }
  if (rawBytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
    throw new Error('圖片超過 10 MB 上限，請縮小後再上傳');
  }
  return {
    dataBase64: bytesToBase64(rawBytes),
    filename: sanitizeUploadFilename(file.name, normalizedMime),
    mimeType: normalizedMime,
    originalBytes,
    finalBytes: rawBytes.byteLength,
  };
}

async function performShortenUrl(normalizedUrl: string): Promise<ShortenUrlResult> {
  if (isNativeApp()) {
    const res = await PttNative.shortenUrl({ url: normalizedUrl });
    const shortUrl = typeof res?.shortUrl === 'string' ? res.shortUrl.trim() : '';
    const provider = typeof res?.provider === 'string' ? res.provider.trim() : '';
    if (!isSafeHttpsUrl(shortUrl)) {
      throw new Error('縮網址回傳格式無效');
    }
    return { shortUrl, provider: provider || 'unknown' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHORTEN_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/tools/shorten-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: normalizedUrl }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      shortUrl?: unknown;
      provider?: unknown;
      error?: unknown;
    } | null;
    if (!res.ok) {
      const msg =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : '縮網址失敗，請稍後再試';
      throw new Error(msg);
    }
    const shortUrl = typeof data?.shortUrl === 'string' ? data.shortUrl.trim() : '';
    const provider = typeof data?.provider === 'string' ? data.provider.trim() : '';
    if (!isSafeHttpsUrl(shortUrl)) {
      throw new Error('縮網址回傳格式無效');
    }
    return { shortUrl, provider: provider || 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

export async function shortenUrl(url: string): Promise<ShortenUrlResult> {
  if (isDemoMode()) {
    throw new Error('試用模式不支援縮網址，請下載 App 使用');
  }
  if (!isValidShortenTargetUrl(url)) {
    throw new Error('無效或不支援的網址');
  }

  const normalizedUrl = new URL(url.trim()).toString();
  const cached = getCachedShorten(normalizedUrl);
  if (cached) {
    return cached;
  }

  let pending = shortenInflight.get(normalizedUrl);
  if (!pending) {
    pending = performShortenUrl(normalizedUrl)
      .then((result) => {
        setCachedShorten(normalizedUrl, result);
        return result;
      })
      .finally(() => {
        shortenInflight.delete(normalizedUrl);
      });
    shortenInflight.set(normalizedUrl, pending);
  }

  return pending;
}

export async function shortenUrlsInText(
  text: string,
  minLength = DEFAULT_SHORTEN_MIN_LENGTH,
): Promise<ShortenUrlsInTextResult> {
  if (isDemoMode()) {
    throw new Error('試用模式不支援縮網址，請下載 App 使用');
  }

  const targets = extractShortenableUrls(text, minLength);
  if (targets.length === 0) {
    return { text, shortenedCount: 0, failedCount: 0 };
  }

  const replacements = new Map<string, string>();
  let shortenedCount = 0;
  let failedCount = 0;
  let nextIdx = 0;

  const workerCount = Math.min(SHORTEN_CONCURRENCY, targets.length);
  const workers: Array<Promise<void>> = [];

  for (let w = 0; w < workerCount; w++) {
    workers.push(
      (async () => {
        while (nextIdx < targets.length) {
          const target = targets[nextIdx++];
          try {
            const { shortUrl } = await shortenUrl(target);
            replacements.set(target, shortUrl);
            shortenedCount += 1;
          } catch {
            failedCount += 1;
          }
        }
      })(),
    );
  }

  await Promise.all(workers);

  return {
    text: replaceUrlsInText(text, replacements),
    shortenedCount,
    failedCount,
  };
}

export async function uploadImageFile(file: File): Promise<UploadImageResult> {
  if (isDemoMode()) {
    throw new Error('試用模式不支援圖床上傳，請下載 App 使用');
  }

  const prepared = await prepareImageForUpload(file);

  if (isNativeApp()) {
    const res = await PttNative.uploadImage({
      dataBase64: prepared.dataBase64,
      filename: prepared.filename,
      mimeType: prepared.mimeType,
    });
    const url = typeof res?.url === 'string' ? res.url.trim() : '';
    const provider = typeof res?.provider === 'string' ? res.provider.trim() : '';
    if (!isSafeHttpsUrl(url)) {
      throw new Error('圖床回傳網址無效');
    }
    return { url, provider: provider || 'unknown' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/tools/upload-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataBase64: prepared.dataBase64,
        filename: prepared.filename,
        mimeType: prepared.mimeType,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      url?: unknown;
      provider?: unknown;
      error?: unknown;
    } | null;
    if (!res.ok) {
      const msg =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : '圖片上傳失敗，請稍後再試';
      throw new Error(msg);
    }
    const url = typeof data?.url === 'string' ? data.url.trim() : '';
    const provider = typeof data?.provider === 'string' ? data.provider.trim() : '';
    if (!isSafeHttpsUrl(url)) {
      throw new Error('圖床回傳網址無效');
    }
    return { url, provider: provider || 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}
