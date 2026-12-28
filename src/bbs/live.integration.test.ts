import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import NodeWebSocket from 'ws';
import { articleIdToAid } from '../../shared/aid';
import { selectUnifiedHotScanBoards } from '../../shared/hotRank';
import {
  getArticleDetail,
  getBoardArticles,
  getHotArticles,
  getHotBoards,
} from '../../server/pttClient';
import {
  checkLiveCooldown,
  LiveCircuitBreaker,
  recordLiveRunStart,
} from './liveGuard';
import { PttBbsSession } from './session';

const RUN_LIVE = process.env.PTT_LIVE_TEST === '1';
// Standard `npm run test:live` is strictly capped to 1 single shared BBS login in `beforeAll`.
// Any test requiring additional logins, disconnect-and-relogin, or dual simultaneous sessions
// risks triggering PTT's `[PTT DDoS/BOT 偵測系統]` account/IP lockout and is therefore gated
// behind explicit opt-in `PTT_LIVE_RELOGIN_TEST=1`.
const RUN_LIVE_RELOGIN = RUN_LIVE && process.env.PTT_LIVE_RELOGIN_TEST === '1';
const FORCE_LIVE = process.env.PTT_LIVE_FORCE === '1';

function loadPttCredentials(): { username: string; password: string } | null {
  const envUser = process.env.PTT_USERNAME?.trim();
  const envPass = process.env.PTT_PASSWORD?.trim();
  if (envUser && envPass) {
    return { username: envUser, password: envPass };
  }

  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return null;

  const lines = readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  // Support standard KEY=VALUE .env format
  const kv: Record<string, string> = {};
  for (const line of lines) {
    const eq = line.indexOf('=');
    if (eq > 0) {
      const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
      const val = line
        .slice(eq + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      kv[key] = val;
    }
  }
  const kvUser = kv.PTT_USERNAME || kv.PTT_USER || kv.PTT_ID;
  const kvPass = kv.PTT_PASSWORD || kv.PTT_PASS;
  if (kvUser && kvPass) {
    return { username: kvUser, password: kvPass };
  }

  // Also support compact 2-line format (line 1 = username, line 2 = password)
  if (lines.length >= 2 && !lines[0].includes('=') && !lines[1].includes('=')) {
    return { username: lines[0], password: lines[1] };
  }

  return null;
}

/**
 * Browser-compatible WebSocket shim backed by Node `ws` that injects PTT's required
 * `Origin: https://term.ptt.cc` header, matching MinPtt's native Android/iOS transport.
 * Enforces the anti-DDoS circuit breaker and single-login connection budget BEFORE
 * opening any socket to `wss://ws.ptt.cc/bbs`.
 */
function installDirectPttWebSocketShim(circuitBreaker: LiveCircuitBreaker): () => void {
  const OriginalWs = globalThis.WebSocket;
  const OriginalWindow = globalThis.window;

  class DirectPttWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    binaryType = 'arraybuffer';
    onopen: ((ev?: unknown) => void) | null = null;
    onmessage: ((ev: { data: ArrayBuffer | string }) => void) | null = null;
    onerror: ((ev?: unknown) => void) | null = null;
    onclose: ((ev?: unknown) => void) | null = null;
    private readonly inner: NodeWebSocket;

    constructor(_url: string) {
      circuitBreaker.assertCanOpenWebSocket();
      this.inner = new NodeWebSocket('wss://ws.ptt.cc/bbs', {
        origin: 'https://term.ptt.cc',
        headers: {
          'User-Agent': 'MinPtt-LiveTest/1.0',
        },
      });
      this.inner.binaryType = 'arraybuffer';
      this.inner.on('open', () => this.onopen?.({}));
      this.inner.on('message', (data: NodeWebSocket.RawData) => {
        if (data instanceof ArrayBuffer) {
          this.onmessage?.({ data });
        } else if (Buffer.isBuffer(data)) {
          const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
          this.onmessage?.({ data: ab as ArrayBuffer });
        } else {
          this.onmessage?.({ data: String(data) });
        }
      });
      this.inner.on('error', (err) => this.onerror?.(err));
      this.inner.on('close', () => this.onclose?.({}));
    }

    get readyState(): number {
      return this.inner.readyState;
    }

    send(data: ArrayBuffer | Uint8Array | string): void {
      if (this.inner.readyState === NodeWebSocket.OPEN) {
        this.inner.send(data);
      }
    }

    close(): void {
      try {
        this.inner.close();
      } catch {
        // ignore
      }
    }
  }

  (globalThis as unknown as Record<string, unknown>).WebSocket = DirectPttWebSocket;
  if (typeof globalThis.window === 'undefined') {
    (globalThis as unknown as Record<string, unknown>).window = {
      location: { protocol: 'https:', host: 'ws.ptt.cc' },
      localStorage: {
        getItem: (k: string) => (k === 'minptt_analytics_opt_out' ? '1' : null),
        setItem: () => {},
        removeItem: () => {},
      },
    };
  }

  return () => {
    (globalThis as unknown as Record<string, unknown>).WebSocket = OriginalWs;
    (globalThis as unknown as Record<string, unknown>).window = OriginalWindow;
  };
}

/**
 * Poll www.ptt.cc for a newly published post or reply.
 * Queries `/bbs/<board>/search?q=<uniqueToken>` (brand-new URL -> instant cache miss on www.ptt.cc)
 * alongside `/bbs/<board>/index.html` (whose server-side cache refreshes roughly every ~60s).
 */
