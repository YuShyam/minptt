import {
  ANALYTICS_LAST_DAY_KEY,
  ANALYTICS_LAST_MONTH_KEY,
  ANALYTICS_LAST_VERSION_KEY,
  ANALYTICS_OPT_OUT_KEY,
  type AnalyticsPlatform,
  detectAnalyticsPlatform,
  getAnalyticsTitle,
  getAnalyticsUrl,
  getBrowserLanguage,
  getCoarseScreenSize,
  getOrCreateInstallId,
  getRawAppVersion,
  getVersionChannel,
  isAnalyticsDisabledByBuild,
  isAnalyticsEnabled,
  isAnalyticsOptedOut,
  normalizeAppVersion,
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
  UMAMI_HOSTNAME,
  UMAMI_WEBSITE_ID,
} from './config';
import { isDemoMode } from '../demoMode';
import {
  abortInFlightAnalyticsRequests,
  clearSessionCacheToken,
  resetTransportStateForTests,
  sendUmamiPayload,
  type UmamiEventPayload,
} from './transport';

export type BbsTelemetryAction =
  | 'login'
  | 'auto_login'
  | 'push'
  | 'post'
  | 'reply'
  | 'edit_title'
  | 'edit_body'
  | 'delete_post'
  | 'favorites_sync'
  | 'mail_list'
  | 'mail_read'
  | 'mail_send'
  | 'mail_delete';

export type BbsTelemetryStatus = 'ok' | 'error';

export type BbsTelemetryErrorCode =
  | 'auth_failed'
  | 'needs_2fa'
  | 'connection_failed'
  | 'timeout'
  | 'not_authenticated'
  | 'permission_denied'
  | 'rate_limited'
  | 'board_restricted'
  | 'article_not_found'
  | 'validation_error'
  | 'protocol_error'
  | 'unknown';

const ALLOWED_BBS_ACTIONS = new Set<string>([
  'login',
  'auto_login',
  'push',
  'post',
  'reply',
  'edit_title',
  'edit_body',
  'delete_post',
  'favorites_sync',
  'mail_list',
  'mail_read',
  'mail_send',
  'mail_delete',
]);

const ALLOWED_BBS_STATUSES = new Set<string>(['ok', 'error']);

const ALLOWED_BBS_ERROR_CODES = new Set<string>([
  'auth_failed',
  'needs_2fa',
  'connection_failed',
  'timeout',
  'not_authenticated',
  'permission_denied',
  'rate_limited',
  'board_restricted',
  'article_not_found',
  'validation_error',
  'protocol_error',
  'unknown',
]);

export interface HeartbeatOptions {
  /** Override detected platform (`ios` | `android` | `web`) */
  platform?: AnalyticsPlatform;
  /** Override app version (defaults to `import.meta.env.VITE_APP_VERSION`) */
  appVersion?: string;
  /** Override current timestamp in ms (primarily for tests) */
  now?: number;
}

export interface HeartbeatResult {
  sent: boolean;
  events: string[];
  usedProxy: boolean;
  skippedReason?: 'disabled_by_build' | 'demo_mode' | 'opted_out' | 'already_tracked';
}

export interface BbsActionOptions {
  platform?: AnalyticsPlatform;
  appVersion?: string;
  now?: number;
}

let sessionPageviewDay: string | null = null;
let inFlightHeartbeat: Promise<HeartbeatResult> | null = null;

function formatUtcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatUtcMonth(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

function buildBasePayload(platform: AnalyticsPlatform): UmamiEventPayload {
  return {
    website: UMAMI_WEBSITE_ID,
    hostname: UMAMI_HOSTNAME,
    language: getBrowserLanguage(),
    referrer: '',
    screen: getCoarseScreenSize(),
    title: getAnalyticsTitle(platform),
    url: getAnalyticsUrl(platform),
    id: getOrCreateInstallId(),
  };
}

/**
 * Sets or clears the user opt-out flag (`minptt_analytics_opt_out`).
 * Immediately aborts in-flight telemetry requests and clears any in-memory
 * Umami session cache token when opting out.
 */
export function setAnalyticsOptOut(optOut: boolean): void {
  if (optOut) {
    safeLocalStorageSet(ANALYTICS_OPT_OUT_KEY, '1');
    abortInFlightAnalyticsRequests();
    clearSessionCacheToken();
    sessionPageviewDay = null;
    inFlightHeartbeat = null;
  } else {
    safeLocalStorageRemove(ANALYTICS_OPT_OUT_KEY);
  }
}

/**
 * Resets all in-memory analytics session & sticky proxy state (for unit tests).
 */
export function resetAnalyticsStateForTests(): void {
  sessionPageviewDay = null;
  inFlightHeartbeat = null;
  resetTransportStateForTests();
}

/**
 * Maps an unknown BBS error into a strictly coarse, PII-free telemetry error code.
 * Raw error messages (which may contain board names or usernames) are never emitted.
 */
export function classifyBbsError(err: unknown): BbsTelemetryErrorCode {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const msg = raw.toLowerCase();
  if (!msg) return 'unknown';

  if (msg.includes('timeout') || msg.includes('逾時') || msg.includes('超時')) {
    return 'timeout';
  }
  if (msg.includes('2fa') || msg.includes('兩步驟') || msg.includes('兩階段') || msg.includes('驗證碼')) {
    return 'needs_2fa';
  }
  if (
    msg.includes('過快') ||
    msg.includes('太快') ||
    msg.includes('頻率') ||
    msg.includes('頻繁') ||
    msg.includes('冷卻') ||
    msg.includes('稍候') ||
    msg.includes('ddos') ||
    msg.includes('暫停連線') ||
    msg.includes('限制連線') ||
    msg.includes('暫停登入') ||
    msg.includes('rate limit') ||
    msg.includes('rate_limited') ||
    msg.includes('too many requests')
  ) {
    return 'rate_limited';
  }
  if (
    msg.includes('尚未登入') ||
    msg.includes('請先登入') ||
    msg.includes('未登入') ||
    msg.includes('已登出') ||
    msg.includes('not authenticated') ||
    msg.includes('not_authenticated') ||
    msg.includes('unauthenticated')
  ) {
    return 'not_authenticated';
  }
  if (
    msg.includes('密碼') ||
    msg.includes('帳號') ||
    msg.includes('登入失敗') ||
    msg.includes('authentication') ||
    msg.includes('auth_failed') ||
    msg.includes('auth failed') ||
    msg.includes('invalid credential') ||
    msg.includes('unauthorized') ||
    /\bauth\b/.test(msg)
  ) {
    return 'auth_failed';
  }
  if (
    msg.includes('水桶') ||
    msg.includes('禁止') ||
    msg.includes('未達') ||
    msg.includes('無法推文') ||
    msg.includes('無法發文') ||
    msg.includes('鎖定') ||
    msg.includes('標記保留') ||
    msg.includes('置底')
  ) {
    return 'board_restricted';
  }
  if (
    msg.includes('權限') ||
    msg.includes('無權') ||
    msg.includes('permission') ||
    msg.includes('文章作者')
  ) {
    return 'permission_denied';
  }
  if (msg.includes('找不到') || msg.includes('不存在') || msg.includes('已刪除') || msg.includes('404')) {
    return 'article_not_found';
  }
  if (
    msg.includes('連線') ||
    msg.includes('斷線') ||
    msg.includes('websocket') ||
    msg.includes('socket') ||
    msg.includes('network')
  ) {
    return 'connection_failed';
  }
  if (
    msg.includes('字數') ||
    msg.includes('過長') ||
    msg.includes('無效') ||
    msg.includes('空白') ||
    msg.includes('不可為空')
  ) {
    return 'validation_error';
  }
  return 'protocol_error';
}

interface QueuedHeartbeatEvent {
  name: string;
  data: Record<string, string | number | boolean>;
  commit: () => void;
}

async function runHeartbeat(options?: HeartbeatOptions): Promise<HeartbeatResult> {
  if (isDemoMode()) {
    return { sent: false, events: [], usedProxy: false, skippedReason: 'demo_mode' };
  }
  if (isAnalyticsDisabledByBuild()) {
    return { sent: false, events: [], usedProxy: false, skippedReason: 'disabled_by_build' };
  }
  if (isAnalyticsOptedOut()) {
    return { sent: false, events: [], usedProxy: false, skippedReason: 'opted_out' };
  }

  const now = options?.now ?? Date.now();
  const today = formatUtcDay(now);
  const thisMonth = formatUtcMonth(now);
  const platform = options?.platform ?? detectAnalyticsPlatform();
  const version = normalizeAppVersion(options?.appVersion ?? getRawAppVersion());
  const channel = getVersionChannel(version);

  const lastVersion = safeLocalStorageGet(ANALYTICS_LAST_VERSION_KEY);
  const lastDay = safeLocalStorageGet(ANALYTICS_LAST_DAY_KEY);
  const lastMonth = safeLocalStorageGet(ANALYTICS_LAST_MONTH_KEY);

  const queued: QueuedHeartbeatEvent[] = [];

  if (!lastVersion) {
    queued.push({
      name: 'minptt_install',
      data: { version, platform, channel },
      commit: () => safeLocalStorageSet(ANALYTICS_LAST_VERSION_KEY, version),
    });
  } else if (lastVersion !== version) {
    queued.push({
      name: 'minptt_app_updated',
      data: { version, from_version: lastVersion, platform, channel },
      commit: () => safeLocalStorageSet(ANALYTICS_LAST_VERSION_KEY, version),
    });
  }

  if (lastDay !== today) {
    queued.push({
      name: 'minptt_daily_active',
      data: { version, platform, channel },
      commit: () => safeLocalStorageSet(ANALYTICS_LAST_DAY_KEY, today),
    });
  }

  if (lastMonth !== thisMonth) {
    queued.push({
      name: 'minptt_monthly_active',
      data: { version, platform, channel },
      commit: () => safeLocalStorageSet(ANALYTICS_LAST_MONTH_KEY, thisMonth),
    });
  }

  const needsPageview = sessionPageviewDay !== today;
  if (!needsPageview && queued.length === 0) {
    return { sent: false, events: [], usedProxy: false, skippedReason: 'already_tracked' };
  }

  const basePayload = buildBasePayload(platform);
  let usedProxy = false;
  let sentAny = false;
  const sentEvents: string[] = [];

  // 1. Send pageview first so Umami issues an `x-umami-cache` token to chain queued events
  if (needsPageview) {
    const pvRes = await sendUmamiPayload(basePayload, now);
    usedProxy = usedProxy || pvRes.usedProxy;
    if (!isAnalyticsEnabled()) {
      return {
        sent: false,
        events: [],
        usedProxy: false,
        skippedReason: isAnalyticsOptedOut() ? 'opted_out' : isDemoMode() ? 'demo_mode' : 'disabled_by_build',
      };
    }
    if (!pvRes.ok) {
      return { sent: false, events: [], usedProxy };
    }
    sessionPageviewDay = today;
    sentAny = true;
  }

  // 2. Send queued lifecycle heartbeat events serially using the chained `x-umami-cache` token
  for (const ev of queued) {
    if (!isAnalyticsEnabled()) break;
    const res = await sendUmamiPayload(
      {
        ...basePayload,
        name: ev.name,
        data: ev.data,
      },
      now,
    );
    usedProxy = usedProxy || res.usedProxy;
    if (!isAnalyticsEnabled() || !res.ok) {
      break;
    }
    ev.commit();
    sentEvents.push(ev.name);
    sentAny = true;
  }

  return { sent: sentAny, events: sentEvents, usedProxy };
}

/**
 * Emits cookieless MinPtt session pageview and deduplicated lifecycle heartbeats:
 * - `minptt_install` (once per install)
 * - `minptt_app_updated` (once per normalized version upgrade)
 * - `minptt_daily_active` (once per UTC day)
 * - `minptt_monthly_active` (once per UTC month)
 *
 * Safe to invoke on app mount and foreground resume; concurrent calls are deduplicated
 * and failures never throw.
 */
export async function trackHeartbeat(options?: HeartbeatOptions): Promise<HeartbeatResult> {
  if (inFlightHeartbeat) {
    return inFlightHeartbeat;
  }
  const req = runHeartbeat(options).catch(
    (): HeartbeatResult => ({ sent: false, events: [], usedProxy: false }),
  );
  inFlightHeartbeat = req;
  try {
    return await req;
  } finally {
    if (inFlightHeartbeat === req) {
      inFlightHeartbeat = null;
    }
  }
}

/**
 * Emits a strictly coarse, PII-free `minptt_bbs_action` reliability event.
 * Never accepts or sends PTT usernames, board names, article IDs, or free-form text.
 */
export async function trackBbsAction(
  action: BbsTelemetryAction,
  status: BbsTelemetryStatus,
  errorCode?: BbsTelemetryErrorCode,
  options?: BbsActionOptions,
): Promise<boolean> {
  if (!isAnalyticsEnabled()) return false;
  if (!ALLOWED_BBS_ACTIONS.has(action) || !ALLOWED_BBS_STATUSES.has(status)) {
    return false;
  }

  const now = options?.now ?? Date.now();
  const platform = options?.platform ?? detectAnalyticsPlatform();
  const version = normalizeAppVersion(options?.appVersion ?? getRawAppVersion());

  const data: Record<string, string | number | boolean> = {
    action,
    status,
    platform,
    version,
  };
  if (status === 'error') {
    const safeCode: BbsTelemetryErrorCode =
      errorCode && ALLOWED_BBS_ERROR_CODES.has(errorCode) ? errorCode : 'unknown';
    data.error_code = safeCode;
  }

  try {
    const res = await sendUmamiPayload(
      {
        ...buildBasePayload(platform),
        name: 'minptt_bbs_action',
        data,
      },
      now,
    );
    return res.ok;
  } catch {
    return false;
  }
}
