#!/usr/bin/env node
// Automated screenshot, framed README showcase & OG card generator for MinPtt.
// Zero external npm dependencies: uses Node 22+ built-in WebSocket CDP against
// local Chrome/Chromium and encodes WebP via `cwebp` (or `ffmpeg` fallback).
//
// Outputs:
//   - site/screenshots/{desktop,mobile-boards,mobile-list,mobile-reader-light,mobile-reader-dark,desktop-terminal}.webp
//   - docs/screenshots/{desktop,mobile-boards,mobile-list,mobile-reader-light,mobile-reader-dark,desktop-terminal}.png
//   - docs/screenshots/readme-{hero,mobile,terminal}.png
//   - site/og-image.png
//
// Usage:
//   node .agents/skills/site-screenshots/scripts/capture-screenshots.mjs
//   node .agents/skills/site-screenshots/scripts/capture-screenshots.mjs --skip-build
//   node .agents/skills/site-screenshots/scripts/capture-screenshots.mjs --dry-run

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../../../..');
const SITE_SHOTS_DIR = join(REPO_ROOT, 'site/screenshots');
const DOCS_SHOTS_DIR = join(REPO_ROOT, 'docs/screenshots');
const SITE_DIR = join(REPO_ROOT, 'site');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function parseArgs(argv) {
  const opts = {
    skipBuild: false,
    noReadme: false,
    chrome: process.env.CHROME_PATH || null,
    quality: 86,
    dryRun: false,
    board: 'C_Chat',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--skip-build') opts.skipBuild = true;
    else if (a === '--no-readme') opts.noReadme = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--chrome' && i + 1 < argv.length) opts.chrome = argv[++i];
    else if (a === '--quality' && i + 1 < argv.length) opts.quality = Number(argv[++i]) || 86;
    else if (a === '--board' && i + 1 < argv.length) opts.board = argv[++i];
  }
  return opts;
}

function findExecutable(candidates) {
  for (const cand of candidates) {
    if (!cand) continue;
    if (cand.includes('/')) {
      if (existsSync(cand)) return cand;
      continue;
    }
    try {
      const resolved = execFileSync('which', [cand], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (resolved) return resolved;
    } catch {
      // continue
    }
  }
  return null;
}

function findChrome(explicitPath) {
  return findExecutable([
    explicitPath,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'google-chrome',
    'google-chrome-stable',
    'chromium',
  ]);
}

function findWebpEncoder() {
  const cwebp = findExecutable(['cwebp', '/opt/homebrew/bin/cwebp', '/usr/local/bin/cwebp']);
  if (cwebp) return { kind: 'cwebp', bin: cwebp };
  const ffmpeg = findExecutable(['ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']);
  if (ffmpeg) return { kind: 'ffmpeg', bin: ffmpeg };
  return null;
}

function encodeWebp(encoder, pngPath, webpPath, quality) {
  if (encoder.kind === 'cwebp') {
    execFileSync(encoder.bin, ['-q', String(quality), '-m', '6', '-quiet', pngPath, '-o', webpPath], {
      stdio: 'inherit',
    });
  } else {
    execFileSync(
      encoder.bin,
      ['-y', '-loglevel', 'error', '-i', pngPath, '-c:v', 'libwebp', '-quality', String(quality), webpPath],
      { stdio: 'inherit' },
    );
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function startComposerServer(tempDir) {
  return new Promise((resolveServer, rejectServer) => {
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const rel = url.pathname.replace(/^\/+/, '');
      const filePath = resolve(tempDir, rel);
      if (!filePath.startsWith(tempDir) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(readFileSync(filePath));
    });
    srv.on('error', rejectServer);
    srv.listen(0, '127.0.0.1', () => resolveServer({ server: srv, port: srv.address().port }));
  });
}

function startMinPttServer(port) {
  return new Promise((resolveProc, rejectProc) => {
    const proc = spawn('node', ['dist-server/server/index.js'], {
      cwd: REPO_ROOT,
      env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill('SIGKILL');
      rejectProc(new Error(`Timed out starting MinPtt server:\n${out}`));
    }, 15_000);

    const onData = (chunk) => {
      out += chunk.toString('utf8');
      if (!settled && out.includes('MinPtt Server running')) {
        settled = true;
        clearTimeout(timer);
        resolveProc(proc);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectProc(new Error(`MinPtt server exited early (${code}):\n${out}`));
      }
    });
  });
}

function launchHeadlessChrome(chromeBin, userDataDir) {
  return new Promise((resolveChrome, rejectChrome) => {
    const proc = spawn(
      chromeBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        '--force-color-profile=srgb',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderrBuf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill('SIGKILL');
      rejectChrome(new Error(`Timed out waiting for Chrome DevTools:\n${stderrBuf}`));
    }, 20_000);

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolveChrome({ proc, port: Number(m[2]) });
      }
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', (e) => rej(new Error(`CDP WS error: ${e}`)), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return res?.result?.value;
}

async function waitUntil(cdp, predicateExpr, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await evalJs(cdp, predicateExpr);
    if (ok) return true;
    await sleep(180);
  }
  return false;
}