async function pollForArticleOnBoard(
  board: string,
  token: string,
  timeoutMs = 75_000,
): Promise<{ id: string; aid: string; title: string; elapsedMs: number }> {
  const start = Date.now();
  const deadline = start + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt++;
    // Unique search query bypasses www.ptt.cc's ~60s index.html page cache
    try {
      const searchRes = await getBoardArticles({
        board,
        query: token,
        over18: true,
        refresh: true,
      });
      const searchMatch = searchRes.articles.find((a) => a.title.includes(token));
      if (searchMatch) {
        const aid = searchMatch.aid || articleIdToAid(searchMatch.id) || '';
        return {
          id: searchMatch.id,
          aid,
          title: searchMatch.title,
          elapsedMs: Date.now() - start,
        };
      }
    } catch {
      // Fall through to index.html check
    }

    if (attempt % 2 === 1) {
      const parsed = await getBoardArticles({ board, over18: true, refresh: true });
      const match = parsed.articles.find((a) => a.title.includes(token));
      if (match) {
        const aid = match.aid || articleIdToAid(match.id) || '';
        return { id: match.id, aid, title: match.title, elapsedMs: Date.now() - start };
      }
    }
    await new Promise((r) => setTimeout(r, 1_500));
  }
  throw new Error(`Published article containing "${token}" did not appear on www.ptt.cc/bbs/${board}`);
}

/**
 * Poll www.ptt.cc via `getArticleDetail(..., { refresh: true })` (which hydrates PTT's
 * `/v1/longpoll` + `/poll` live push stream, bypassing the 900s static HTML cache).
 */
async function pollForPushOnArticle(
  board: string,
  articleId: string,
  expectedSubstrings: string[],
  timeoutMs = 20_000,
): Promise<{ elapsedMs: number; pushCount: number }> {
  const start = Date.now();
  const deadline = start + timeoutMs;
  while (Date.now() < deadline) {
    const detail = await getArticleDetail({ board, articleId, over18: true, refresh: true });
    const allPresent = expectedSubstrings.every((needle) =>
      detail.pushes.some((p) => p.content.includes(needle)),
    );
    if (allPresent) {
      return { elapsedMs: Date.now() - start, pushCount: detail.pushes.length };
    }
    await new Promise((r) => setTimeout(r, 1_200));
  }
  throw new Error(
    `Push(es) matching [${expectedSubstrings.join(', ')}] did not appear on ${board}/${articleId}`,
  );
}

/**
 * Performs a single guarded login attempt with NO retry loop.
 * Retrying after PTT returns a DDoS/BOT or `登入太頻繁` error extends PTT's lockout timer,
 * so any block error immediately trips the global circuit breaker and persists a 60m cooldown.
 */
async function loginOnceGuarded(
  session: PttBbsSession,
  username: string,
  password: string,
  circuitBreaker: LiveCircuitBreaker,
  opts?: { autoKeepDuplicate?: boolean },
): Promise<void> {
  circuitBreaker.assertNotBlocked('login');
  try {
    await session.login(username, password, {
      remember: false,
      autoKeepDuplicate: opts?.autoKeepDuplicate ?? true,
    });
  } catch (err) {
    circuitBreaker.tripIfBlocked(err);
    throw err;
  }
}

const creds = RUN_LIVE ? loadPttCredentials() : null;

