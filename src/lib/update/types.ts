export type DistributionChannel = 'sideload' | 'web' | 'playstore' | 'appstore' | 'disabled';

export type UpdatePlatform = 'ios' | 'android' | 'web';

export type UpdateStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  downloadUrl: string;
  downloadLabel: string;
  /** Short platform-friendly subtitle / guidance for the banner & settings row */
  downloadHint: string;
  /** Direct binary asset size in bytes when available (APK/IPA), otherwise null */
  assetSizeBytes: number | null;
  /** Formatted binary size label (e.g. "3.8 MB"), otherwise null */
  assetSizeLabel: string | null;
  releaseNotes: string;
  publishedAt: string | null;
  channel: DistributionChannel;
  providerId: string;
}

export interface UpdateCheckContext {
  currentVersion: string;
  platform: UpdatePlatform;
  channel: DistributionChannel;
  signal?: AbortSignal;
  /** Optional fetch implementation override for tests or custom transports */
  fetchImpl?: typeof fetch;
  /** Optional clock override (ms since epoch) for deterministic tests */
  nowMs?: number;
}

export interface UpdateProvider {
  readonly id: string;
  readonly supportsAutoCheck: boolean;
  checkForUpdate(ctx: UpdateCheckContext): Promise<UpdateInfo | null>;
}

export interface UpdateConfig {
  channel: DistributionChannel;
  platform: UpdatePlatform;
  enabled: boolean;
  currentVersion: string;
  cooldownMs: number;
  snoozeDurationMs: number;
  startupDelayMs: number;
  errorBackoffMs: number;
  providerId?: string;
}

export interface UseAppUpdateOptions {
  channel?: DistributionChannel;
  platform?: UpdatePlatform;
  currentVersion?: string;
  provider?: UpdateProvider;
  cooldownMs?: number;
  snoozeDurationMs?: number;
  startupDelayMs?: number;
  errorBackoffMs?: number;
  /** Enable/disable automatic startup & foreground checks (default: true when provider supports it) */
  autoCheck?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface UseAppUpdateResult {
  enabled: boolean;
  status: UpdateStatus;
  update: UpdateInfo | null;
  /** True whenever an actionable newer update is available (remains true while banner is snoozed) */
  hasUpdate: boolean;
  /** True while the floating UpdateBanner is temporarily snoozed (24h) for the current version */
  dismissed: boolean;
  /** Epoch ms timestamp until which the current version banner is snoozed, or null */
  snoozedUntil: number | null;
  currentVersion: string;
  channel: DistributionChannel;
  platform: UpdatePlatform;
  error: string | null;
  lastCheckedAt: number | null;
  checkNow: () => Promise<UpdateInfo | null>;
  dismissUpdate: () => void;
  openDownload: (target?: 'download' | 'release') => Promise<void>;
}

export type SettingsAppUpdateProps = Pick<
  UseAppUpdateResult,
  'enabled' | 'status' | 'update' | 'currentVersion' | 'checkNow' | 'openDownload'
>;
