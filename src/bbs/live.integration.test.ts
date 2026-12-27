import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import NodeWebSocket from 'ws';
import { articleIdToAid } from '../../shared/aid';
import { getArticleDetail, getBoardArticles } from '../../server/pttClient';
import { PttBbsSession } from './session';

const RUN_LIVE = process.env.PTT_LIVE_TEST === '1';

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
 */
function installDirectPttWebSocketShim(): () => void {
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

const creds = RUN_LIVE ? loadPttCredentials() : null;

describe.skipIf(!RUN_LIVE || !creds)(
  'Live PTT Test-board BBS E2E (post, single/multi push, reply, delete, favorites, mail)',
  () => {
    let restoreShim: (() => void) | null = null;
    let session: PttBbsSession;
    let createdArticle: { id: string; aid: string; title: string; elapsedMs: number } | null = null;
    let createdReply: { id: string; aid: string; title: string; elapsedMs: number } | null = null;
    const pendingCleanupAids = new Set<string>();
    const runToken = `e2e${Date.now().toString(36).slice(-5)}`;

    beforeAll(async () => {
      restoreShim = installDirectPttWebSocketShim();
      session = new PttBbsSession();
      await session.login(creds!.username, creds!.password, {
        remember: false,
        autoKeepDuplicate: true,
      });
    }, 30_000);

    afterAll(async () => {
      // Best-effort cleanup so partial failures never leave orphan test posts on Test board
      for (const aid of Array.from(pendingCleanupAids)) {
        try {
          await session.deleteArticle('Test', aid);
          pendingCleanupAids.delete(aid);
        } catch {
          // ignore cleanup failure during teardown
        }
      }
      session?.disconnect(false);
      restoreShim?.();
    }, 45_000);

    it(
      'posts a new article to Test board, returns its #AID/articleId, and verifies it appears on www.ptt.cc',
      async () => {
        const published = await session.postArticle({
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
      },
      95_000,
    );

    it(
      'pushes a single-line comment to the Test article and sees it immediately via live push hydration',
      async () => {
        expect(createdArticle).not.toBeNull();
        const pushToken = `s-${runToken}`;
        const sentLines = await session.pushArticle(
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
      },
      45_000,
    );

    it(
      'auto-splits a long comment into multiple push lines and verifies all segments land on PTT',
      async () => {
        expect(createdArticle).not.toBeNull();
        const headToken = `mh-${runToken}`;
        const tailToken = `mt-${runToken}`;
        const longComment = `${headToken} 自動拆行長推文測試超過三十四位元組上限驗證 ${tailToken}`;

        const sentLines = await session.pushArticle(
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
      },
      60_000,
    );

    it(
      'replies to the Test article, returns its #AID/articleId, and verifies the reply appears on Test board',
      async () => {
        expect(createdArticle).not.toBeNull();
        const replyToken = `r${runToken}`;
        const replyPublished = await session.replyArticle({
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
      },
      95_000,
    );

    it(
      'syncs PTT favorites identically on 1st and 2nd call and safely round-trips addFavoriteBoard/removeFavoriteBoard',
      async () => {
        const firstFavs = await session.fetchFavorites({ force: true });
        expect(Array.isArray(firstFavs)).toBe(true);
        expect(session.getCachedFavorites()).toEqual(firstFavs);

        const secondFavs = await session.fetchFavorites({ force: true });
        expect(secondFavs).toEqual(firstFavs);
        console.log(
          `[live-e2e] Favorites synced deterministically on 1st & 2nd try: ${firstFavs.length} boards`,
        );

        const alreadyHasTest = firstFavs.some((b) => b.toLowerCase() === 'test');
        if (!alreadyHasTest) {
          let added = false;
          try {
            await session.addFavoriteBoard('Test');
            added = true;

            const afterAdd = await session.fetchFavorites({ force: true });
            expect(afterAdd.some((b) => b.toLowerCase() === 'test')).toBe(true);
            expect(afterAdd.length).toBe(firstFavs.length + 1);

            await session.removeFavoriteBoard('Test');
            added = false;

            const afterRemove = await session.fetchFavorites({ force: true });
            expect(afterRemove.some((b) => b.toLowerCase() === 'test')).toBe(false);
            expect(afterRemove).toEqual(firstFavs);
            console.log(
              `[live-e2e] Two-way favorite round-trip ('Test' add -> verify -> remove -> verify) PASSED`,
            );
          } finally {
            if (added) {
              await session.removeFavoriteBoard('Test').catch(() => {});
            }
          }
        } else {
          console.log(`[live-e2e] Skipped two-way 'Test' round-trip because 'Test' is already in favorites`);
        }
      },
      60_000,
    );

    it(
      'loads mailbox cleanly after post/push/reply/favorites operations',
      async () => {
        const mails = await session.fetchMailList(1);
        expect(Array.isArray(mails)).toBe(true);
        console.log(`[live-e2e] Mailbox loaded: ${mails.length} mails on page 1`);
      },
      30_000,
    );

    it(
      'deletes both the created post and reply on Test board cleanly via deleteArticle',
      async () => {
        expect(createdArticle).not.toBeNull();
        expect(createdReply).not.toBeNull();

        await session.deleteArticle('Test', createdReply!.aid);
        pendingCleanupAids.delete(createdReply!.aid);
        console.log(`[live-e2e] Deleted reply ${createdReply!.id} (${createdReply!.aid})`);

        await session.deleteArticle('Test', createdArticle!.aid);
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
        await expect(session.deleteArticle('Test', createdArticle!.aid)).rejects.toThrow(
          /找不到文章代碼|無權刪除/,
        );
        await expect(session.deleteArticle('Test', createdReply!.aid)).rejects.toThrow(
          /找不到文章代碼|無權刪除/,
        );
      },
      60_000,
    );
  },
);
