import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectPttLoginBlock } from './prompts';

export const LIVE_COOLDOWN_FILENAME = 'minptt-ptt-live-cooldown.json';
export const DEFAULT_LIVE_COOLDOWN_MS = 5 * 60_000;
export const DDOS_LIVE_COOLDOWN_MS = 60 * 60_000;

export type LiveCooldownKind = 'normal' | 'ddos_bot' | 'rate_limit';

export interface LiveCooldownState {
  lastRunAt: number;
  blockedUntil: number;
  kind: LiveCooldownKind;
  reason?: string;
}

export interface LiveCooldownCheckResult {
  allowed: boolean;
  forced: boolean;
  remainingMs: number;
  kind: LiveCooldownKind | null;
  reason: string | null;
  state: LiveCooldownState | null;
}

export interface PttBlockClassification {
  isBlock: boolean;
  kind: 'ddos_bot' | 'rate_limit' | null;
  message: string;
}

const DDOS_BLOCK_MARKERS = [
  'DDoS/BOT',
  '暫停連線',
  'PTT 防護系統',
  '暫時限制連線',
  '暫停登入',
  '疑似不當連續登入',
  '偵測到頻繁連線',
];

const RATE_LIMIT_MARKERS = ['登入太頻繁', '請勿頻繁登入'];

export function getLiveCooldownFilePath(filePath?: string): string {
  return filePath ?? join(tmpdir(), LIVE_COOLDOWN_FILENAME);
}

/**
 * Classifies an error (raw PTT BBS screen text or formatted PttBbsSession error message)
 * as a PTT Anti-DDoS / BOT lockout or login rate-limit error that MUST immediately halt
 * all remaining live tests without retrying or opening another WebSocket.
 */
export function classifyPttLiveBlockError(err: unknown): PttBlockClassification {
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (!message) {
    return { isBlock: false, kind: null, message: '' };
  }

  const detected = detectPttLoginBlock(message);
  if (detected?.kind === 'ddos_bot' || detected?.kind === 'rate_limit') {
    return { isBlock: true, kind: detected.kind, message };
  }

  if (DDOS_BLOCK_MARKERS.some((marker) => message.includes(marker))) {
    return { isBlock: true, kind: 'ddos_bot', message };
  }

  if (RATE_LIMIT_MARKERS.some((marker) => message.includes(marker))) {
    return { isBlock: true, kind: 'rate_limit', message };
  }

  return { isBlock: false, kind: null, message };
}

export function isPttBlockError(err: unknown): boolean {
  return classifyPttLiveBlockError(err).isBlock;
}

