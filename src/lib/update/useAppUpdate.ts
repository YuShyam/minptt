import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { openExternalUrl } from '../../native/pttNative';
import { getUpdateConfig, isSelfUpdateEnabled } from './config';
import { hasNewerUpdate } from './semver';
import {
  noopUpdateProvider,
  resolveUpdateProvider,
} from './providers';
import {
  clearDismissedVersion,
  getLastCheckedAt,
  isInErrorBackoff,
  isVersionDismissed,
  isWithinCheckCooldown,
  readCachedUpdate,
  setDismissedVersion,
  setErrorBackoffUntil,
  setLastCheckedAt,
  writeCachedUpdate,
} from './storage';
import type {
  UpdateInfo,
  UpdateProvider,
  UpdateStatus,
  UseAppUpdateOptions,
  UseAppUpdateResult,
} from './types';

interface InFlightEntry {
  key: string;
  promise: Promise<{ ok: boolean; update: UpdateInfo | null }>;
}

let inFlightAutoCheck: InFlightEntry | null = null;

export function resetAppUpdateStateForTests(): void {
  inFlightAutoCheck = null;
}

/**
 * Opens an update download or release URL safely via Capacitor's native browser
 * (`SFSafariViewController` / Chrome Custom Tabs) or a new tab on Web.
 * Strictly requires `https://` to prevent unsafe protocol navigation.
 */
export async function openUpdateUrl(url: string): Promise<void> {
  if (typeof url !== 'string' || !/^https:\/\//i.test(url.trim())) return;
  await openExternalUrl(url.trim());
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /abort/i.test(err.message))
  );
}

/**
 * Modular, store-safe app update hook.
 *
 * - Returns `{ enabled: false }` and performs ZERO network calls on `'playstore'`,
 *   `'appstore'`, or whenever `VITE_ENABLE_SELF_UPDATE=false`.
 * - Runs a non-blocking startup check ~2.5s after mount (throttled by a persisted 6h cooldown).
 * - Dismissing an update persists the dismissed version and automatically re-appears when a
 *   newer version ships.
 * - `checkNow()` bypasses cooldown & dismissed flags for explicit user checks in Settings.
 */
