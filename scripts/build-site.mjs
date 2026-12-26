// Assembles the GitHub Pages distribution site in `_site/`:
//   _site/index.html                  <- MinPtt download & AltStore/Obtainium landing page
//   _site/altstore-source.json        <- Stable AltStore source manifest
//   _site/altstore-nightly-source.json <- Nightly AltStore source manifest (when nightly release exists)
//   _site/obtainium-stable.json       <- Obtainium JSON import config (Stable)
//   _site/obtainium-nightly.json      <- Obtainium JSON import config (Nightly)
//   _site/latest-release.json         <- Latest APK/IPA direct download metadata
//   _site/icon-*.png & screenshots/*  <- Assets referenced by AltStore & landing page
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildObtainiumExportJson,
  generateAltStoreSourceFile,
} from './generate-altstore-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Copy static landing page (includes site/screenshots/*.webp & site/og-image.png)
cpSync(join(root, 'site'), out, { recursive: true });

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
    'desktop-terminal.png',
    'mobile-boards.png',
    'mobile-list.png',
    'mobile-reader-dark.png',
    'mobile-reader-light.png',
  ]) {
    const src = join(shotsDir, shot);
    if (existsSync(src)) cpSync(src, join(out, 'screenshots', shot));
  }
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

console.log(`Built MinPtt Pages site into ${out} (version v${resolvedVersion}).`);