describe.skipIf(!RUN_LIVE || !creds)(
  'Live PTT E2E (post, push, reply, edit title/body, delete, favorites move, hot feed, mail read, NBA ANSI)',
  () => {
    const circuitBreaker = new LiveCircuitBreaker({ allowRelogin: RUN_LIVE_RELOGIN });
    let pttBlockedError: string | null = null;
    let restoreShim: (() => void) | null = null;
    let session: PttBbsSession | null = null;
    let createdArticle: { id: string; aid: string; title: string; elapsedMs: number } | null = null;
    let createdReply: { id: string; aid: string; title: string; elapsedMs: number } | null = null;
    let syncedFavorites: string[] = [];
    const pendingCleanupAids = new Set<string>();
    const runToken = `e2e${Date.now().toString(36).slice(-5)}`;

    async function runGuarded<T>(label: string, fn: () => Promise<T>): Promise<T> {
      circuitBreaker.assertNotBlocked(label);
      try {
        return await fn();
      } catch (err) {
        if (circuitBreaker.tripIfBlocked(err)) {
          pttBlockedError = circuitBreaker.pttBlockedError;
          console.error(
            `[live-e2e] PTT block detected during "${label}" — circuit breaker tripped (60m cooldown recorded): ${pttBlockedError}`,
          );
        }
        throw err;
      }
    }

    beforeAll(async () => {
      const cooldown = checkLiveCooldown({ force: FORCE_LIVE });
      if (!cooldown.allowed) {
        pttBlockedError = cooldown.reason;
        throw new Error(
          cooldown.reason ??
            '[PTT Live Cooldown] Refusing to connect to PTT during cooldown window.',
        );
      }
      if (cooldown.forced && cooldown.reason) {
        console.warn(`[live-e2e] PTT_LIVE_FORCE=1 override active: ${cooldown.reason}`);
      }

      // Record cooldown timestamp BEFORE opening any socket so aborted/failed runs still cool down
      recordLiveRunStart();
      restoreShim = installDirectPttWebSocketShim(circuitBreaker);
      session = new PttBbsSession();
      try {
        await loginOnceGuarded(session, creds!.username, creds!.password, circuitBreaker, {
          autoKeepDuplicate: true,
        });
      } catch (err) {
        if (circuitBreaker.isBlocked) {
          pttBlockedError = circuitBreaker.pttBlockedError;
        }
        throw err;
      }
    }, 45_000);

    beforeEach((ctx) => {
      if (pttBlockedError || circuitBreaker.isBlocked) {
        console.warn(
          `[live-e2e] Skipping "${ctx.task.name}" — PTT circuit breaker tripped: ${pttBlockedError ?? circuitBreaker.pttBlockedError}`,
        );
        ctx.skip();
      }
    });

    afterAll(async () => {
      // Best-effort cleanup ONLY over the already-authenticated shared session.
      // NEVER attempt a fresh login during teardown, especially if PTT blocked the run.
      if (
        pendingCleanupAids.size > 0 &&
        !pttBlockedError &&
        !circuitBreaker.isBlocked &&
        session?.getSnapshot().isAuthenticated
      ) {
        for (const aid of Array.from(pendingCleanupAids)) {
          try {
            await session.deleteArticle('Test', aid);
            pendingCleanupAids.delete(aid);
          } catch (err) {
            if (circuitBreaker.tripIfBlocked(err)) {
              pttBlockedError = circuitBreaker.pttBlockedError;
              break;
            }
            // ignore non-block cleanup failure during teardown
          }
        }
      }
      session?.disconnect(false);
      restoreShim?.();
    }, 45_000);

    it(
      'posts a new article to Test board, returns its #AID/articleId, and verifies it appears on www.ptt.cc',
      async () =>
        runGuarded('postArticle', async () => {
          const published = await session!.postArticle({
            board: 'Test',
            category: '測試',
            title: `MinPtt ${runToken}`,
            body: `MinPtt automated live E2E test (${runToken}).\nTesting post + single/multi push + reply + delete + favorites + mail.`,
          });
          if (published.aid) {
            pendingCleanupAids.add(published.aid);
          }
          console.log(
            `[live-e2e] postArticle returned aid=${published.aid ?? 'none'} articleId=${published.articleId ?? 'none'}`,
          );

          createdArticle = await pollForArticleOnBoard('Test', runToken, 75_000);
          if (createdArticle.aid) {
            pendingCleanupAids.add(createdArticle.aid);
          }
          console.log(
            `[live-e2e] Post ${createdArticle.id} (${createdArticle.aid}) appeared in ${createdArticle.elapsedMs}ms`,
          );
          expect(createdArticle.id).toMatch(/^M\.\d+\.A\.[0-9A-F]{3}$/);
          expect(createdArticle.aid).toMatch(/^#[A-Za-z0-9_-]{8}$/);
          expect(published.aid).toBe(createdArticle.aid);
          expect(published.articleId).toBe(createdArticle.id);
        }),
      95_000,
    );

    it(
      'pushes a single-line comment to the Test article and sees it immediately via live push hydration',
      async () =>
        runGuarded('pushArticle-single', async () => {
          expect(createdArticle).not.toBeNull();
          const pushToken = `s-${runToken}`;
          const sentLines = await session!.pushArticle(
            'Test',
            createdArticle!.aid,
            'arrow',
            `單行推文 ${pushToken}`,
          );
          expect(sentLines).toBe(1);

          const verified = await pollForPushOnArticle('Test', createdArticle!.id, [pushToken], 20_000);
          console.log(
            `[live-e2e] Single-line push visible in ${verified.elapsedMs}ms (total pushes: ${verified.pushCount})`,
          );
          expect(verified.pushCount).toBeGreaterThanOrEqual(1);
        }),
      45_000,
    );

    it(
      'auto-splits a long comment into multiple push lines and verifies all segments land on PTT',
      async () =>
        runGuarded('pushArticle-multi', async () => {
          expect(createdArticle).not.toBeNull();
          const headToken = `mh-${runToken}`;
          const tailToken = `mt-${runToken}`;
          const longComment = `${headToken} 自動拆行長推文測試超過三十四位元組上限驗證 ${tailToken}`;

          const sentLines = await session!.pushArticle(
            'Test',
            createdArticle!.aid,
            'arrow',
            longComment,
          );
          expect(sentLines).toBeGreaterThanOrEqual(2);

          const verified = await pollForPushOnArticle(
            'Test',
            createdArticle!.id,
            [headToken, tailToken],
            20_000,
          );
          console.log(
            `[live-e2e] Multi-line push (${sentLines} lines) visible in ${verified.elapsedMs}ms (total pushes: ${verified.pushCount})`,
          );
          expect(verified.pushCount).toBeGreaterThanOrEqual(3);
        }),
      60_000,
    );

    it(
      'replies to the Test article, returns its #AID/articleId, and verifies the reply appears on Test board',
      async () =>
        runGuarded('replyArticle', async () => {
          expect(createdArticle).not.toBeNull();
          const replyToken = `r${runToken}`;
          const replyPublished = await session!.replyArticle({
            board: 'Test',
            aid: createdArticle!.aid,
            title: `Re: [測試] MinPtt ${replyToken}`,
            body: `MinPtt reply E2E (${replyToken}).`,
            quoteOriginal: false,
          });
          if (replyPublished.aid) {
            pendingCleanupAids.add(replyPublished.aid);
          }
          console.log(
            `[live-e2e] replyArticle returned aid=${replyPublished.aid ?? 'none'} articleId=${replyPublished.articleId ?? 'none'}`,
          );

          const replyArt = await pollForArticleOnBoard('Test', replyToken, 75_000);
          if (replyArt.aid) {
            pendingCleanupAids.add(replyArt.aid);
          }
          createdReply = replyArt;
          console.log(
            `[live-e2e] Reply ${replyArt.id} (${replyArt.aid}) "${replyArt.title}" appeared in ${replyArt.elapsedMs}ms`,
          );
          expect(replyArt.id).not.toBe(createdArticle!.id);
          expect(replyPublished.aid).toBe(replyArt.aid);
          expect(replyPublished.articleId).toBe(replyArt.id);
          expect(replyArt.title).toBe(`Re: [測試] MinPtt ${replyToken}`);
        }),
      95_000,
    );

    it(
      'syncs PTT favorites deterministically, verifies cross-page moves and immediate refresh queue (reconnect .fav check gated by PTT_LIVE_RELOGIN_TEST=1)',
      async () =>
        runGuarded('favorites', async () => {
          const firstFavs = await session!.fetchFavorites({ force: true });
          expect(Array.isArray(firstFavs)).toBe(true);
          expect(session!.getCachedFavorites()).toEqual(firstFavs);
          syncedFavorites = [...firstFavs];

          const secondFavs = await session!.fetchFavorites({ force: true });
          expect(secondFavs).toEqual(firstFavs);
          console.log(
            `[live-e2e] Favorites synced deterministically on 1st & 2nd try: ${firstFavs.length} boards`,
          );

          const alreadyHasTest = firstFavs.some((b) => b.toLowerCase() === 'test');
          if (!alreadyHasTest) {
            let added = false;
            try {
              await session!.addFavoriteBoard('Test');
              added = true;

              const afterAdd = await session!.fetchFavorites({ force: true });
              expect(afterAdd.some((b) => b.toLowerCase() === 'test')).toBe(true);
              expect(afterAdd.length).toBe(firstFavs.length + 1);

              // 1. Cross-page UP: last slot (page 3) -> index 0 (page 1)
              const movedUp = await session!.moveFavoriteBoard('Test', 0);
              expect(movedUp[0]?.toLowerCase()).toBe('test');
              expect(movedUp.slice(1)).toEqual(firstFavs);

              const persistedUp = await session!.fetchFavorites({ force: true });
              expect(persistedUp).toEqual(movedUp);
              expect(persistedUp[0]?.toLowerCase()).toBe('test');

              // 2. Cross-page DOWN: index 0 (page 1) -> index 25 (page 2, or last index if smaller)
              const page2Idx = Math.min(25, persistedUp.length - 1);
              const movedPage2 = await session!.moveFavoriteBoard('Test', page2Idx);
              expect(movedPage2[page2Idx]?.toLowerCase()).toBe('test');

              const persistedPage2 = await session!.fetchFavorites({ force: true });
              expect(persistedPage2).toEqual(movedPage2);
              expect(persistedPage2[page2Idx]?.toLowerCase()).toBe('test');
              expect(persistedPage2.filter((b) => b.toLowerCase() !== 'test')).toEqual(firstFavs);

              // 3. Immediate pull-to-refresh race: queue moveFavoriteBoard('Test', 1) AND
              //    immediately fire fetchFavorites({ force: true }) without awaiting in between!
              const targetIdx1 = Math.min(1, persistedPage2.length - 1);
              const [movedTo1, immediateRefresh] = await Promise.all([
                session!.moveFavoriteBoard('Test', targetIdx1),
                session!.fetchFavorites({ force: true }),
              ]);
              expect(movedTo1[targetIdx1]?.toLowerCase()).toBe('test');
              expect(immediateRefresh).toEqual(movedTo1);
              expect(immediateRefresh[targetIdx1]?.toLowerCase()).toBe('test');

              // 4. Optional fresh reconnect persistence check: disconnect() + brand-new login()
              //    Gated behind PTT_LIVE_RELOGIN_TEST=1 because extra logins risk PTT's
              //    `[PTT DDoS/BOT 偵測系統]` lockout during standard single-login runs.
              if (RUN_LIVE_RELOGIN) {
                session!.disconnect(false);
                expect(session!.getCachedFavorites()).toBeNull();
                await loginOnceGuarded(session!, creds!.username, creds!.password, circuitBreaker, {
                  autoKeepDuplicate: true,
                });

                const afterReconnect = await session!.fetchFavorites({ force: true });
                expect(afterReconnect[targetIdx1]?.toLowerCase()).toBe('test');
                expect(afterReconnect).toEqual(movedTo1);
                expect(afterReconnect.filter((b) => b.toLowerCase() !== 'test')).toEqual(firstFavs);
              }

              // 5. Cleanup & exact restoration check
              await session!.removeFavoriteBoard('Test');
              added = false;

              const afterRemove = await session!.fetchFavorites({ force: true });
              expect(afterRemove.some((b) => b.toLowerCase() === 'test')).toBe(false);
              expect(afterRemove).toEqual(firstFavs);
              console.log(
                `[live-e2e] Cross-page fav round-trip ('Test' add -> 0 -> ${page2Idx} -> immediate refresh at ${targetIdx1}${RUN_LIVE_RELOGIN ? ' -> disconnect/login persist' : ''} -> remove -> exact ${firstFavs.length}-board restore) PASSED`,
              );
            } finally {
              // Only attempt cleanup over the active session; never re-login inside finally
              if (
                added &&
                !pttBlockedError &&
                !circuitBreaker.isBlocked &&
                session!.getSnapshot().isAuthenticated
              ) {
                await session!.removeFavoriteBoard('Test').catch(() => {});
              }
            }
          } else {
            console.log(
              `[live-e2e] Skipped two-way 'Test' round-trip because 'Test' is already in favorites`,
            );
          }
        }),
      120_000,
    );

    it(
      'adds and removes native favorite separators (mid-list L and bottom L+M) and restores exact favoriteTree',
      async () =>
        runGuarded('favorites-separator', async () => {
          const initial = await session!.fetchFavoriteTree({ force: true });
          const countKind = (
            nodes: typeof initial.tree,
            kind: 'folder' | 'separator',
          ): number => nodes.filter((n) => n.kind === kind).length;
          const initFolders = countKind(initial.tree, 'folder');
          const initSeps = countKind(initial.tree, 'separator');
          console.log(
            `[live-e2e] Initial favoriteTree: boards=${initial.boards.length}, topNodes=${initial.tree.length}, folders=${initFolders}, separators=${initSeps}`,
          );

          const isConnected = () =>
            !pttBlockedError &&
            !circuitBreaker.isBlocked &&
            session!.getSnapshot().isAuthenticated;

          const firstBoardIdx = initial.tree.findIndex((n) => n.kind === 'board');
          const firstBoard =
            firstBoardIdx >= 0 && initial.tree[firstBoardIdx].kind === 'board'
              ? initial.tree[firstBoardIdx].board
              : null;

          // 1. Mid-list insert right after the first top-level board (single 'L' keystroke when not last)
          if (firstBoard) {
            let pendingMidOrdinal: number | null = null;
            let pendingMidExpected: { prevBoard: string | null; nextBoard: string | null } | undefined;
            try {
              const afterMid = await session!.addFavoriteSeparator(firstBoard, 'after');
              pendingMidOrdinal = initial.tree
                .slice(0, firstBoardIdx + 1)
                .filter((n) => n.kind === 'separator').length;
              let nextBoardAfter: string | null = null;
              for (let i = firstBoardIdx + 1; i < initial.tree.length; i++) {
                const n = initial.tree[i];
                if (n.kind === 'board') {
                  nextBoardAfter = n.board;
                  break;
                }
              }
              pendingMidExpected = { prevBoard: firstBoard, nextBoard: nextBoardAfter };
              expect(countKind(afterMid.tree, 'separator')).toBe(initSeps + 1);
              expect(afterMid.tree[firstBoardIdx + 1]?.kind).toBe('separator');

              const verifiedMid = await session!.fetchFavoriteTree({ force: true });
              expect(countKind(verifiedMid.tree, 'separator')).toBe(initSeps + 1);
              expect(verifiedMid.tree[firstBoardIdx + 1]?.kind).toBe('separator');

              await session!.removeFavoriteSeparator(pendingMidOrdinal, pendingMidExpected);
              pendingMidOrdinal = null;
              console.log('[live-e2e] Mid-list separator add -> persist verify -> remove PASSED');
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (msg.includes('已達上限')) {
                console.log('[live-e2e] Skipped separator round-trip: PTT separator quota full');
                return;
              }
              throw err;
            } finally {
              if (pendingMidOrdinal !== null && isConnected()) {
                await session!
                  .removeFavoriteSeparator(pendingMidOrdinal, pendingMidExpected)
                  .catch(() => {});
              }
            }
          }

          // 2. Append at very bottom (tests 'L' + 'M' when last entry is not a separator)
          let pendingEndOrdinal: number | null = null;
          let pendingEndPrevBoard: string | null = null;
          for (let i = initial.tree.length - 1; i >= 0; i--) {
            const n = initial.tree[i];
            if (n.kind === 'board') {
              pendingEndPrevBoard = n.board;
              break;
            }
          }
          try {
            const afterEnd = await session!.addFavoriteSeparator(null, 'after');
            pendingEndOrdinal = initSeps;
            expect(countKind(afterEnd.tree, 'separator')).toBe(initSeps + 1);
            expect(afterEnd.tree[afterEnd.tree.length - 1]?.kind).toBe('separator');

            const verifiedEnd = await session!.fetchFavoriteTree({ force: true });
            expect(countKind(verifiedEnd.tree, 'separator')).toBe(initSeps + 1);
            expect(verifiedEnd.tree[verifiedEnd.tree.length - 1]?.kind).toBe('separator');

            await session!.removeFavoriteSeparator(pendingEndOrdinal, {
              prevBoard: pendingEndPrevBoard,
              nextBoard: null,
            });
            pendingEndOrdinal = null;
            console.log('[live-e2e] Bottom separator append -> persist verify -> remove PASSED');
          } finally {
            if (pendingEndOrdinal !== null && isConnected()) {
              await session!
                .removeFavoriteSeparator(pendingEndOrdinal, {
                  prevBoard: pendingEndPrevBoard,
                  nextBoard: null,
                })
                .catch(() => {});
            }
          }

          // 3. Confirm exact restoration of user's real favoriteTree
          const restored = await session!.fetchFavoriteTree({ force: true });
          expect(restored.boards).toEqual(initial.boards);
          expect(restored.tree).toEqual(initial.tree);
          console.log('[live-e2e] Exact favoriteTree restoration verified');
        }),
      120_000,
    );

    it(
      'generates a rich live unified Hot Feed across multiple active favorite boards from real synced PTT favorites',
      async () =>
        runGuarded('hot-feed', async () => {
          const liveFavs =
            syncedFavorites.length > 0
              ? syncedFavorites
              : await session!.fetchFavorites({ force: true });
          expect(liveFavs.length).toBeGreaterThan(0);

          const liveHotBoards = await getHotBoards(true);
          expect(liveHotBoards.length).toBeGreaterThan(20);

          const selectedBoards = selectUnifiedHotScanBoards({
            hotBoards: liveHotBoards,
            favorites: liveFavs,
          });
          expect(selectedBoards.length).toBeGreaterThanOrEqual(16);

          const hotRes = await getHotArticles({
            mode: 'unified',
            favorites: liveFavs,
            over18: true,
            refresh: true,
          });
          const favSet = new Set(liveFavs.map((b) => b.toLowerCase()));
          const favArticles = hotRes.articles.filter((a) => favSet.has(a.board.toLowerCase()));
          const distinctFavBoards = new Set(favArticles.map((a) => a.board.toLowerCase()));

          console.log(
            `[live-e2e] Live Hot Feed with ${liveFavs.length} synced favorites: total=${hotRes.articles.length} articles, favArticles=${favArticles.length} across ${distinctFavBoards.size} distinct favorite boards (scanned=${hotRes.scannedBoards.length})`,
          );
          expect(hotRes.articles.length).toBeGreaterThanOrEqual(30);
          expect(favArticles.length).toBeGreaterThanOrEqual(15);
          expect(distinctFavBoards.size).toBeGreaterThanOrEqual(5);
        }),
      60_000,
    );

    it(
      'loads mailbox list and reads newest mail detail cleanly without mutating any user mail',
      async () =>
        runGuarded('mailbox', async () => {
          const mails = await session!.fetchMailList(1);
          expect(Array.isArray(mails)).toBe(true);
          console.log(`[live-e2e] Mailbox loaded: ${mails.length} mails on page 1`);

          if (mails.length > 0) {
            const newest = mails[0];
            const detail = await session!.fetchMailDetail(
              newest.index,
              {
                author: newest.author,
                title: newest.title,
                date: newest.date,
              },
              true,
            );
            expect(detail.index).toBe(newest.index);
            expect(detail.title.trim().length).toBeGreaterThan(0);
            expect(detail.author.trim().length).toBeGreaterThan(0);
            expect(detail.lines.some((line) => line.trim().length > 0)).toBe(true);
            console.log(
              `[live-e2e] Mailbox readMail verified cleanly for mail #${detail.index} (${detail.lines.length} body lines)`,
            );
          }
        }),
      45_000,
    );

    it(
      'parses live NBA boxscore articles with recovered author/date, board-list title, pushes, and hasAnsiArt === true',
      async () =>
        runGuarded('nba-ansi', async () => {
          const targetIds = ['M.1798265140.A.C62', 'M.1798338673.A.B35'];
          const [authorBoardPage, ...details] = await Promise.all([
            getBoardArticles({ board: 'NBA', query: 'author:jason911152', over18: true }),
            ...targetIds.map((articleId) =>
              getArticleDetail({ board: 'NBA', articleId, over18: true, refresh: false }),
            ),
          ]);

          const boardSummaryById = new Map(authorBoardPage.articles.map((a) => [a.id, a]));

          for (let i = 0; i < targetIds.length; i++) {
            const id = targetIds[i];
            const d = details[i];
            const resolvedTitle = d.title.trim() || boardSummaryById.get(id)?.title.trim() || '';
            console.log(
              `[live-e2e] NBA/${id}: author=${d.author}, hasAnsiArt=${d.hasAnsiArt}, lines=${d.lines.length}, pushes=${d.pushes.length}, resolvedTitle=${JSON.stringify(resolvedTitle)}`,
            );
            // NBA ANSI boxscore posts intentionally strip `.article-metaline`, so parser must
            // never leak PTT's generic '閱讀文章' placeholder and must recover author/date + ANSI art.
            expect(d.title).not.toContain('閱讀文章');
            expect(resolvedTitle.length).toBeGreaterThan(0);
            expect(d.author.trim().length).toBeGreaterThan(0);
            expect(d.date.trim().length).toBeGreaterThan(0);
            expect(d.lines.length).toBeGreaterThan(50);
            expect(d.hasAnsiArt).toBe(true);
            expect(d.pushes.length).toBeGreaterThan(0);
          }
        }),
      30_000,
    );

    // Gated behind explicit opt-in `PTT_LIVE_RELOGIN_TEST=1`: opening a second simultaneous
    // BBS login risks triggering PTT's `[PTT DDoS/BOT 偵測系統]` lockout.
    it.skipIf(!RUN_LIVE_RELOGIN)(
      'handles interactive dual-session duplicate-login confirmation (respondKickDuplicate(false)) on the very first call',
      async () =>
        runGuarded('dual-session', async () => {
          expect(session!.getSnapshot().isAuthenticated).toBe(true);

          const sessionB = new PttBbsSession();
          try {
            // Single guarded interactive login (autoKeepDuplicate: false) while connection A stays logged in
            await loginOnceGuarded(sessionB, creds!.username, creds!.password, circuitBreaker, {
              autoKeepDuplicate: false,
            });

            expect(sessionB.getSnapshot().status).toBe('needs_kick_confirm');
            expect(sessionB.getSnapshot().isAuthenticated).toBe(false);

            const transitions: string[] = [];
            const unsub = sessionB.subscribe((snap) => {
              transitions.push(snap.status);
            });

            const t0 = Date.now();
            await sessionB.respondKickDuplicate(false);
            const elapsedMs = Date.now() - t0;
            unsub();

            console.log(
              `[live-e2e] Dual-session respondKickDuplicate(false) succeeded on 1st call in ${elapsedMs}ms (transitions: ${transitions.join(' -> ')})`,
            );

            expect(transitions[0]).toBe('logging_in');
            expect(transitions).not.toContain('needs_kick_confirm');
            expect(sessionB.getSnapshot().status).toBe('logged_in');
            expect(sessionB.getSnapshot().isAuthenticated).toBe(true);

            // Connection A must remain intact while coexisting with B
            expect(session!.getSnapshot().isAuthenticated).toBe(true);
          } finally {
            sessionB.disconnect(false);
          }
        }),
      45_000,
    );

    it(
      'deletes both the created post and reply on Test board cleanly via deleteArticle',
      async () =>
        runGuarded('deleteArticle', async () => {
          expect(createdArticle).not.toBeNull();
          expect(createdReply).not.toBeNull();

          await session!.deleteArticle('Test', createdReply!.aid);
          pendingCleanupAids.delete(createdReply!.aid);
          console.log(`[live-e2e] Deleted reply ${createdReply!.id} (${createdReply!.aid})`);

          await session!.deleteArticle('Test', createdArticle!.aid);
          pendingCleanupAids.delete(createdArticle!.aid);
          console.log(`[live-e2e] Deleted post ${createdArticle!.id} (${createdArticle!.aid})`);

          // Verify via fresh uncached search queries (bypassing www.ptt.cc's ~60s index.html CDN cache)
          // that neither deleted article remains live on www.ptt.cc/bbs/Test.
          const verifyDeadline = Date.now() + 20_000;
          let leftovers: string[] = [];
          const deletedIds = new Set([createdArticle!.id, createdReply!.id]);
          while (Date.now() < verifyDeadline) {
            const [postSearch, replySearch] = await Promise.all([
              getBoardArticles({
                board: 'Test',
                query: `MinPtt ${runToken}`,
                over18: true,
                refresh: true,
              }),
              getBoardArticles({
                board: 'Test',
                query: `MinPtt r${runToken}`,
                over18: true,
                refresh: true,
              }),
            ]);
            leftovers = [...postSearch.articles, ...replySearch.articles]
              .filter((a) => !a.isDeleted && deletedIds.has(a.id))
              .map((a) => a.id);
            if (leftovers.length === 0) break;
            await new Promise((r) => setTimeout(r, 1_000));
          }
          expect(leftovers).toHaveLength(0);

          // Verify on live PTT BBS itself that both deleted #AIDs can no longer be found/deleted
          await expect(session!.deleteArticle('Test', createdArticle!.aid)).rejects.toThrow(
            /找不到文章代碼|無權刪除/,
          );
          await expect(session!.deleteArticle('Test', createdReply!.aid)).rejects.toThrow(
            /找不到文章代碼|無權刪除/,
          );
        }),
      60_000,
    );

    it(
      'edits article body (E), title (T), and combined editArticle on Test board while preserving header, origin, and pushes, then cleans up 100%',
      async () =>
        runGuarded('editArticle', async () => {
          const editToken = `ed${Date.now().toString(36).slice(-5)}`;
          const oldBodyA = `OLD_BODY_A_${editToken}`;
          const pushA = `keep-push-a-${editToken}`;
          const bodyV2Cn = `繁體中文內文更新驗證 ${editToken}`;
          const bodyV2En = `English multiline body v2 (${editToken})`;
          const titleV2Token = `t2${editToken}`;
          const titleV2 = `[測試] 標題修改 ${titleV2Token}`;

          const oldBodyB = `OLD_BODY_B_${editToken}`;
          const pushB = `keep-push-b-${editToken}`;
          const titleV3Token = `t3${editToken}`;
          const titleV3 = `[測試] 合併修改 ${titleV3Token}`;
          const bodyV3Cn = `合併更新內文第三版 ${editToken}`;
          const bodyV3En = `Combined editArticle body v3 (${editToken})`;

          const joinArticleBody = (d: Awaited<ReturnType<typeof getArticleDetail>>): string =>
            d.lines
              .map((l) =>
                l.segments
                  .map((s) =>
                    s.type === 'text'
                      ? s.text
                      : s.type === 'floorRef'
                        ? s.raw
                        : s.type === 'link'
                          ? s.label
                          : s.url,
                  )
                  .join(''),
              )
              .join('\n');

          const createdForCleanup: Array<{ aid: string; articleId: string; verifyQuery: string }> =
            [];

          try {
            // --- Part A: editArticleBody (E) + editArticleTitle (T) ---
            // Avoid fetching M.*.html on www.ptt.cc BEFORE editing body because www.ptt.cc caches
            // static article HTML server-side for 900s regardless of ?_t= query strings.
            const pubA = await session!.postArticle({
              board: 'Test',
              category: '測試',
              title: `EditA ${editToken}`,
              body: `${oldBodyA}\nInitial second line for edit test (${editToken}).`,
            });
            expect(pubA.aid).toMatch(/^#[A-Za-z0-9_-]{8}$/);
            expect(pubA.articleId).toMatch(/^M\.\d+\.A\.[0-9A-F]{3}$/);
            const aidA = pubA.aid!;
            const articleIdA = pubA.articleId!;
            pendingCleanupAids.add(aidA);
            createdForCleanup.push({
              aid: aidA,
              articleId: articleIdA,
              verifyQuery: `標題修改 ${titleV2Token}`,
            });
            console.log(`[live-e2e] Edit test post A published: ${articleIdA} (${aidA})`);

            // Push a real comment onto post A that MUST survive body & title edits
            await session!.pushArticle('Test', aidA, 'arrow', pushA);

            // Edit post A body via `editArticleBody` (E)
            await session!.editArticleBody({
              board: 'Test',
              aid: aidA,
              body: `${bodyV2Cn}\n${bodyV2En}`,
            });

            // Edit post A title via `editArticleTitle` (T)
            await session!.editArticleTitle({
              board: 'Test',
              aid: aidA,
              title: titleV2,
            });

            // Verify post A on www.ptt.cc: updated board-index title + fresh uncached article page!
            const [boardAfterA, detailAfterA] = await Promise.all([
              pollForArticleOnBoard('Test', titleV2Token, 45_000),
              getArticleDetail({ board: 'Test', articleId: articleIdA, over18: true, refresh: true }),
            ]);
            expect(boardAfterA.id).toBe(articleIdA);
            expect(boardAfterA.title).toBe(titleV2);

            const joinedA = joinArticleBody(detailAfterA);
            expect(joinedA).toContain(bodyV2Cn);
            expect(joinedA).toContain(bodyV2En);
            expect(joinedA).not.toContain(oldBodyA);
            expect(joinedA).toContain('※ 發信站:');
            expect(joinedA).toContain('※ 編輯:');
            expect(detailAfterA.pushes.some((p) => p.content.includes(pushA))).toBe(true);
            console.log(
              `[live-e2e] editArticleBody + editArticleTitle verified on ${articleIdA}: boardTitle="${boardAfterA.title}", ※ 編輯: present, ${detailAfterA.pushes.length} push(es) preserved`,
            );

            // --- Part B: combined `editArticle({ board, aid, title, body })` ---
            const pubB = await session!.postArticle({
              board: 'Test',
              category: '測試',
              title: `EditB ${editToken}`,
              body: `${oldBodyB}\nInitial line for combined edit (${editToken}).`,
            });
            expect(pubB.aid).toMatch(/^#[A-Za-z0-9_-]{8}$/);
            expect(pubB.articleId).toMatch(/^M\.\d+\.A\.[0-9A-F]{3}$/);
            const aidB = pubB.aid!;
            const articleIdB = pubB.articleId!;
            pendingCleanupAids.add(aidB);
            createdForCleanup.push({
              aid: aidB,
              articleId: articleIdB,
              verifyQuery: `合併修改 ${titleV3Token}`,
            });
            console.log(`[live-e2e] Edit test post B published: ${articleIdB} (${aidB})`);

            // Push a real comment onto post B that MUST survive combined editArticle
            await session!.pushArticle('Test', aidB, 'arrow', pushB);

            await session!.editArticle({
              board: 'Test',
              aid: aidB,
              title: titleV3,
              body: `${bodyV3Cn}\n${bodyV3En}`,
            });

            const [boardAfterB, detailAfterB] = await Promise.all([
              pollForArticleOnBoard('Test', titleV3Token, 45_000),
              getArticleDetail({ board: 'Test', articleId: articleIdB, over18: true, refresh: true }),
            ]);
            expect(boardAfterB.id).toBe(articleIdB);
            expect(boardAfterB.title).toBe(titleV3);

            const joinedB = joinArticleBody(detailAfterB);
            expect(joinedB).toContain(bodyV3Cn);
            expect(joinedB).toContain(bodyV3En);
            expect(joinedB).not.toContain(oldBodyB);
            expect(joinedB).toContain('※ 發信站:');
            expect(joinedB).toContain('※ 編輯:');
            expect(detailAfterB.pushes.some((p) => p.content.includes(pushB))).toBe(true);
            console.log(
              `[live-e2e] Combined editArticle verified on ${articleIdB}: boardTitle="${boardAfterB.title}", body v3 + ※ 編輯: + ${detailAfterB.pushes.length} push(es) intact`,
            );
          } finally {
            // Delete every test article over the active shared session; NEVER re-login inside finally
            if (
              createdForCleanup.length > 0 &&
              !pttBlockedError &&
              !circuitBreaker.isBlocked &&
              session!.getSnapshot().isAuthenticated
            ) {
              for (const item of createdForCleanup) {
                try {
                  await session!.deleteArticle('Test', item.aid);
                  pendingCleanupAids.delete(item.aid);
                  console.log(`[live-e2e] Cleaned up edit test post ${item.articleId} (${item.aid})`);
                } catch (cleanupErr) {
                  if (circuitBreaker.tripIfBlocked(cleanupErr)) {
                    pttBlockedError = circuitBreaker.pttBlockedError;
                    break;
                  }
                  console.error(`[live-e2e] Failed to clean up ${item.aid}:`, cleanupErr);
                }
              }
            }
          }

          // Verify on live PTT BBS + fresh unseen www.ptt.cc search queries that 0 leftovers remain
          for (const item of createdForCleanup) {
            await expect(session!.deleteArticle('Test', item.aid)).rejects.toThrow(
              /找不到文章代碼|無權刪除/,
            );
            const searchRes = await getBoardArticles({
              board: 'Test',
              query: item.verifyQuery,
              over18: true,
              refresh: true,
            });
            const leftovers = searchRes.articles.filter(
              (a) => !a.isDeleted && a.id === item.articleId,
            );
            expect(leftovers).toHaveLength(0);
          }
        }),
      150_000,
    );

    // Gated behind explicit opt-in `PTT_LIVE_RELOGIN_TEST=1`: disconnecting and performing an
    // extra BBS login risks triggering PTT's `[PTT DDoS/BOT 偵測系統]` lockout.
    it.skipIf(!RUN_LIVE_RELOGIN)(
      'posts [閒聊] Test with short body + MinPtt device signature after clean reconnect and deletes it with 0 leftovers',
      async () =>
        runGuarded('reconnect-post', async () => {
          // Reconnect cleanly before posting (mirrors mobile offline_ready -> reconnect -> post)
          session!.disconnect(false);
          await loginOnceGuarded(session!, creds!.username, creds!.password, circuitBreaker, {
            autoKeepDuplicate: true,
          });

          let createdAid: string | null = null;
          try {
            const published = await session!.postArticle({
              board: 'Test',
              category: '閒聊',
              title: `Test ${runToken}`,
              body: `Test\n\n--\nSent from MinPtt on LiveE2E`,
            });
            expect(published.aid).toMatch(/^#[A-Za-z0-9_-]{8}$/);
            expect(published.articleId).toMatch(/^M\.\d+\.A\.[0-9A-F]{3}$/);
            createdAid = published.aid!;
            pendingCleanupAids.add(createdAid);
          } finally {
            if (
              createdAid &&
              !pttBlockedError &&
              !circuitBreaker.isBlocked &&
              session!.getSnapshot().isAuthenticated
            ) {
              await session!.deleteArticle('Test', createdAid);
              pendingCleanupAids.delete(createdAid);
            }
          }
        }),
      90_000,
    );
  },
);
