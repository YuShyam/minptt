// Assembles the GitHub Pages distribution site in `_site/`:
//   _site/index.html                   <- MinPtt download & AltStore/Obtainium landing page
//   _site/demo/                        <- Stable Web Demo build (dist-demo/) + demo-snapshot.json
//   _site/demo/nightly/                <- Nightly Web Demo build (dist-demo-nightly/) + demo-snapshot.json
//   _site/altstore-source.json         <- Stable AltStore source manifest
//   _site/altstore-nightly-source.json <- Nightly AltStore source manifest (when nightly release exists)
//   _site/obtainium-stable.json        <- Obtainium JSON import config (Stable)
//   _site/obtainium-nightly.json       <- Obtainium JSON import config (Nightly)
//   _site/latest-release.json          <- Latest APK/IPA direct download metadata
//   _site/icon-*.png & screenshots/*   <- Assets referenced by AltStore & landing page
//   _site/404.html & _site/.nojekyll   <- SPA fallback & raw GitHub Pages serving
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildObtainiumExportJson,
  generateAltStoreSourceFile,
} from './generate-altstore-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');
const demoDist = join(root, 'dist-demo');
const nightlyDemoDist = join(root, 'dist-demo-nightly');
const snapshotArtifactPath = join(root, 'artifacts/demo-snapshot.json');
const snapshotBaselinePath = join(root, 'site/demo-snapshot.json');
const snapshotPath = existsSync(snapshotArtifactPath) ? snapshotArtifactPath : snapshotBaselinePath;
const requireDemo = process.env.MINPTT_REQUIRE_DEMO === '1';

