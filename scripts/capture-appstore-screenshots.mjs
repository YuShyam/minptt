#!/usr/bin/env node
// Captures clean, authentic App Store screenshots (iPhone 6.9" 1320x2868)
// directly from the compiled MinPtt iOS app running inside Xcode's iOS Simulator.
//
// Usage:
//   npm run screenshots:ios
//   node scripts/capture-appstore-screenshots.mjs --skip-build
//   node scripts/capture-appstore-screenshots.mjs --device "iPhone 17 Pro Max"

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'docs/screenshots/appstore/iphone-6.9');
const DERIVED_DATA = '/tmp/minptt-ios-sim-build';
const BUNDLE_ID = 'dev.cmwang.minptt';
const CLEAN_FAVORITES = 'NBA,iOS,Tech_Job,Baseball,Stock,Lifeismoney,PC_Shopping,Soft_Job';

const PREFERRED_DEVICES = [
  'iPhone 17 Pro Max',
  'iPhone 16 Pro Max',
  'iPhone 15 Pro Max',
];

function parseArgs(argv) {
  let skipBuild = false;
  let keepBooted = false;
  let deviceName = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--skip-build') skipBuild = true;
    else if (arg === '--keep-booted') keepBooted = true;
    else if (arg === '--device' && i + 1 < argv.length) deviceName = argv[++i];
  }
  return { skipBuild, keepBooted, deviceName };
}

function resolveDeveloperDir() {
  if (process.env.DEVELOPER_DIR && existsSync(process.env.DEVELOPER_DIR)) {
    return process.env.DEVELOPER_DIR;
  }
  const xcodeDev = '/Applications/Xcode.app/Contents/Developer';
  if (existsSync(xcodeDev)) return xcodeDev;
  return undefined;
}

const DEVELOPER_DIR = resolveDeveloperDir();
const XCODE_ENV = {
  ...process.env,
  ...(DEVELOPER_DIR ? { DEVELOPER_DIR } : {}),
};

function runCmd(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...XCODE_ENV, ...(opts.env ?? {}) },
    encoding: 'utf8',
    stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
  if (res.status !== 0 && !opts.allowFail) {
    const detail = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`Command failed (${cmd} ${args.join(' ')}):\n${detail}`);
  }
  return res;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getLatestIosRuntime() {
  const out = execFileSync('xcrun', ['simctl', 'list', 'runtimes', '-j'], {
    env: XCODE_ENV,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  const runtimes = (parsed.runtimes || [])
    .filter((r) => r.isAvailable && /iOS/i.test(r.name || r.identifier))
    .sort((a, b) => String(b.version || '').localeCompare(String(a.version || ''), undefined, { numeric: true }));
  if (runtimes.length === 0) {
    throw new Error(
      'No available iOS Simulator runtime found. Run `xcodebuild -downloadPlatform iOS` first.',
    );
  }
  return runtimes[0];
}

function ensureSimulatorDevice(preferredName) {
  const runtime = getLatestIosRuntime();
  const devicesJson = JSON.parse(
    execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], {
      env: XCODE_ENV,
      encoding: 'utf8',
    }),
  );
  const runtimeDevices = devicesJson.devices?.[runtime.identifier] || [];
  const candidates = preferredName ? [preferredName, ...PREFERRED_DEVICES] : PREFERRED_DEVICES;

  for (const name of candidates) {
    const existing = runtimeDevices.find((d) => d.name === name && d.isAvailable);
    if (existing) {
      return { udid: existing.udid, name: existing.name, runtime: runtime.name };
    }
  }

  // Create a fresh Simulator device on the installed iOS runtime
  const typesJson = JSON.parse(
    execFileSync('xcrun', ['simctl', 'list', 'devicetypes', '-j'], {
      env: XCODE_ENV,
      encoding: 'utf8',
    }),
  );
  const deviceTypes = typesJson.devicetypes || [];
  for (const name of candidates) {
    const dt = deviceTypes.find((t) => t.name === name);
    if (dt) {
      const udid = execFileSync(
        'xcrun',
        ['simctl', 'create', `MinPtt AppStore (${name})`, dt.identifier, runtime.identifier],
        { env: XCODE_ENV, encoding: 'utf8' },
      ).trim();
      return { udid, name, runtime: runtime.name };
    }
  }

  throw new Error('Could not find a 6.9"/6.7" iPhone Simulator device type in Xcode.');
}

