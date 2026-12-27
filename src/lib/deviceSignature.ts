import { getNativeDeviceInfo, getNativePlatform, isNativeApp } from '../native/pttNative';

export const DEFAULT_SIGNATURE_PREFIX = 'Sent from MinPtt on my';
export const SIGNATURE_SEPARATOR = '-----';

export interface AppendPostSignatureOptions {
  enabled: boolean;
  signatureLine?: string;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

const EXISTING_SIGNATURE_LINE_RE =
  /(?:^|\r?\n)[ \t]*Sent from MinPtt(?:[ \t][^\r\n]*)?[ \t]*(?:\r?\n|$)/i;

let cachedSignatureLine: string | null = null;
let inFlightResolve: Promise<string> | null = null;

function detectWebFallbackSignature(): string {
  if (typeof navigator === 'undefined') {
    return 'Sent from MinPtt';
  }

  const nav = navigator as NavigatorWithUAData;
  const ua = typeof nav.userAgent === 'string' ? nav.userAgent : '';
  const uaDataPlatform = typeof nav.userAgentData?.platform === 'string'
    ? nav.userAgentData.platform.trim()
    : '';
  const legacyPlatform = typeof nav.platform === 'string' ? nav.platform : '';
  const touchPoints = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;

  if (/iPhone/i.test(ua) || /^iPhone$/i.test(uaDataPlatform)) {
    return 'Sent from MinPtt on iPhone';
  }
  if (
    /iPad/i.test(ua) ||
    /^iPad$/i.test(uaDataPlatform) ||
    ((/Macintosh/i.test(ua) || /MacIntel/i.test(legacyPlatform)) && touchPoints > 1)
  ) {
    return 'Sent from MinPtt on iPad';
  }
  if (/Android/i.test(ua) || /^Android$/i.test(uaDataPlatform)) {
    return 'Sent from MinPtt on Android';
  }
  if (/^macOS$/i.test(uaDataPlatform) || /Macintosh|Mac OS X|MacIntel/i.test(`${ua} ${legacyPlatform}`)) {
    return 'Sent from MinPtt on macOS';
  }
  if (/^Windows$/i.test(uaDataPlatform) || /Windows|Win32|Win64/i.test(`${ua} ${legacyPlatform}`)) {
    return 'Sent from MinPtt on Windows';
  }
  if (/^Chrome OS$/i.test(uaDataPlatform) || /\bCrOS\b/i.test(ua)) {
    return 'Sent from MinPtt on ChromeOS';
  }
  if (/^Linux$/i.test(uaDataPlatform) || /\bLinux\b/i.test(`${ua} ${legacyPlatform}`)) {
    return 'Sent from MinPtt on Linux';
  }

  return ua || uaDataPlatform || legacyPlatform ? 'Sent from MinPtt on Web' : 'Sent from MinPtt';
}

function detectSyncFallbackSignature(): string {
  if (isNativeApp()) {
    const platform = getNativePlatform();
    if (platform === 'ios') {
      const ua = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
        ? navigator.userAgent
        : '';
      return /iPad/i.test(ua)
        ? `${DEFAULT_SIGNATURE_PREFIX} iPad`
        : `${DEFAULT_SIGNATURE_PREFIX} iPhone`;
    }
    if (platform === 'android') {
      return `${DEFAULT_SIGNATURE_PREFIX} Android`;
    }
  }
  return detectWebFallbackSignature();
}

/**
 * Returns the cached resolved device signature line synchronously if available,
 * or a clean platform-appropriate fallback for instant first render.
 */
export function getCachedDeviceSignatureLine(): string {
  return cachedSignatureLine ?? detectSyncFallbackSignature();
}

/**
 * Resolves the exact device signature line (e.g. "Sent from MinPtt on my iPhone 17 Pro Max"),
 * querying the native bridge on iOS/Android and caching the result in memory.
 */
export async function resolveDeviceSignatureLine(): Promise<string> {
  if (cachedSignatureLine !== null) {
    return cachedSignatureLine;
  }
  if (inFlightResolve) {
    return inFlightResolve;
  }

  inFlightResolve = (async () => {
    try {
      const nativeInfo = await getNativeDeviceInfo();
      const line = nativeInfo?.model
        ? `${DEFAULT_SIGNATURE_PREFIX} ${nativeInfo.model}`
        : detectSyncFallbackSignature();
      cachedSignatureLine = line;
      return line;
    } catch {
      const fallback = detectSyncFallbackSignature();
      cachedSignatureLine = fallback;
      return fallback;
    } finally {
      inFlightResolve = null;
    }
  })();

  return inFlightResolve;
}

/**
 * Appends the classic PTT mobile device signature separated by `-----` when enabled.
 * Safe on empty/whitespace bodies and idempotent if a standalone MinPtt signature line is already present.
 */
export function appendPostSignature(
  body: string,
  options: AppendPostSignatureOptions,
): string {
  if (!options.enabled) {
    return body;
  }
  if (body.trim().length === 0) {
    return body;
  }
  if (EXISTING_SIGNATURE_LINE_RE.test(body)) {
    return body;
  }

  const signatureLine = (options.signatureLine ?? getCachedDeviceSignatureLine()).trim();
  if (!signatureLine) {
    return body;
  }

  const trimmedEnd = body.replace(/[ \t\r\n]+$/, '');
  return `${trimmedEnd}\n\n${SIGNATURE_SEPARATOR}\n${signatureLine}`;
}

export function resetDeviceSignatureCacheForTests(): void {
  cachedSignatureLine = null;
  inFlightResolve = null;
}
