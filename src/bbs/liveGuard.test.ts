import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkLiveCooldown,
  classifyPttLiveBlockError,
  DDOS_LIVE_COOLDOWN_MS,
  DEFAULT_LIVE_COOLDOWN_MS,
  formatRemainingDuration,
  isPttBlockError,
  LIVE_COOLDOWN_FILENAME,
  LiveCircuitBreaker,
  readLiveCooldownState,
  recordLiveRunBlocked,
  recordLiveRunStart,
} from './liveGuard';

describe('liveGuard — PTT anti-DDoS cooldown & circuit-breaker guardrails', () => {
  let tempDir: string;
  let cooldownFile: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'minptt-live-guard-test-'));
    cooldownFile = join(tempDir, LIVE_COOLDOWN_FILENAME);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('classifies raw PTT DDoS/BOT screens, translated session messages, and rate-limit errors', () => {
    expect(
      classifyPttLiveBlockError(
        new Error('[PTT DDoS/BOT 偵測系統] 疑似不當連續登入，暫停連線約 15 分鐘後恢復'),
      ),
    ).toMatchObject({ isBlock: true, kind: 'ddos_bot' });

    expect(
      classifyPttLiveBlockError(
        new Error(
          'PTT 防護系統暫停連線（約 30 分鐘後恢復），已暫停自動重連以避免延長限制，請稍後再試',
        ),
      ),
    ).toMatchObject({ isBlock: true, kind: 'ddos_bot' });

    expect(
      classifyPttLiveBlockError(
        new Error(
          'PTT 防護系統偵測到頻繁連線而暫停登入，已暫停自動重連以避免延長限制，請稍後再試',
        ),
      ),
    ).toMatchObject({ isBlock: true, kind: 'ddos_bot' });

    expect(classifyPttLiveBlockError(new Error('登入太頻繁，請稍候再試'))).toMatchObject({
      isBlock: true,
      kind: 'rate_limit',
    });

    expect(isPttBlockError(new Error('請勿頻繁登入'))).toBe(true);
    expect(isPttBlockError(new Error('找不到文章代碼 #1a2b3c4d'))).toBe(false);
    expect(isPttBlockError(new Error('網路逾時'))).toBe(false);
  });

  it('enforces 5-minute default cooldown between live runs unless PTT_LIVE_FORCE=1 is passed', () => {
    const t0 = 1_700_000_000_000;

    // First run: no cooldown file yet -> allowed
    expect(checkLiveCooldown({ now: t0, filePath: cooldownFile })).toMatchObject({
      allowed: true,
      forced: false,
      remainingMs: 0,
    });

    // Record run start -> 5-minute cooldown active
    const started = recordLiveRunStart({ now: t0, filePath: cooldownFile });
    expect(started.blockedUntil).toBe(t0 + DEFAULT_LIVE_COOLDOWN_MS);
    expect(started.kind).toBe('normal');

    // 2 minutes later -> blocked without force
    const check2m = checkLiveCooldown({ now: t0 + 2 * 60_000, filePath: cooldownFile });
    expect(check2m.allowed).toBe(false);
    expect(check2m.forced).toBe(false);
    expect(check2m.remainingMs).toBe(3 * 60_000);
    expect(check2m.reason).toContain('3m');
    expect(check2m.reason).toContain('PTT_LIVE_FORCE=1');

    // 2 minutes later WITH force -> allowed with warning metadata
    const forced = checkLiveCooldown({
      now: t0 + 2 * 60_000,
      force: true,
      filePath: cooldownFile,
    });
    expect(forced.allowed).toBe(true);
    expect(forced.forced).toBe(true);
    expect(forced.remainingMs).toBe(3 * 60_000);

    // After 5 minutes -> allowed automatically
    const after5m = checkLiveCooldown({
      now: t0 + DEFAULT_LIVE_COOLDOWN_MS,
      filePath: cooldownFile,
    });
    expect(after5m.allowed).toBe(true);
    expect(after5m.remainingMs).toBe(0);
  });

  it('enforces immediate 60-minute block when the previous run hit a DDoS/BOT error', () => {
    const t0 = 1_700_000_000_000;

    const blocked = recordLiveRunBlocked('[PTT DDoS/BOT 偵測系統] 暫停連線', {
      now: t0,
      filePath: cooldownFile,
      kind: 'ddos_bot',
    });
    expect(blocked.blockedUntil).toBe(t0 + DDOS_LIVE_COOLDOWN_MS);

    // 10 minutes later (past normal 5m cooldown) -> STILL blocked for 50m more
    const check10m = checkLiveCooldown({ now: t0 + 10 * 60_000, filePath: cooldownFile });
    expect(check10m.allowed).toBe(false);
    expect(check10m.kind).toBe('ddos_bot');
    expect(check10m.remainingMs).toBe(50 * 60_000);
    expect(check10m.reason).toContain('60m lockout protection');
    expect(check10m.reason).toContain('50m');

    // After full 60 minutes -> allowed again
    const check60m = checkLiveCooldown({
      now: t0 + DDOS_LIVE_COOLDOWN_MS,
      filePath: cooldownFile,
    });
    expect(check60m.allowed).toBe(true);
  });

  it('ignores malformed cooldown files gracefully instead of crashing', () => {
    writeFileSync(cooldownFile, '{not valid json', 'utf8');
    expect(readLiveCooldownState(cooldownFile)).toBeNull();
    expect(checkLiveCooldown({ now: 1_700_000_000_000, filePath: cooldownFile }).allowed).toBe(
      true,
    );
  });

  it('trips LiveCircuitBreaker on DDoS/BOT or rate-limit errors, persists 60m block, and blocks all further ops/WebSockets', () => {
    let fakeNow = 1_700_000_000_000;
    const breaker = new LiveCircuitBreaker({
      allowRelogin: true,
      filePath: cooldownFile,
      now: () => fakeNow,
    });

    // Non-block error does NOT trip the circuit breaker
    expect(breaker.tripIfBlocked(new Error('找不到文章代碼 #12345678'))).toBe(false);
    expect(breaker.isBlocked).toBe(false);
    expect(breaker.pttBlockedError).toBeNull();
    expect(() => breaker.assertNotBlocked('next test')).not.toThrow();

    // First WebSocket open succeeds
    expect(() => breaker.assertCanOpenWebSocket()).not.toThrow();
    expect(breaker.openCount).toBe(1);

    // DDoS/BOT error trips the circuit breaker immediately and writes 60m cooldown file
    const tripped = breaker.tripIfBlocked(new Error('[PTT DDoS/BOT 偵測系統] 暫停連線'));
    expect(tripped).toBe(true);
    expect(breaker.isBlocked).toBe(true);
    expect(breaker.pttBlockedError).toContain('DDoS/BOT');

    // Remaining tests & WebSocket opens fail-fast WITHOUT incrementing openCount
    expect(() => breaker.assertNotBlocked('remaining test')).toThrow(/Circuit Breaker/);
    expect(() => breaker.assertCanOpenWebSocket()).toThrow(/Circuit Breaker/);
    expect(breaker.openCount).toBe(1);

    // Persisted 60m cooldown blocks a fresh run started 15 minutes later
    fakeNow += 15 * 60_000;
    const nextRun = checkLiveCooldown({ now: fakeNow, filePath: cooldownFile });
    expect(nextRun.allowed).toBe(false);
    expect(nextRun.kind).toBe('ddos_bot');
    expect(nextRun.remainingMs).toBe(45 * 60_000);
  });

  it('enforces strictly 1 shared WebSocket connection in standard mode (allowRelogin: false)', () => {
    const breaker = new LiveCircuitBreaker({
      allowRelogin: false,
      filePath: cooldownFile,
    });

    expect(() => breaker.assertCanOpenWebSocket()).not.toThrow();
    expect(breaker.openCount).toBe(1);

    // Any accidental second login/WebSocket in standard mode is refused before connecting
    expect(() => breaker.assertCanOpenWebSocket()).toThrow(/Single-Login Guard/);
    expect(() => breaker.assertCanOpenWebSocket()).toThrow(/PTT_LIVE_RELOGIN_TEST=1/);
    expect(breaker.openCount).toBe(1);
  });

  it('formats remaining durations clearly', () => {
    expect(formatRemainingDuration(45_000)).toBe('45s');
    expect(formatRemainingDuration(5 * 60_000)).toBe('5m');
    expect(formatRemainingDuration(59 * 60_000 + 12_300)).toBe('59m 13s');
  });
});
