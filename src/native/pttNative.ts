import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface PttHttpGetOptions {
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Optional byte cap (e.g. 49152) to abort reading early for low-data preview fetches */
  maxBytes?: number;
  /** Optional caller-generated identifier used with `cancelHttpRequest` to abort in-flight native calls */
  requestId?: string;
}

export type PttNativeErrorCode =
  | 'REQUEST_CANCELLED'
  | 'REQUEST_TIMEOUT'
  | 'INVALID_URL'
  | 'NETWORK_ERROR'
  | 'RESPONSE_TOO_LARGE'
  | 'TOO_MANY_REDIRECTS'
  | 'FORBIDDEN_REDIRECT'
  | 'INVALID_RESPONSE'
  | 'UNSUPPORTED_CONTENT_TYPE'
  | 'INVALID_HEADER'
  | 'INVALID_ARGUMENT'
  | 'NOT_CONNECTED'
  | 'SEND_FAILED'
  | 'SHORTEN_FAILED'
  | 'UPLOAD_CANCELLED'
  | 'UPLOAD_FAILED'
  | 'INVALID_MIME_TYPE'
  | 'INVALID_IMAGE_DATA'
  | 'IMAGE_TOO_LARGE'
  | 'KEYCHAIN_ERROR'
  | 'KEYSTORE_ERROR'
  | 'ENCODE_ERROR'
  | 'PRESENTATION_BUSY';

export interface PttHttpResponse {
  status: number;
  body: string;
  url: string;
  lastModified?: string;
  etag?: string;
}

export interface PttLinkPreviewOptions {
  url: string;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface PttLinkPreviewResponse {
  status: number;
  body: string;
  url: string;
  contentType?: string;
}

export interface PttShortenUrlResult {
  shortUrl: string;
  provider: string;
}

export interface PttUploadImageOptions {
  dataBase64: string;
  filename?: string;
  mimeType: string;
  requestId?: string;
}

export interface PttUploadImageResult {
  url: string;
  provider: string;
}

export interface PttStoredCredentials {
  username: string | null;
  password: string | null;
}

export interface PttSavedAccountsList {
  accounts: string[];
  activeUsername: string | null;
}

export interface PttWsConnectOptions {
  url: string;
  origin: string;
}

export interface PttWsMessageEvent {
  dataBase64: string;
}

export interface PttWsCloseEvent {
  code: number;
  reason: string;
}

export interface PttWsErrorEvent {
  message: string;
}

export interface NativeDeviceInfo {
  platform: 'ios' | 'android';
  model: string;
  machineId?: string;
  manufacturer?: string;
}

export interface PttNativePluginInterface {
  httpGet(options: PttHttpGetOptions): Promise<PttHttpResponse>;
  cancelHttpRequest(options: { requestId: string }): Promise<void>;
  fetchLinkPreview(options: PttLinkPreviewOptions): Promise<PttLinkPreviewResponse>;
  shortenUrl(options: { url: string }): Promise<PttShortenUrlResult>;
  uploadImage(options: PttUploadImageOptions): Promise<PttUploadImageResult>;
  cancelUpload?(options: { requestId: string }): Promise<void>;
  saveCredentials(options: { username: string; password: string }): Promise<void>;
  loadCredentials(options?: { username?: string }): Promise<PttStoredCredentials>;
  clearCredentials(options?: { username?: string; deactivateOnly?: boolean }): Promise<void>;
  listSavedAccounts(): Promise<PttSavedAccountsList>;
  openBrowser(options: { url: string }): Promise<void>;
  share(options: { title?: string; text?: string; url?: string }): Promise<void>;
  copyToClipboard?(options: { text: string }): Promise<{ copied?: boolean }>;
  getDeviceInfo(): Promise<NativeDeviceInfo>;
  wsConnect(options: PttWsConnectOptions): Promise<void>;
  wsSend(options: { dataBase64: string }): Promise<void>;
  wsClose(): Promise<void>;
  addListener(eventName: 'wsOpen', listenerFunc: () => void): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsMessage',
    listenerFunc: (event: PttWsMessageEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsClose',
    listenerFunc: (event: PttWsCloseEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsError',
    listenerFunc: (event: PttWsErrorEvent) => void,
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const PttNative = registerPlugin<PttNativePluginInterface>('PttNative');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getNativePlatform(): 'ios' | 'android' | 'web' {
  const p = Capacitor.getPlatform();
  if (p === 'ios' || p === 'android') return p;
  return 'web';
}

/**
 * Safely cancels an in-flight native `PttNative.httpGet` call identified by `requestId`.
 * Fire-and-forget; never throws on Web or bridges that do not implement cancellation.
 */
export function cancelNativeHttpRequest(requestId: string): void {
  const trimmed = typeof requestId === 'string' ? requestId.trim() : '';
  if (!trimmed || !isNativeApp() || typeof PttNative.cancelHttpRequest !== 'function') {
    return;
  }
  try {
    void Promise.resolve(PttNative.cancelHttpRequest({ requestId: trimmed })).catch(() => {});
  } catch {
    // Ignore synchronous bridge errors during best-effort cancellation
  }
}

/**
 * Query native hardware device model info on iOS / Android.
 * Returns null safely on Web or if the native bridge call fails.
 */
export async function getNativeDeviceInfo(): Promise<NativeDeviceInfo | null> {
  if (!isNativeApp()) return null;
  try {
    const info = await PttNative.getDeviceInfo();
    const model = typeof info?.model === 'string' ? info.model.trim() : '';
    if (!model) return null;
    const platform = info.platform === 'ios' || info.platform === 'android'
      ? info.platform
      : (getNativePlatform() === 'ios' ? 'ios' : 'android');
    return {
      platform,
      model,
      ...(typeof info.machineId === 'string' && info.machineId.trim()
        ? { machineId: info.machineId.trim() }
        : {}),
      ...(typeof info.manufacturer === 'string' && info.manufacturer.trim()
        ? { manufacturer: info.manufacturer.trim() }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Open an external link cleanly inside the native in-app browser
 * (SFSafariViewController on iOS, Chrome Custom Tabs on Android), or new tab on Web.
 */
export async function openExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (isNativeApp()) {
    try {
      await PttNative.openBrowser({ url });
      return;
    } catch {
      // Fall through to window.open if native call fails
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Share an article via the native OS share sheet on iOS/Android, Web Share API on mobile Web,
 * or clipboard copy as a graceful fallback. Returns 'shared' | 'copied' | 'cancelled'.
 */
export async function shareArticleNative(opts: {
  title: string;
  url: string;
  text?: string;
}): Promise<'shared' | 'copied' | 'cancelled'> {
  if (isNativeApp()) {
    try {
      await PttNative.share({
        title: opts.title,
        text: opts.text ?? opts.title,
        url: opts.url,
      });
      return 'shared';
    } catch {
      // Fallback to clipboard below
    }
  } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: opts.title, text: opts.text, url: opts.url });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyTextNative(`${opts.title}\n${opts.url}`)) ? 'copied' : 'cancelled';
}

/**
 * Copies plain text via native `PttNative.copyToClipboard` on iOS/Android (avoiding
 * `capacitor://` WebView permission issues) and `navigator.clipboard.writeText` on Web.
 * Never calls legacy `document` editing commands (which are forbidden by native-bridge contracts).
 */
export async function copyTextNative(text: string): Promise<boolean> {
  if (isNativeApp() && typeof PttNative.copyToClipboard === 'function') {
    try {
      const res = await PttNative.copyToClipboard({ text });
      if (res?.copied !== false) return true;
    } catch {
      // Fall through to Web Clipboard API below
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
