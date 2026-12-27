import {
  UPDATE_BACKOFF_UNTIL_KEY,
  UPDATE_CACHE_KEY,
  UPDATE_DISMISSED_VERSION_KEY,
  UPDATE_LAST_CHECKED_AT_KEY,
} from './config';
import { hasNewerUpdate } from './semver';
import { isTrustedUpdateUrl } from './providers/staticFeedProvider';
import type { DistributionChannel, UpdateInfo, UpdatePlatform } from './types';

export interface CachedUpdateEntry {
  checkedAt: number;
  platform: UpdatePlatform;
  channel: DistributionChannel;
  update: UpdateInfo | null;
}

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

export function getDismissedVersion(): string | null {
  const raw = safeReadStorage(UPDATE_DISMISSED_VERSION_KEY);
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function isVersionDismissed(version: string): boolean {
  const dismissed = getDismissedVersion();
  if (!dismissed) return false;
  return dismissed.replace(/^[vV]/, '') === version.trim().replace(/^[vV]/, '');
}

export function setDismissedVersion(version: string): void {
  const cleaned = version.trim().replace(/^[vV]/, '');
  if (!cleaned) return;
  safeWriteStorage(UPDATE_DISMISSED_VERSION_KEY, cleaned);
}

export function clearDismissedVersion(): void {
  safeRemoveStorage(UPDATE_DISMISSED_VERSION_KEY);
}

function isValidCachedUpdateInfo(value: unknown): value is UpdateInfo {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.latestVersion === 'string' &&
    typeof obj.releaseUrl === 'string' &&
    typeof obj.downloadUrl === 'string' &&
    typeof obj.downloadLabel === 'string' &&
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
