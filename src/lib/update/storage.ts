import {
  SNOOZE_DURATION_MS,
  UPDATE_BACKOFF_UNTIL_KEY,
  UPDATE_CACHE_KEY,
  UPDATE_DISMISSED_VERSION_KEY,
  UPDATE_LAST_CHECKED_AT_KEY,
} from './config';
import { hasNewerUpdate, isValidSemver } from './semver';
import { isTrustedUpdateUrl } from './providers/staticFeedProvider';
import type { DistributionChannel, UpdateInfo, UpdatePlatform } from './types';

export interface CachedUpdateEntry {
  checkedAt: number;
  platform: UpdatePlatform;
  channel: DistributionChannel;
  update: UpdateInfo | null;
}

export interface SnoozedUpdateRecord {
  version: string;
  snoozedUntil: number;
}

const MAX_SNOOZE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // Guard against corrupted far-future clocks

function getStorage(): Storage | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted/private storage environments
  }
  return null;
}

export function safeReadStorage(key: string): string | null {
  try {
    return getStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function safeWriteStorage(key: string, value: string): void {
  try {
    getStorage()?.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function safeRemoveStorage(key: string): void {
  try {
    getStorage()?.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function getLastCheckedAt(): number | null {
  const raw = safeReadStorage(UPDATE_LAST_CHECKED_AT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function setLastCheckedAt(timestampMs: number): void {
  safeWriteStorage(UPDATE_LAST_CHECKED_AT_KEY, String(Math.floor(timestampMs)));
}

export function isWithinCheckCooldown(nowMs: number, cooldownMs: number): boolean {
  if (cooldownMs <= 0) return false;
  const last = getLastCheckedAt();
  if (last === null) return false;
  return nowMs >= last && nowMs - last < cooldownMs;
}

export function getErrorBackoffUntil(): number {
  const raw = safeReadStorage(UPDATE_BACKOFF_UNTIL_KEY);
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function setErrorBackoffUntil(untilMs: number): void {
  if (untilMs <= 0) {
    safeRemoveStorage(UPDATE_BACKOFF_UNTIL_KEY);
  } else {
    safeWriteStorage(UPDATE_BACKOFF_UNTIL_KEY, String(Math.floor(untilMs)));
  }
}

export function isInErrorBackoff(nowMs: number): boolean {
  const until = getErrorBackoffUntil();
  // Guard against corrupted far-future clock values (> 24h)
  return until > nowMs && until - nowMs <= 24 * 60 * 60 * 1000;
}

function normalizeVersionString(version: string): string {
  return version.trim().replace(/^[vV]/, '');
}

/**
 * Reads the persisted update snooze record (`{ version, snoozedUntil }`).
 *
 * - Gracefully migrates legacy plain-string dismissed versions (e.g. `"0.3.18"`)
 *   into a 24-hour snooze record starting at `nowMs`.
 * - Clears and returns `null` when expired (`nowMs >= snoozedUntil`), corrupted,
 *   or beyond a reasonable clock window.
 */
export function getSnoozedUpdate(
  nowMs = Date.now(),
  migrationSnoozeDurationMs = SNOOZE_DURATION_MS,
): SnoozedUpdateRecord | null {
  const raw = safeReadStorage(UPDATE_DISMISSED_VERSION_KEY);
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<SnoozedUpdateRecord> | null;
      const version =
        typeof parsed?.version === 'string' ? normalizeVersionString(parsed.version) : '';
      const snoozedUntil = parsed?.snoozedUntil;
      if (
        !version ||
        typeof snoozedUntil !== 'number' ||
        !Number.isFinite(snoozedUntil) ||
        snoozedUntil <= 0
      ) {
        safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
        return null;
      }

      if (nowMs >= snoozedUntil || snoozedUntil - nowMs > MAX_SNOOZE_WINDOW_MS) {
        safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
        return null;
      }

      return { version, snoozedUntil };
    } catch {
      safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
      return null;
    }
  }

  // Legacy permanent-dismiss plain version string (e.g. "0.3.18" or "v0.3.18")
  const legacyVersion = normalizeVersionString(trimmed);
  if (!legacyVersion || !isValidSemver(legacyVersion)) {
    safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
    return null;
  }

  return setDismissedVersion(legacyVersion, nowMs, migrationSnoozeDurationMs);
}

export function getDismissedVersion(nowMs = Date.now()): string | null {
  return getSnoozedUpdate(nowMs)?.version ?? null;
}

/**
 * Returns `true` when the floating banner for `version` is currently snoozed:
 * `nowMs < snoozedUntil` AND `version` is NOT strictly newer than the snoozed version.
 */
export function isVersionDismissed(version: string, nowMs = Date.now()): boolean {
  const record = getSnoozedUpdate(nowMs);
  if (!record) return false;
  const candidate = normalizeVersionString(version);
  if (!candidate) return false;
  if (candidate === record.version) return true;
  if (isValidSemver(candidate) && isValidSemver(record.version)) {
    return !hasNewerUpdate(candidate, record.version);
  }
  return false;
}

export const isVersionSnoozed = isVersionDismissed;

export function setDismissedVersion(
  version: string,
  nowMs = Date.now(),
  snoozeDurationMs = SNOOZE_DURATION_MS,
): SnoozedUpdateRecord | null {
  const cleaned = normalizeVersionString(version);
  if (!cleaned) return null;
  const duration =
    Number.isFinite(snoozeDurationMs) && snoozeDurationMs > 0
      ? snoozeDurationMs
      : SNOOZE_DURATION_MS;
  const record: SnoozedUpdateRecord = {
    version: cleaned,
    snoozedUntil: Math.floor(nowMs + duration),
  };
  safeWriteStorage(UPDATE_DISMISSED_VERSION_KEY, JSON.stringify(record));
  return record;
}

export const snoozeUpdateVersion = setDismissedVersion;

export function clearDismissedVersion(): void {
  safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
}

export const clearSnoozedUpdate = clearDismissedVersion;

function isValidCachedUpdateInfo(value: unknown): value is UpdateInfo {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.latestVersion === 'string' &&
    typeof obj.releaseUrl === 'string' &&
    typeof obj.downloadUrl === 'string' &&
    typeof obj.downloadLabel === 'string' &&
    typeof obj.downloadHint === 'string' &&
    typeof obj.releaseNotes === 'string' &&
    (obj.assetSizeLabel === null || obj.assetSizeLabel === undefined || typeof obj.assetSizeLabel === 'string') &&
    (obj.assetSizeBytes === null || obj.assetSizeBytes === undefined || (typeof obj.assetSizeBytes === 'number' && Number.isFinite(obj.assetSizeBytes))) &&
    (obj.publishedAt === null || obj.publishedAt === undefined || typeof obj.publishedAt === 'string') &&
    typeof obj.providerId === 'string' &&
    isTrustedUpdateUrl(obj.releaseUrl) &&
    isTrustedUpdateUrl(obj.downloadUrl)
  );
}

export function readCachedUpdate(
  currentVersion: string,
  platform: UpdatePlatform,
  channel: DistributionChannel,
): CachedUpdateEntry | null {
  const raw = safeReadStorage(UPDATE_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedUpdateEntry>;
    if (
      typeof parsed?.checkedAt !== 'number' ||
      !Number.isFinite(parsed.checkedAt) ||
      parsed.platform !== platform ||
      parsed.channel !== channel
    ) {
      return null;
    }

    if (parsed.update === null) {
      return {
        checkedAt: parsed.checkedAt,
        platform,
        channel,
        update: null,
      };
    }

    if (!isValidCachedUpdateInfo(parsed.update)) {
      return null;
    }

    // Re-evaluate against the running app version (auto-clears once user upgraded)
    if (!hasNewerUpdate(parsed.update.latestVersion, currentVersion)) {
      return {
        checkedAt: parsed.checkedAt,
        platform,
        channel,
        update: null,
      };
    }

    return {
      checkedAt: parsed.checkedAt,
      platform,
      channel,
      update: {
        ...parsed.update,
        currentVersion,
      },
    };
  } catch {
    return null;
  }
}

export function writeCachedUpdate(entry: CachedUpdateEntry): void {
  safeWriteStorage(UPDATE_CACHE_KEY, JSON.stringify(entry));
}

export function clearUpdateStorage(): void {
  safeRemoveStorage(UPDATE_LAST_CHECKED_AT_KEY);
  safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
  safeRemoveStorage(UPDATE_CACHE_KEY);
  safeRemoveStorage(UPDATE_BACKOFF_UNTIL_KEY);
}