async function fetchPttBoardArticles(board) {
  try {
    const res = await fetch(`https://www.ptt.cc/bbs/${encodeURIComponent(board)}/index.html`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const entries = [];
    const entryRe = /<div class="r-ent">([\s\S]*?)<div class="mark">/g;
    let m;
    while ((m = entryRe.exec(html)) !== null) {
      const chunk = m[1];
      const linkMatch = /<a href="\/bbs\/([^/]+)\/(M\.\d+\.A\.[0-9A-F]+)\.html">([\s\S]*?)<\/a>/i.exec(chunk);
      if (!linkMatch) continue;
      const nrecMatch = /<div class="nrec"><span[^>]*>([^<]+)<\/span><\/div>/i.exec(chunk);
      const rawScore = nrecMatch ? nrecMatch[1].trim() : '';
      const score = rawScore === '爆' ? 100 : /^\d+$/.test(rawScore) ? Number(rawScore) : 0;
      const title = linkMatch[3].replace(/<[^>]+>/g, '').trim();
      if (!title || title.startsWith('[公告]') || title.startsWith('Fw: [公告]')) continue;
      entries.push({
        board: linkMatch[1],
        id: linkMatch[2],
        title,
        score,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

async function fetchPreviousBoardPageArticles(board) {
  try {
    const res = await fetch(`https://www.ptt.cc/bbs/${encodeURIComponent(board)}/index.html`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const prevMatch = /href="(\/bbs\/[^"]+\/index\d+\.html)"[^>]*>&lsaquo;\s*上頁/i.exec(html);
    if (!prevMatch) return [];
    const prevRes = await fetch(`https://www.ptt.cc${prevMatch[1]}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!prevRes.ok) return [];
    const prevHtml = await prevRes.text();
    const entries = [];
    const entryRe = /<div class="r-ent">([\s\S]*?)<div class="mark">/g;
    let m;
    while ((m = entryRe.exec(prevHtml)) !== null) {
      const chunk = m[1];
      const linkMatch = /<a href="\/bbs\/([^/]+)\/(M\.\d+\.A\.[0-9A-F]+)\.html">([\s\S]*?)<\/a>/i.exec(chunk);
      if (!linkMatch) continue;
      const nrecMatch = /<div class="nrec"><span[^>]*>([^<]+)<\/span><\/div>/i.exec(chunk);
      const rawScore = nrecMatch ? nrecMatch[1].trim() : '';
      const score = rawScore === '爆' ? 100 : /^\d+$/.test(rawScore) ? Number(rawScore) : 0;
      const title = linkMatch[3].replace(/<[^>]+>/g, '').trim();
      if (!title || title.startsWith('[公告]')) continue;
      entries.push({ board: linkMatch[1], id: linkMatch[2], title, score });
    }
    return entries;
  } catch {
    return [];
  }
}

async function pickShowcaseArticles() {
  const [nbaLatest, nbaPrev, iosLatest, techLatest] = await Promise.all([
    fetchPttBoardArticles('NBA'),
    fetchPreviousBoardPageArticles('NBA'),
    fetchPttBoardArticles('iOS'),
    fetchPttBoardArticles('Tech_Job'),
  ]);
  const nbaAll = [...nbaLatest, ...nbaPrev];
  const boxscore =
    nbaAll.find((a) => /\[BOX\s*\]/i.test(a.title) && a.score >= 10) ||
    nbaAll.find((a) => /\[BOX\s*\]/i.test(a.title)) ||
    nbaAll.sort((a, b) => b.score - a.score)[0] ||
    null;

  const readerCandidates = [...iosLatest, ...nbaLatest, ...techLatest]
    .filter((a) => !boxscore || a.id !== boxscore.id)
    .filter((a) => !/\[BOX\s*\]|\[Live\]/i.test(a.title))
    .sort((a, b) => b.score - a.score);

  const darkReader = readerCandidates[0] || boxscore;
  const lightReader = readerCandidates[1] || readerCandidates[0] || boxscore;

  return { boxscore, darkReader, lightReader };
}

function getPngInfo(filePath) {
  const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', filePath], {
    encoding: 'utf8',
  });
  const width = Number(/pixelWidth:\s*(\d+)/.exec(out)?.[1] ?? 0);
  const height = Number(/pixelHeight:\s*(\d+)/.exec(out)?.[1] ?? 0);
  const hasAlpha = /hasAlpha:\s*yes/i.test(out);
  return { width, height, hasAlpha };
}

function ensureOpaquePng(filePath) {
  const info = getPngInfo(filePath);
  if (info.hasAlpha) {
    // App Store Connect rejects screenshots with alpha channels; flatten cleanly using macOS sips
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '100', filePath, '--out', `${filePath}.tmp.jpg`]);
    execFileSync('sips', ['-s', 'format', 'png', `${filePath}.tmp.jpg`, '--out', filePath]);
    rmSync(`${filePath}.tmp.jpg`, { force: true });
    return getPngInfo(filePath);
  }
  return info;
}

async function captureScenario(udid, scenario) {
  const { filename, appearance, hash, theme, action, waitMs } = scenario;
  runCmd('xcrun', ['simctl', 'terminate', udid, BUNDLE_ID], { allowFail: true });
  runCmd('xcrun', ['simctl', 'ui', udid, 'appearance', appearance]);
  await sleep(400);

  const launchEnv = {
    SIMCTL_CHILD_MINPTT_SIM_THEME: theme,
    SIMCTL_CHILD_MINPTT_SIM_FAVORITES: CLEAN_FAVORITES,
    ...(hash ? { SIMCTL_CHILD_MINPTT_SIM_HASH: hash } : {}),
    ...(action ? { SIMCTL_CHILD_MINPTT_SIM_ACTION: action } : {}),
  };

  runCmd('xcrun', ['simctl', 'launch', udid, BUNDLE_ID], { env: launchEnv });
  await sleep(waitMs);

  const outPath = join(OUT_DIR, filename);
  runCmd('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=png', outPath]);
  const info = ensureOpaquePng(outPath);
  console.log(`  ✓ ${filename} (${info.width}×${info.height}, alpha=${info.hasAlpha ? 'yes' : 'no'})`);
  return { filename, outPath, ...info };
}

async function main() {
  const { skipBuild, keepBooted, deviceName } = parseArgs(process.argv.slice(2));
  const sim = ensureSimulatorDevice(deviceName);
  console.log(`Using Simulator: ${sim.name} (${sim.runtime}, UDID=${sim.udid})`);

  if (!skipBuild) {
    console.log('1. Building App Store web bundle (self-update disabled) & syncing iOS...');
    runCmd('npm', ['run', 'build:mobile:appstore'], { inherit: true });
    runCmd('npm', ['run', 'cap:sync:ios'], { inherit: true });

    console.log('2. Compiling MinPtt for iOS Simulator...');
    runCmd(
      'xcodebuild',
      [
        '-project',
        'ios/App/App.xcodeproj',
        '-scheme',
        'App',
        '-configuration',
        'Debug',
        '-sdk',
        'iphonesimulator',
        '-destination',
        `id=${sim.udid}`,
        '-derivedDataPath',
        DERIVED_DATA,
        'CODE_SIGNING_ALLOWED=NO',
        'build',
      ],
      { inherit: true },
    );
  }

  const appPath = join(DERIVED_DATA, 'Build/Products/Debug-iphonesimulator/App.app');
  if (!existsSync(appPath)) {
    throw new Error(`Compiled simulator App.app not found at ${appPath}`);
  }

  console.log('3. Selecting clean live PTT showcase articles...');
  const { boxscore, darkReader, lightReader } = await pickShowcaseArticles();
  console.log(`   - Boxscore (80-col): ${boxscore ? `${boxscore.board}/${boxscore.id} ${boxscore.title}` : 'fallback'}`);
  console.log(`   - Reader (Dark):     ${darkReader ? `${darkReader.board}/${darkReader.id} ${darkReader.title}` : 'fallback'}`);
  console.log(`   - Reader (Light):    ${lightReader ? `${lightReader.board}/${lightReader.id} ${lightReader.title}` : 'fallback'}`);

  console.log('4. Booting Simulator & configuring 9:41 clean status bar...');
  runCmd('xcrun', ['simctl', 'boot', sim.udid], { allowFail: true });
  runCmd('xcrun', ['simctl', 'bootstatus', sim.udid, '-b']);
  runCmd('xcrun', [
    'simctl',
    'status_bar',
    sim.udid,
    'override',
    '--time',
    '9:41',
    '--dataNetwork',
    'wifi',
    '--wifiMode',
    'active',
    '--wifiBars',
    '3',
    '--cellularMode',
    'active',
    '--cellularBars',
    '4',
    '--batteryState',
    'charged',
    '--batteryLevel',
    '100',
  ]);

  runCmd('xcrun', ['simctl', 'uninstall', sim.udid, BUNDLE_ID], { allowFail: true });
  runCmd('xcrun', ['simctl', 'install', sim.udid, appPath]);

  // Warm up the freshly installed app once so WKWebView/Capacitor cold-start doesn't catch the splash screen
  runCmd('xcrun', ['simctl', 'ui', sim.udid, 'appearance', 'dark']);
  runCmd('xcrun', ['simctl', 'launch', sim.udid, BUNDLE_ID], {
    env: {
      SIMCTL_CHILD_MINPTT_SIM_THEME: 'dark',
      SIMCTL_CHILD_MINPTT_SIM_FAVORITES: CLEAN_FAVORITES,
      SIMCTL_CHILD_MINPTT_SIM_HASH: '#/_hot',
    },
  });
  await sleep(7500);

  mkdirSync(OUT_DIR, { recursive: true });

  const scenarios = [
    {
      filename: '01-hot-feed-dark.png',
      appearance: 'dark',
      theme: 'dark',
      hash: '#/_hot',
      waitMs: 9000,
    },
    {
      filename: '02-boards-favorites-dark.png',
      appearance: 'dark',
      theme: 'dark',
      hash: '#/_hot',
      action: 'tab:boards',
      waitMs: 5000,
    },
    {
      filename: '03-board-nba-dark.png',
      appearance: 'dark',
      theme: 'dark',
      hash: '#/NBA',
      waitMs: 5000,
    },
    ...(darkReader
      ? [
          {
            filename: '04-reader-dark.png',
            appearance: 'dark',
            theme: 'dark',
            hash: `#/${darkReader.board}/${darkReader.id}`,
            action: 'scrollPushes',
            waitMs: 5500,
          },
        ]
      : []),
    ...(boxscore
      ? [
          {
            filename: '05-board-mode-80col.png',
            appearance: 'dark',
            theme: 'dark',
            hash: `#/${boxscore.board}/${boxscore.id}`,
            action: 'boardMode:on',
            waitMs: 5500,
          },
        ]
      : []),
    ...(lightReader
      ? [
          {
            filename: '06-reader-light.png',
            appearance: 'light',
            theme: 'light',
            hash: `#/${lightReader.board}/${lightReader.id}`,
            waitMs: 5000,
          },
        ]
      : []),
    {
      filename: '07-settings-dark.png',
      appearance: 'dark',
      theme: 'dark',
      hash: '#/_hot',
      action: 'tab:settings',
      waitMs: 4500,
    },
  ];

  console.log(`5. Capturing ${scenarios.length} App Store screenshots into ${OUT_DIR}...`);
  const results = [];
  for (const sc of scenarios) {
    results.push(await captureScenario(sim.udid, sc));
  }

  runCmd('xcrun', ['simctl', 'terminate', sim.udid, BUNDLE_ID], { allowFail: true });
  if (!keepBooted) {
    runCmd('xcrun', ['simctl', 'shutdown', sim.udid], { allowFail: true });
  }

  console.log(`\nDone! Captured ${results.length} opaque App Store PNG screenshots in ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