function verifyDemoAssets(demoDir, baseUrlPrefix, label, expectSnapshot) {
  const indexFile = join(demoDir, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error(`Missing ${label} index.html at ${indexFile}`);
  }
  const html = readFileSync(indexFile, 'utf8');
  const refs = [];
  const attrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:') || raw.startsWith('#')) {
      continue;
    }
    refs.push(raw);
  }
  if (refs.length === 0) {
    throw new Error(`${label} index.html contains no local asset references`);
  }
  for (const ref of refs) {
    let relPath;
    if (ref.startsWith(baseUrlPrefix)) {
      relPath = ref.slice(baseUrlPrefix.length);
    } else if (ref.startsWith('./')) {
      relPath = ref.slice(2);
    } else if (ref.startsWith('/')) {
      throw new Error(
        `${label} index.html contains root-relative asset "${ref}" outside "${baseUrlPrefix}"`,
      );
    } else {
      relPath = ref;
    }
    const cleanRel = relPath.split(/[?#]/)[0];
    if (!cleanRel) continue;
    const diskPath = join(demoDir, cleanRel);
    if (!existsSync(diskPath)) {
      throw new Error(`${label} references missing asset "${ref}" (expected at ${diskPath})`);
    }
  }
  if (expectSnapshot) {
    const snapFile = join(demoDir, 'demo-snapshot.json');
    if (!existsSync(snapFile)) {
      throw new Error(`${label} is missing demo-snapshot.json at ${snapFile}`);
    }
    const parsed = JSON.parse(readFileSync(snapFile, 'utf8'));
    if (!parsed || !Array.isArray(parsed.hotBoards) || !parsed.boards || !parsed.articles) {
      throw new Error(`${label} demo-snapshot.json failed schema validation`);
    }
  }
}

if (requireDemo) {
  if (!existsSync(join(demoDist, 'index.html'))) {
    console.error('Stable demo build not found — run `npm run build:demo` first.');
    process.exit(1);
  }
  if (!existsSync(join(nightlyDemoDist, 'index.html'))) {
    console.error('Nightly demo build not found — run `npm run build:demo:nightly` first.');
    process.exit(1);
  }
  if (!existsSync(snapshotPath)) {
    console.error('Demo snapshot not found — run `npm run demo:snapshot` first.');
    process.exit(1);
  }
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Copy static landing page (includes site/screenshots/*.webp & site/og-image.png; skip raw baseline snapshot at site root)
cpSync(join(root, 'site'), out, {
  recursive: true,
  filter: (src) => src !== snapshotBaselinePath,
});

// Copy icons to root of _site (for AltStore iconURL & favicon)
cpSync(join(root, 'public/favicon.svg'), join(out, 'favicon.svg'));
for (const f of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) {
  const src = join(root, 'public/icons', f);
  if (existsSync(src)) cpSync(src, join(out, f));
}

// Merge PNG fallbacks & AltStore screenshots from docs/screenshots into _site/screenshots
const shotsDir = join(root, 'docs/screenshots');
if (existsSync(shotsDir)) {
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  for (const shot of [
    'desktop.png',
    'desktop-light.png',
    'mobile-boards.png',
    'mobile-list.png',
    'mobile-reader-dark.png',
    'mobile-reader-light.png',
    'mobile-board-mode.png',
  ]) {
    const src = join(shotsDir, shot);
    if (existsSync(src)) cpSync(src, join(out, 'screenshots', shot));
  }
}

const hasSnapshot = existsSync(snapshotPath);

// Copy Stable Web Demo (/minptt/demo/) + static daily snapshot
const includedDemos = [];
if (existsSync(join(demoDist, 'index.html'))) {
  const demoOut = join(out, 'demo');
  cpSync(demoDist, demoOut, { recursive: true });
  if (hasSnapshot) {
    cpSync(snapshotPath, join(demoOut, 'demo-snapshot.json'));
  }
  const demoIndexPath = join(demoOut, 'index.html');
  const demoHtml = readFileSync(demoIndexPath, 'utf8');
  if (!demoHtml.includes('rel="canonical"')) {
    writeFileSync(
      demoIndexPath,
      demoHtml.replace(
        '</head>',
        '    <link rel="canonical" href="https://cmwang.dev/minptt/demo/" />\n  </head>',
      ),
      'utf8',
    );
  }
  verifyDemoAssets(demoOut, '/minptt/demo/', 'Stable demo (/minptt/demo/)', requireDemo || hasSnapshot);
  includedDemos.push('/demo/');
}

// Copy Nightly Web Demo (/minptt/demo/nightly/) + static daily snapshot
if (existsSync(join(nightlyDemoDist, 'index.html'))) {
  const nightlyOut = join(out, 'demo', 'nightly');
  cpSync(nightlyDemoDist, nightlyOut, { recursive: true });
  if (hasSnapshot) {
    cpSync(snapshotPath, join(nightlyOut, 'demo-snapshot.json'));
  }
  const nightlyIndexPath = join(nightlyOut, 'index.html');
  const nightlyHtml = readFileSync(nightlyIndexPath, 'utf8');
  if (!nightlyHtml.includes('name="robots"')) {
    writeFileSync(
      nightlyIndexPath,
      nightlyHtml.replace(
        '</head>',
        '    <meta name="robots" content="noindex, follow" />\n  </head>',
      ),
      'utf8',
    );
  }
  verifyDemoAssets(
    nightlyOut,
    '/minptt/demo/nightly/',
    'Nightly demo (/minptt/demo/nightly/)',
    requireDemo || hasSnapshot,
  );
  includedDemos.push('/demo/nightly/');
}

// Generate Obtainium JSON import configs (Stable & Nightly)
writeFileSync(
  join(out, 'obtainium-stable.json'),
  `${JSON.stringify(buildObtainiumExportJson({ nightly: false }), null, 2)}\n`,
  'utf8',
);
writeFileSync(
  join(out, 'obtainium-nightly.json'),
  `${JSON.stringify(buildObtainiumExportJson({ nightly: true }), null, 2)}\n`,
  'utf8',
);

// Generate AltStore manifests + latest release metadata from GitHub Releases
const { latestRelease } = await generateAltStoreSourceFile(join(out, 'altstore-source.json'), {
  latestReleaseOutputPath: join(out, 'latest-release.json'),
  nightlyOutputPath: join(out, 'altstore-nightly-source.json'),
});

// Bake latest release URLs & version numbers into landing page HTML
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const fallbackVersion = String(pkg.version || '0.1.0').replace(/^v/i, '');
const resolvedVersion = latestRelease.version || fallbackVersion;
const apkVersion = latestRelease.apkVersion || resolvedVersion;
const ipaVersion = latestRelease.ipaVersion || resolvedVersion;
const apkUrl = latestRelease.apkUrl || latestRelease.releaseUrl;
const ipaUrl = latestRelease.ipaUrl || latestRelease.releaseUrl;

const indexPath = join(out, 'index.html');
let html = readFileSync(indexPath, 'utf8');
html = html
  .replaceAll('__LATEST_APK_URL__', apkUrl)
  .replaceAll('__LATEST_IPA_URL__', ipaUrl)
  .replaceAll('__LATEST_APK_VERSION__', `v${apkVersion}`)
  .replaceAll('__LATEST_IPA_VERSION__', `v${ipaVersion}`);
writeFileSync(indexPath, html, 'utf8');

// Unknown paths: route /demo/nightly/* to Nightly Demo, /demo/* to Stable Demo, else landing page
writeFileSync(
  join(out, '404.html'),
  `<!doctype html><meta charset="utf-8"><title>MinPtt</title><script>
var p = location.pathname;
var n = p.indexOf('/demo/nightly/');
if (n >= 0) {
  location.replace(p.slice(0, n + 14) + location.hash);
} else {
  var i = p.indexOf('/demo/');
  location.replace(i >= 0 ? p.slice(0, i + 6) + location.hash : '/minptt/');
}
</script>
`,
  'utf8',
);
writeFileSync(join(out, '.nojekyll'), '', 'utf8');

console.log(
  `Built MinPtt Pages site into ${out} (version v${resolvedVersion}${
    includedDemos.length > 0 ? `, demos: ${includedDemos.join(', ')}` : ''
  }${hasSnapshot ? ', snapshot: demo-snapshot.json' : ''}).`,
);