export function useAppUpdate(options: UseAppUpdateOptions = {}): UseAppUpdateResult {
  const baseConfig = getUpdateConfig({
    channel: options.channel,
    platform: options.platform,
    currentVersion: options.currentVersion,
    cooldownMs: options.cooldownMs,
    startupDelayMs: options.startupDelayMs,
    errorBackoffMs: options.errorBackoffMs,
  });

  const provider: UpdateProvider = useMemo(() => {
    if (options.provider) {
      return options.provider;
    }
    return resolveUpdateProvider({ channel: baseConfig.channel });
  }, [options.provider, baseConfig.channel]);

  const enabled = useMemo(() => {
    if (provider.id === noopUpdateProvider.id) return false;
    if (options.provider) {
      // Explicit custom provider injected by caller/test still honors channel/env kill-switch
      // unless explicitly bound for non-noop usage
      return isSelfUpdateEnabled(baseConfig.channel);
    }
    return true;
  }, [provider.id, options.provider, baseConfig.channel]);

  const nowFn = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl;
  const autoCheckAllowed = options.autoCheck !== false;

  const initialCache = useMemo(() => {
    if (!enabled) return null;
    return readCachedUpdate(baseConfig.currentVersion, baseConfig.platform, baseConfig.channel);
  }, [enabled, baseConfig.currentVersion, baseConfig.platform, baseConfig.channel]);

  const [status, setStatus] = useState<UpdateStatus>(() =>
    initialCache?.update ? 'available' : 'idle',
  );
  const [update, setUpdate] = useState<UpdateInfo | null>(() => initialCache?.update ?? null);
  const [dismissed, setDismissed] = useState<boolean>(() =>
    initialCache?.update ? isVersionDismissed(initialCache.update.latestVersion) : false,
  );
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAtState] = useState<number | null>(() =>
    enabled ? getLastCheckedAt() : null,
  );

  const mountedRef = useRef(true);
  const manualAbortRef = useRef<AbortController | null>(null);
  const nowFnRef = useRef(nowFn);
  nowFnRef.current = nowFn;
  const fetchImplRef = useRef(fetchImpl);
  fetchImplRef.current = fetchImpl;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      manualAbortRef.current?.abort();
      manualAbortRef.current = null;
    };
  }, []);

  const executeCheck = useCallback(
    async (mode: 'auto' | 'manual'): Promise<UpdateInfo | null> => {
      if (!enabled) return null;
      const nowMs = nowFnRef.current();

      if (mode === 'auto') {
        if (!provider.supportsAutoCheck) return null;
        if (isWithinCheckCooldown(nowMs, baseConfig.cooldownMs)) {
          return null;
        }
        if (isInErrorBackoff(nowMs)) {
          return null;
        }
      }

      const dedupeKey = `${provider.id}:${baseConfig.channel}:${baseConfig.platform}:${baseConfig.currentVersion}`;
      if (mode === 'auto' && inFlightAutoCheck && inFlightAutoCheck.key === dedupeKey) {
        const shared = await inFlightAutoCheck.promise;
        if (mountedRef.current && shared.ok) {
          const refreshedAt = getLastCheckedAt();
          if (refreshedAt !== null) {
            setLastCheckedAtState(refreshedAt);
          }
          if (shared.update) {
            setUpdate(shared.update);
            setStatus('available');
            setDismissed(isVersionDismissed(shared.update.latestVersion));
          } else {
            setUpdate(null);
            setDismissed(false);
            setStatus('up-to-date');
          }
        }
        return shared.update;
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (mode === 'manual') {
        manualAbortRef.current?.abort();
        manualAbortRef.current = controller;
        setStatus('checking');
        setError(null);
      }

      const run = (async (): Promise<{ ok: boolean; update: UpdateInfo | null }> => {
        try {
          const result = await provider.checkForUpdate({
            currentVersion: baseConfig.currentVersion,
            platform: baseConfig.platform,
            channel: baseConfig.channel,
            signal: controller?.signal,
            fetchImpl: fetchImplRef.current,
            nowMs,
          });

          const checkedAt = nowFnRef.current();
          const validUpdate =
            result && hasNewerUpdate(result.latestVersion, baseConfig.currentVersion)
              ? result
              : null;

          setLastCheckedAt(checkedAt);
          setErrorBackoffUntil(0);
          writeCachedUpdate({
            checkedAt,
            platform: baseConfig.platform,
            channel: baseConfig.channel,
            update: validUpdate,
          });

          if (!mountedRef.current || controller?.signal.aborted) {
            return { ok: true, update: validUpdate };
          }

          setLastCheckedAtState(checkedAt);
          setError(null);

          if (validUpdate) {
            setUpdate(validUpdate);
            setStatus('available');
            if (mode === 'manual') {
              clearDismissedVersion();
              setDismissed(false);
            } else {
              setDismissed(isVersionDismissed(validUpdate.latestVersion));
            }
          } else {
            setUpdate(null);
            setDismissed(false);
            setStatus('up-to-date');
          }

          return { ok: true, update: validUpdate };
        } catch (err) {
          if (controller?.signal.aborted || isAbortError(err)) {
            return { ok: false, update: null };
          }

          const failTime = nowFnRef.current();
          setErrorBackoffUntil(failTime + baseConfig.errorBackoffMs);

          if (mountedRef.current && mode === 'manual') {
            setStatus('error');
            setError(err instanceof Error ? err.message : '檢查更新失敗，請稍後重試');
          }
          return { ok: false, update: null };
        } finally {
          if (mode === 'manual' && manualAbortRef.current === controller) {
            manualAbortRef.current = null;
          }
        }
      })();

      if (mode === 'auto') {
        const tracked: InFlightEntry = {
          key: dedupeKey,
          promise: run.finally(() => {
            if (inFlightAutoCheck === tracked) {
              inFlightAutoCheck = null;
            }
          }),
        };
        inFlightAutoCheck = tracked;
        const outcome = await tracked.promise;
        return outcome.update;
      }

      const outcome = await run;
      return outcome.update;
    },
    [
      enabled,
      provider,
      baseConfig.channel,
      baseConfig.platform,
      baseConfig.currentVersion,
      baseConfig.cooldownMs,
      baseConfig.errorBackoffMs,
    ],
  );

  // Non-blocking startup auto-check + foreground resume check (StrictMode-safe)
  useEffect(() => {
    if (!enabled || !autoCheckAllowed || !provider.supportsAutoCheck) return;

    const timer = globalThis.setTimeout(() => {
      void executeCheck('auto');
    }, baseConfig.startupDelayMs);

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void executeCheck('auto');
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      globalThis.clearTimeout(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [enabled, autoCheckAllowed, provider.supportsAutoCheck, baseConfig.startupDelayMs, executeCheck]);

  const checkNow = useCallback(async (): Promise<UpdateInfo | null> => {
    return executeCheck('manual');
  }, [executeCheck]);

  const dismissUpdate = useCallback(() => {
    if (update?.latestVersion) {
      setDismissedVersion(update.latestVersion);
    }
    setDismissed(true);
  }, [update]);

  const openDownload = useCallback(
    async (target: 'download' | 'release' = 'download'): Promise<void> => {
      if (!update) return;
      const targetUrl = target === 'release' ? update.releaseUrl : update.downloadUrl;
      await openUpdateUrl(targetUrl);
    },
    [update],
  );

  return {
    enabled,
    status: enabled ? status : 'idle',
    update: enabled ? update : null,
    dismissed: enabled ? dismissed : false,
    currentVersion: baseConfig.currentVersion,
    channel: baseConfig.channel,
    platform: baseConfig.platform,
    error: enabled ? error : null,
    lastCheckedAt: enabled ? lastCheckedAt : null,
    checkNow,
    dismissUpdate,
    openDownload,
  };
}