export function formatRemainingDuration(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(ms / 1_000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

export function readLiveCooldownState(filePath?: string): LiveCooldownState | null {
  const target = getLiveCooldownFilePath(filePath);
  if (!existsSync(target)) return null;
  try {
    const raw = readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LiveCooldownState>;
    const validKind =
      parsed.kind === 'normal' || parsed.kind === 'ddos_bot' || parsed.kind === 'rate_limit';
    if (
      typeof parsed.lastRunAt === 'number' &&
      Number.isFinite(parsed.lastRunAt) &&
      typeof parsed.blockedUntil === 'number' &&
      Number.isFinite(parsed.blockedUntil) &&
      validKind
    ) {
      return {
        lastRunAt: parsed.lastRunAt,
        blockedUntil: parsed.blockedUntil,
        kind: parsed.kind as LiveCooldownKind,
        ...(typeof parsed.reason === 'string' && parsed.reason.trim()
          ? { reason: parsed.reason }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeLiveCooldownState(state: LiveCooldownState, filePath?: string): void {
  const target = getLiveCooldownFilePath(filePath);
  writeFileSync(target, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export function clearLiveCooldownState(filePath?: string): void {
  const target = getLiveCooldownFilePath(filePath);
  if (existsSync(target)) {
    unlinkSync(target);
  }
}

export function checkLiveCooldown(opts?: {
  now?: number;
  force?: boolean;
  filePath?: string;
}): LiveCooldownCheckResult {
  const now = opts?.now ?? Date.now();
  const force = Boolean(opts?.force);
  const state = readLiveCooldownState(opts?.filePath);

  if (!state || state.blockedUntil <= now) {
    return {
      allowed: true,
      forced: false,
      remainingMs: 0,
      kind: null,
      reason: null,
      state,
    };
  }

  const remainingMs = state.blockedUntil - now;
  const remainingLabel = formatRemainingDuration(remainingMs);
  const isBlockCooldown = state.kind === 'ddos_bot' || state.kind === 'rate_limit';
  const reason = isBlockCooldown
    ? `[PTT Anti-DDoS Cooldown] Previous live run hit PTT ${state.kind} block (${state.reason ?? 'unknown'}). Cooling down for ${remainingLabel} more (60m lockout protection). Do NOT retry or probe PTT — retries extend PTT's lockout timer. Pass PTT_LIVE_FORCE=1 only after the lockout has expired.`
    : `[PTT Live Cooldown] Last live test ran too recently. Wait ${remainingLabel} before connecting to PTT again (5m minimum cooldown), or pass PTT_LIVE_FORCE=1 to override explicitly.`;

  return {
    allowed: force,
    forced: force,
    remainingMs,
    kind: state.kind,
    reason,
    state,
  };
}

export function recordLiveRunStart(opts?: {
  now?: number;
  filePath?: string;
  cooldownMs?: number;
}): LiveCooldownState {
  const now = opts?.now ?? Date.now();
  const cooldownMs = opts?.cooldownMs ?? DEFAULT_LIVE_COOLDOWN_MS;
  const state: LiveCooldownState = {
    lastRunAt: now,
    blockedUntil: now + cooldownMs,
    kind: 'normal',
  };
  writeLiveCooldownState(state, opts?.filePath);
  return state;
}

export function recordLiveRunBlocked(
  reason: string,
  opts?: {
    now?: number;
    filePath?: string;
    blockMs?: number;
    kind?: 'ddos_bot' | 'rate_limit';
  },
): LiveCooldownState {
  const now = opts?.now ?? Date.now();
  const blockMs = opts?.blockMs ?? DDOS_LIVE_COOLDOWN_MS;
  const state: LiveCooldownState = {
    lastRunAt: now,
    blockedUntil: now + blockMs,
    kind: opts?.kind ?? 'ddos_bot',
    reason,
  };
  writeLiveCooldownState(state, opts?.filePath);
  return state;
}

/**
 * In-process circuit breaker and single-login WebSocket budget guard for `live.integration.test.ts`.
 * - Tracks `pttBlockedError`: once ANY login or test hits a PTT DDoS/BOT or rate-limit error,
 *   persists a 60-minute cooldown file and refuses all further WebSocket opens and BBS ops.
 * - Enforces strictly 1 WebSocket connection in standard runs (`allowRelogin: false`).
 */
export class LiveCircuitBreaker {
  public pttBlockedError: string | null = null;
  private wsOpenCount = 0;
  private readonly maxWsConnections: number;
  private readonly filePath: string;
  private readonly now: () => number;
  private readonly blockMs: number;

  constructor(opts?: {
    allowRelogin?: boolean;
    maxWsConnections?: number;
    filePath?: string;
    now?: () => number;
    blockMs?: number;
  }) {
    this.maxWsConnections =
      opts?.maxWsConnections ?? (opts?.allowRelogin ? Number.POSITIVE_INFINITY : 1);
    this.filePath = getLiveCooldownFilePath(opts?.filePath);
    this.now = opts?.now ?? (() => Date.now());
    this.blockMs = opts?.blockMs ?? DDOS_LIVE_COOLDOWN_MS;
  }

  get isBlocked(): boolean {
    return this.pttBlockedError !== null;
  }

  get openCount(): number {
    return this.wsOpenCount;
  }

  assertNotBlocked(context = 'live PTT test'): void {
    if (this.pttBlockedError !== null) {
      throw new Error(
        `[PTT Circuit Breaker] Aborting ${context} without connecting — earlier PTT block detected: ${this.pttBlockedError}`,
      );
    }
  }

  assertCanOpenWebSocket(): void {
    this.assertNotBlocked('WebSocket connection');
    if (this.wsOpenCount >= this.maxWsConnections) {
      throw new Error(
        `[PTT Single-Login Guard] Refused to open WebSocket #${this.wsOpenCount + 1} (limit=${this.maxWsConnections}). Standard npm run test:live allows strictly 1 shared login; set PTT_LIVE_RELOGIN_TEST=1 only when explicitly testing reconnect/dual-session flows.`,
      );
    }
    this.wsOpenCount += 1;
  }

  tripIfBlocked(err: unknown): boolean {
    const classified = classifyPttLiveBlockError(err);
    if (!classified.isBlock) return false;
    if (this.pttBlockedError === null) {
      this.pttBlockedError = classified.message;
    }
    recordLiveRunBlocked(classified.message, {
      now: this.now(),
      filePath: this.filePath,
      blockMs: this.blockMs,
      kind: classified.kind ?? 'ddos_bot',
    });
    return true;
  }
}