async function setViewport(cdp, width, height, dpr, mobile) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: dpr,
    mobile,
  });
}

async function screenshotPng(cdp) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  return Buffer.from(data, 'base64');
}

async function pickRichArticle(port, board) {
  const boardsToTry = [board, 'Stock', 'Gossiping', 'Baseball'];
  for (const b of boardsToTry) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/boards/${encodeURIComponent(b)}/articles?over18=1`);
      const data = await res.json();
      const candidates = (data.articles || [])
        .filter((a) => !a.isDeleted && a.pushScore >= 15)
        .sort((a, b2) => b2.pushScore - a.pushScore)
        .slice(0, 10);

      let bestWithPushes = null;
      for (const cand of candidates) {
        const r = await fetch(
          `http://127.0.0.1:${port}/api/boards/${encodeURIComponent(b)}/articles/${encodeURIComponent(cand.id)}?over18=1`,
        );
        const art = await r.json();
        if ((art.pushes?.length || 0) >= 15 && (art.media?.length || 0) > 0) {
          return { board: b, id: cand.id, title: art.title };
        }
        if ((art.pushes?.length || 0) >= 15 && !bestWithPushes) {
          bestWithPushes = { board: b, id: cand.id, title: art.title };
        }
      }
      if (bestWithPushes) return bestWithPushes;
    } catch {}
  }
  throw new Error('Could not find a live article with pushes for showcase screenshots');
}

