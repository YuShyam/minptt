#!/usr/bin/env node
// Safely fetch a single public www.ptt.cc HTTPS HTML page into
// scripts/fixtures/ui-golden/html/<slug>.html for deterministic parser/UI
// regression testing when PTT updates its HTML markup or a real user reports
// a rendering bug. Strictly HTTPS www.ptt.cc only (NEVER opens a BBS WebSocket).
//
// Usage:
//   node scripts/fetch-ui-fixture.mjs --url "https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html" --slug nba-box-new
//   node scripts/fetch-ui-fixture.mjs --url "https://www.ptt.cc/bbs/Gossiping/index.html" --slug gossiping-index --no-over18

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const HTML_OUT_DIR = join(REPO_ROOT, 'scripts/fixtures/ui-golden/html');
const MAX_BYTES = 350_000;

function parseArgs(argv) {
  const opts = { url: '', slug: '', over18: true, maxBytes: MAX_BYTES };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url' && i + 1 < argv.length) opts.url = argv[++i];
    else if (a === '--slug' && i + 1 < argv.length) opts.slug = argv[++i];
    else if (a === '--no-over18') opts.over18 = false;
    else if (a === '--max-bytes' && i + 1 < argv.length) {
      opts.maxBytes = Math.max(1024, Math.min(1_000_000, Number(argv[++i]) || MAX_BYTES));
    }
  }
  return opts;
}

function validateUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'www.ptt.cc') {
    throw new Error('Only https://www.ptt.cc/ URLs are allowed.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Non-443 ports are not allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Userinfo in URL is not allowed.');
  }
  if (!parsed.pathname.startsWith('/bbs/') && !parsed.pathname.startsWith('/ask/over18')) {
    throw new Error('Only /bbs/ or /ask/over18 paths are allowed.');
  }
  return parsed.href;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.url || !opts.slug) {
    console.error(
      'Usage: node scripts/fetch-ui-fixture.mjs --url <https://www.ptt.cc/bbs/...> --slug <kebab-case-name> [--no-over18]',
    );
    process.exit(1);
  }
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(opts.slug)) {
    throw new Error('Slug must match /^[a-z0-9][a-z0-9-]{1,60}$/.');
  }
  const targetUrl = validateUrl(opts.url);
  const headers = {
    'User-Agent': 'Mozilla/5.0 (MinPtt Fixture Fetcher)',
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  };
  if (opts.over18) {
    headers.Cookie = 'over18=1';
  }

  const res = await fetch(targetUrl, {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location') || '';
    throw new Error(`HTTP ${res.status} redirect to ${loc} (pass without --no-over18 for 18+ boards).`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${targetUrl}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > opts.maxBytes) {
    throw new Error(`Response exceeded ${opts.maxBytes} bytes (${buf.byteLength} bytes). Trim or increase --max-bytes.`);
  }
  let html = buf.toString('utf8');
  // Strip third-party analytics/beacon script blocks for offline determinism.
  html = html
    .replace(/<script[^>]+(?:googletagmanager|googlesyndication|cloudflareinsights|google-analytics)[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\r\n/g, '\n');

  mkdirSync(HTML_OUT_DIR, { recursive: true });
  const outPath = join(HTML_OUT_DIR, `${opts.slug}.html`);
  writeFileSync(outPath, html, 'utf8');
  console.log(`Saved ${outPath} (${Buffer.byteLength(html, 'utf8')} bytes)`);
  console.log('Next: strip any sensitive/unneeded personal data, add an entry to scripts/fixtures/ui-golden/manifest.json, and run `npm run test` + `npm run verify:ui`.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