function buildHeroCompositeHtml(desktopImg, phoneImg) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 900px; height: 520px; overflow: hidden; background: transparent; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang TC', sans-serif; }
  .canvas {
    position: relative;
    width: 900px;
    height: 520px;
    border-radius: 18px;
    overflow: hidden;
    background:
      radial-gradient(480px 300px at 18% 12%, rgba(16, 185, 129, 0.24), transparent 70%),
      radial-gradient(420px 300px at 88% 82%, rgba(34, 211, 238, 0.18), transparent 72%),
      radial-gradient(360px 260px at 64% 18%, rgba(129, 140, 248, 0.14), transparent 70%),
      #09090b;
    border: 1px solid rgba(255, 255, 255, 0.08);
  }
  .browser {
    position: absolute;
    left: 26px;
    top: 22px;
    width: 682px;
    border-radius: 14px;
    overflow: hidden;
    background: #0b0f17;
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 28px 70px rgba(0, 0, 0, 0.75);
  }
  .bar {
    height: 26px;
    background: #141923;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    padding: 0 11px;
    position: relative;
  }
  .dots { display: flex; gap: 5px; }
  .dots i { width: 7px; height: 7px; border-radius: 50%; display: block; }
  .dots i:nth-child(1) { background: #ef4444; }
  .dots i:nth-child(2) { background: #f59e0b; }
  .dots i:nth-child(3) { background: #22c55e; }
  .url {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    font-size: 9.5px;
    color: #94a3b8;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
    padding: 2px 14px;
    border-radius: 6px;
  }
  .browser img { width: 100%; display: block; }
  .phone {
    position: absolute;
    right: 24px;
    bottom: 20px;
    width: 196px;
    padding: 7px;
    border-radius: 30px;
    background: linear-gradient(155deg, #27272a, #18181b);
    border: 1px solid rgba(255, 255, 255, 0.18);
    box-shadow: 0 28px 64px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(0, 0, 0, 0.6);
  }
  .phone-screen {
    position: relative;
    border-radius: 23px;
    overflow: hidden;
    background: #0b0f17;
  }
  .island {
    position: absolute;
    top: 6px;
    left: 50%;
    transform: translateX(-50%);
    width: 52px;
    height: 11px;
    border-radius: 999px;
    background: #000;
    z-index: 2;
  }
  .phone-screen img { width: 100%; display: block; padding-top: 14px; background: #0b0f17; }
</style>
</head>
<body>
  <div class="canvas">
    <div class="browser">
      <div class="bar">
        <div class="dots"><i></i><i></i><i></i></div>
        <div class="url">MinPtt · 零廣告跨平台 PTT 客戶端</div>
      </div>
      <img src="${desktopImg}" alt="" />
    </div>
    <div class="phone">
      <div class="phone-screen">
        <div class="island"></div>
        <img src="${phoneImg}" alt="" />
      </div>
    </div>
  </div>
</body>
</html>`;
}

function buildMobileCompositeHtml(img1, img2, img3, img4) {
  const cols = [
    { src: img1, bg: '#0b0f17', elevated: false, dot: '#34d399', title: '看板與最愛', sub: '即時人氣 · 直達看板' },
    { src: img2, bg: '#0b0f17', elevated: true, dot: '#22d3ee', title: '文章列表', sub: '自動分類 · 爆文快篩' },
    { src: img3, bg: '#f3f5f9', elevated: true, dot: '#fbbf24', title: '日間閱讀', sub: '清爽淺色 · 集中相冊' },
    { src: img4, bg: '#0b0f17', elevated: false, dot: '#818cf8', title: '夜間推文', sub: '原PO標記 · #AID直推' },
  ];
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 960px; height: 500px; overflow: hidden; background: transparent; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang TC', sans-serif; }
  .canvas {
    width: 960px;
    height: 500px;
    border-radius: 18px;
    overflow: hidden;
    background:
      radial-gradient(420px 260px at 14% 15%, rgba(16, 185, 129, 0.20), transparent 70%),
      radial-gradient(380px 260px at 42% 85%, rgba(34, 211, 238, 0.14), transparent 72%),
      radial-gradient(380px 260px at 68% 18%, rgba(251, 191, 36, 0.12), transparent 72%),
      radial-gradient(400px 260px at 90% 80%, rgba(129, 140, 248, 0.16), transparent 70%),
      #09090b;
    border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 20px;
    padding: 18px 28px;
  }
  .col { display: flex; flex-direction: column; align-items: center; gap: 10px; }
  .col.elevated { transform: translateY(-10px); }
  .phone {
    width: 196px;
    padding: 6px;
    border-radius: 28px;
    background: linear-gradient(155deg, #27272a, #18181b);
    border: 1px solid rgba(255, 255, 255, 0.15);
    box-shadow: 0 22px 50px rgba(0, 0, 0, 0.72);
  }
  .screen { position: relative; border-radius: 22px; overflow: hidden; aspect-ratio: 414 / 810; }
  .island {
    position: absolute; top: 5px; left: 50%; transform: translateX(-50%);
    width: 48px; height: 10px; border-radius: 999px; background: #000; z-index: 2;
  }
  .screen img { width: 100%; height: 100%; object-fit: cover; object-position: top; padding-top: 12px; display: block; }
  .cap { text-align: center; }
  .cap-title { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #f4f4f5; }
  .cap-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
  .cap-sub { font-size: 10.5px; color: #a1a1aa; margin-top: 2px; }
</style>
</head>
<body>
  <div class="canvas">
    ${cols
      .map(
        (c) => `
      <div class="col ${c.elevated ? 'elevated' : ''}">
        <div class="phone">
          <div class="screen" style="background:${c.bg}">
            <div class="island"></div>
            <img src="${c.src}" style="background:${c.bg}" alt="" />
          </div>
        </div>
        <div class="cap">
          <div class="cap-title"><span class="cap-dot" style="background:${c.dot}"></span>${c.title}</div>
          <div class="cap-sub">${c.sub}</div>
        </div>
      </div>`,
      )
      .join('')}
  </div>
</body>
</html>`;
}

function buildTerminalCompositeHtml(terminalImg) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 900px; height: 540px; overflow: hidden; background: transparent; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang TC', sans-serif; }
  .canvas {
    width: 900px; height: 540px; border-radius: 18px; overflow: hidden;
    display: flex; align-items: center; justify-content: center; padding: 24px;
    background:
      radial-gradient(460px 280px at 20% 20%, rgba(16, 185, 129, 0.2), transparent 70%),
      radial-gradient(420px 280px at 80% 80%, rgba(244, 63, 94, 0.16), transparent 72%),
      #09090b;
    border: 1px solid rgba(255, 255, 255, 0.08);
  }
  .browser {
    width: 810px; border-radius: 14px; overflow: hidden;
    background: #05070a; border: 1px solid rgba(255, 255, 255, 0.13);
    box-shadow: 0 30px 75px rgba(0, 0, 0, 0.8);
  }
  .bar {
    height: 28px; background: #141923; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex; align-items: center; padding: 0 12px; position: relative;
  }
  .dots { display: flex; gap: 5px; }
  .dots i { width: 7px; height: 7px; border-radius: 50%; display: block; }
  .dots i:nth-child(1) { background: #ef4444; }
  .dots i:nth-child(2) { background: #f59e0b; }
  .dots i:nth-child(3) { background: #22c55e; }
  .url {
    position: absolute; left: 50%; transform: translateX(-50%);
    font-size: 10px; color: #94a3b8;
    background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08);
    padding: 2px 14px; border-radius: 6px;
  }
  .browser img { width: 100%; display: block; }
</style>
</head>
<body>
  <div class="canvas">
    <div class="browser">
      <div class="bar">
        <div class="dots"><i></i><i></i><i></i></div>
        <div class="url">wss://ws.ptt.cc/bbs · 原生直連 80×24 ANSI 終端機</div>
      </div>
      <img src="${terminalImg}" alt="" />
    </div>
  </div>
</body>
</html>`;
}

function buildOgImageHtml(iconDataUrl, desktopImg, phoneImg) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang TC', sans-serif; }
  .canvas {
    position: relative; width: 1200px; height: 630px; overflow: hidden;
    background:
      radial-gradient(620px 380px at 15% 18%, rgba(16, 185, 129, 0.24), transparent 68%),
      radial-gradient(520px 340px at 85% 80%, rgba(34, 211, 238, 0.18), transparent 70%),
      #09090b;
    display: flex; align-items: center; padding: 54px 60px; gap: 44px;
  }
  .left { width: 470px; z-index: 2; }
  .brand { display: flex; align-items: center; gap: 14px; margin-bottom: 24px; }
  .brand img { width: 54px; height: 54px; border-radius: 14px; }
  .brand span { font-size: 28px; font-weight: 800; color: #fafafa; letter-spacing: -0.02em; }
  .pill {
    display: inline-block; padding: 6px 14px; border-radius: 999px;
    background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.35);
    color: #34d399; font-size: 14px; font-weight: 700; margin-bottom: 18px;
  }
  h1 { font-size: 46px; line-height: 1.15; font-weight: 800; color: #fafafa; letter-spacing: -0.02em; }
  .grad { background: linear-gradient(90deg, #34d399, #22d3ee); -webkit-background-clip: text; color: transparent; }
  p { margin-top: 18px; font-size: 18px; line-height: 1.55; color: #a1a1aa; }
  .tags { margin-top: 26px; display: flex; gap: 10px; flex-wrap: wrap; }
  .tag { padding: 6px 12px; border-radius: 10px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: #e4e4e7; font-size: 13px; font-weight: 600; }
  .right { position: relative; flex: 1; height: 500px; }
  .desk {
    position: absolute; left: 0; top: 38px; width: 550px; border-radius: 14px; overflow: hidden;
    border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 28px 70px rgba(0,0,0,0.8);
  }
  .desk img { width: 100%; display: block; }
  .phone {
    position: absolute; right: 0; bottom: 16px; width: 196px; padding: 6px; border-radius: 28px;
    background: linear-gradient(155deg, #27272a, #18181b); border: 1px solid rgba(255,255,255,0.18);
    box-shadow: 0 28px 60px rgba(0,0,0,0.9);
  }
  .phone img { width: 100%; border-radius: 22px; display: block; }
</style>
</head>
<body>
  <div class="canvas">
    <div class="left">
      <div class="brand"><img src="${iconDataUrl}" alt="" /><span>MinPtt</span></div>
      <div class="pill">零廣告 · 零伺服器原生直連 PTT</div>
      <h1>把純淨與流暢<br /><span class="grad">還給 PTT 閱讀</span></h1>
      <p>單一獨立 Android APK 與 iOS IPA，手機直接連線批踢踢官方伺服器，支援 Obtainium &amp; AltStore 自動更新。</p>
      <div class="tags">
        <span class="tag">Android APK</span>
        <span class="tag">iOS IPA (AltStore)</span>
        <span class="tag">80×24 終端機</span>
        <span class="tag">MIT 開源</span>
      </div>
    </div>
    <div class="right">
      <div class="desk"><img src="${desktopImg}" alt="" /></div>
      <div class="phone"><img src="${phoneImg}" alt="" /></div>
    </div>
  </div>
</body>
</html>`;
}

async function captureComposite(cdp, composerPort, tempDir, filename, html, width, height, outPath, dpr = 2) {
  writeFileSync(join(tempDir, filename), html, 'utf8');
  await setViewport(cdp, width, height, dpr, false);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${composerPort}/${filename}` });
  await waitUntil(cdp, `document.readyState === 'complete' && Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)`, 10_000);
  await sleep(250);
  const buf = await screenshotPng(cdp);
  writeFileSync(outPath, buf);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const chromeBin = findChrome(opts.chrome);
  const encoder = findWebpEncoder();

  if (!chromeBin) {
    console.error('Could not find Google Chrome / Chromium executable.');
    process.exit(1);
  }
  if (!encoder) {
    console.error('Could not find cwebp or ffmpeg WebP encoder.');
    process.exit(1);
  }

  console.log(`Chrome: ${chromeBin}`);
  console.log(`WebP encoder: ${encoder.kind} (${encoder.bin})`);
  if (opts.dryRun) return;

  if (!opts.skipBuild) {
    console.log('\n[1/4] Building MinPtt production bundle...');
    execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
  }

  const tempRoot = mkdtempSync(join(tmpdir(), 'minptt-shots-'));
  const chromeUserDir = join(tempRoot, 'chrome-profile');
  const tempAssetsDir = join(tempRoot, 'assets');
  mkdirSync(tempAssetsDir, { recursive: true });
  mkdirSync(SITE_SHOTS_DIR, { recursive: true });
  mkdirSync(DOCS_SHOTS_DIR, { recursive: true });

  const appPort = 3489;
  let appProc = null;
  let chromeProc = null;
  let composerServer = null;
  let cdp = null;

  try {
    console.log('\n[2/4] Starting local MinPtt server & Headless Chrome...');
    appProc = await startMinPttServer(appPort);
    const { server: cSrv, port: composerPort } = await startComposerServer(tempAssetsDir);
    composerServer = cSrv;

    const picked = await pickRichArticle(appPort, opts.board);
    console.log(`Selected live showcase article: ${picked.board}/${picked.id} (${picked.title})`);

    const chrome = await launchHeadlessChrome(chromeBin, chromeUserDir);
    chromeProc = chrome.proc;

    const targetsRes = await fetch(`http://127.0.0.1:${chrome.port}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setScrollbarsHidden', { hidden: true });

    const saveShot = (name, pngBuf) => {
      const tmpPng = join(tempAssetsDir, `${name}.png`);
      writeFileSync(tmpPng, pngBuf);
      writeFileSync(join(DOCS_SHOTS_DIR, `${name}.png`), pngBuf);
      const webpPath = join(SITE_SHOTS_DIR, `${name}.webp`);
      encodeWebp(encoder, tmpPng, webpPath, opts.quality);
      console.log(`  ✓ ${name} (WebP ${(statSync(webpPath).size / 1024).toFixed(1)} KB)`);
    };

    const primeState = async (theme) => {
      await evalJs(
        cdp,
        `(() => {
          localStorage.setItem('minptt_state_v1', JSON.stringify({
            favorites: ['Gossiping','C_Chat','Stock','Tech_Job','Lifeismoney','NBA','Baseball','iOS','MobileComm','Beauty','Soft_Job'],
            bookmarks: [],
            readIds: {},
            blockedAuthors: [],
            blockedKeywords: [],
            settings: {
              theme: ${JSON.stringify(theme)},
              fontSize: 'md',
              autoLoadImages: true,
              compactList: false,
              over18Confirmed: true,
              pwaBannerDismissed: true
            }
          }));
        })()`,
      );
    };

    const openFreshUrl = async (targetUrl) => {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(120);
      await cdp.send('Page.navigate', { url: targetUrl });
    };

    const articleUrl = `http://127.0.0.1:${appPort}/#/${encodeURIComponent(picked.board)}/${encodeURIComponent(picked.id)}`;

    console.log('\n[3/4] Capturing live MinPtt Desktop, Mobile & Terminal screenshots...');

    // Prime dark theme & over18=true on origin first
    await setViewport(cdp, 1280, 804, 1.5, false);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
    await waitUntil(cdp, `document.readyState === 'complete'`);
    await primeState('dark');

    // 1. Desktop 3-pane Dark (fresh load directly into picked article!)
    await openFreshUrl(articleUrl);
    await waitUntil(
      cdp,
      `!document.querySelector('.animate-pulse') && document.querySelectorAll('article h1').length > 0 && document.body.innerText.includes('推文討論')`,
      15_000,
    );
    await waitUntil(
      cdp,
      `Array.from(document.querySelectorAll('article img')).every(i => i.complete)`,
      8_000,
    );
    await sleep(650);
    saveShot('desktop', await screenshotPng(cdp));

    // 2. Desktop Live BBS Terminal (80x24 ANSI)
    await evalJs(cdp, `document.querySelector('button[title="開啟 BBS 終端機"]')?.click()`);
    await waitUntil(cdp, `document.body.innerText.includes('請輸入代號')`, 12_000);
    await sleep(750);
    saveShot('desktop-terminal', await screenshotPng(cdp));
    await evalJs(cdp, `document.querySelector('button[title="關閉終端機 (Esc)"]')?.click()`);
    await sleep(250);

    // 3. Mobile Reader Dark (414x860 @ 2x) - scroll slightly so pushes + composer shine!
    await setViewport(cdp, 414, 860, 2, true);
    await openFreshUrl(articleUrl);
    await waitUntil(
      cdp,
      `!document.querySelector('.animate-pulse') && document.querySelectorAll('article h1').length > 0 && document.querySelectorAll('#minptt-pushes [id^="minptt-floor-"]').length > 0`,
      15_000,
    );
    await waitUntil(
      cdp,
      `Array.from(document.querySelectorAll('article img')).every(i => i.complete)`,
      8_000,
    );
    await sleep(500);
    saveShot('mobile-reader-dark', await screenshotPng(cdp));

    // 4. Mobile List Dark
    await evalJs(cdp, `document.querySelector('button[title="返回列表"]')?.click()`);
    await waitUntil(cdp, `document.body.innerText.includes('置底公告') || document.querySelectorAll('section button').length > 10`, 10_000);
    await sleep(450);
    saveShot('mobile-list', await screenshotPng(cdp));

    // 5. Mobile Boards Dark
    await evalJs(
      cdp,
      `Array.from(document.querySelectorAll('nav button')).find(b => b.innerText.includes('看板'))?.click()`,
    );
    await sleep(500);
    saveShot('mobile-boards', await screenshotPng(cdp));

    // 6. Mobile Reader Light (daytime contrast focused on colorful pushes!)
    await primeState('light');
    await openFreshUrl(articleUrl);
    await waitUntil(
      cdp,
      `document.documentElement.getAttribute('data-theme') === 'light' && !document.querySelector('.animate-pulse') && document.querySelectorAll('#minptt-pushes [id^="minptt-floor-"]').length > 0`,
      15_000,
    );
    await evalJs(cdp, `document.getElementById('minptt-pushes')?.scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(550);
    saveShot('mobile-reader-light', await screenshotPng(cdp));

    if (!opts.noReadme) {
      console.log('\n[4/4] Composing framed README showcase mockups & OG social card...');
      const iconB64 = readFileSync(join(REPO_ROOT, 'public/icons/icon-192.png')).toString('base64');
      const iconDataUrl = `data:image/png;base64,${iconB64}`;

      await captureComposite(
        cdp,
        composerPort,
        tempAssetsDir,
        'compose-hero.html',
        buildHeroCompositeHtml(`http://127.0.0.1:${composerPort}/desktop.png`, `http://127.0.0.1:${composerPort}/mobile-reader-dark.png`),
        900,
        520,
        join(DOCS_SHOTS_DIR, 'readme-hero.png'),
        2,
      );
      console.log('  ✓ docs/screenshots/readme-hero.png');

      await captureComposite(
        cdp,
        composerPort,
        tempAssetsDir,
        'compose-mobile.html',
        buildMobileCompositeHtml(
          `http://127.0.0.1:${composerPort}/mobile-boards.png`,
          `http://127.0.0.1:${composerPort}/mobile-list.png`,
          `http://127.0.0.1:${composerPort}/mobile-reader-light.png`,
          `http://127.0.0.1:${composerPort}/mobile-reader-dark.png`,
        ),
        960,
        500,
        join(DOCS_SHOTS_DIR, 'readme-mobile.png'),
        2,
      );
      console.log('  ✓ docs/screenshots/readme-mobile.png');

      await captureComposite(
        cdp,
        composerPort,
        tempAssetsDir,
        'compose-terminal.html',
        buildTerminalCompositeHtml(`http://127.0.0.1:${composerPort}/desktop-terminal.png`),
        900,
        540,
        join(DOCS_SHOTS_DIR, 'readme-terminal.png'),
        2,
      );
      console.log('  ✓ docs/screenshots/readme-terminal.png');

      await captureComposite(
        cdp,
        composerPort,
        tempAssetsDir,
        'compose-og.html',
        buildOgImageHtml(
          iconDataUrl,
          `http://127.0.0.1:${composerPort}/desktop.png`,
          `http://127.0.0.1:${composerPort}/mobile-reader-dark.png`,
        ),
        1200,
        630,
        join(SITE_DIR, 'og-image.png'),
        1,
      );
      console.log('  ✓ site/og-image.png');
    }

    console.log('\nAll MinPtt screenshots & framed composites generated successfully!');
  } finally {
    cdp?.close();
    if (chromeProc && chromeProc.exitCode === null) {
      chromeProc.kill('SIGTERM');
    }
    if (appProc && appProc.exitCode === null) {
      appProc.kill('SIGTERM');
    }
    composerServer?.close();
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(`\nScreenshot capture failed: ${err.message}`);
  process.exit(1);
});
