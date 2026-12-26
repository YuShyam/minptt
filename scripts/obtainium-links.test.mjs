import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BUNDLE_ID,
  NIGHTLY_SOURCE_URL,
  OBTAINIUM_NIGHTLY_JSON_URL,
  OBTAINIUM_STABLE_JSON_URL,
  SOURCE_URL,
} from './generate-altstore-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OBTAINIUM_REDIRECT_RE = /https:\/\/apps\.obtainium\.imranr\.dev\/redirect\?r=[^"'\s)]+/g;

function decodeObtainiumRedirect(urlStr) {
  const parsed = new URL(urlStr);
  const r = parsed.searchParams.get('r');
  expect(r, 'redirect URL must carry non-empty ?r= parameter').toBeTruthy();
  expect(r.startsWith('obtainium://app/')).toBe(true);
  const rawJson = decodeURIComponent(r.slice('obtainium://app/'.length));
  const appConfig = JSON.parse(rawJson);
  const settings = JSON.parse(appConfig.additionalSettings);
  return { appConfig, settings };
}

describe('Obtainium & AltStore distribution links across site/index.html and README.md', () => {
  const siteHtml = readFileSync(join(root, 'site/index.html'), 'utf8');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const readmeEn = readFileSync(join(root, 'README.en.md'), 'utf8');

  it('validates Stable and Nightly Obtainium links in site/index.html', () => {
    const links = siteHtml.match(OBTAINIUM_REDIRECT_RE) ?? [];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).not.toMatch(/[()]/);
    }

    const decoded = links.map(decodeObtainiumRedirect);
    const stable = decoded.find((d) => d.settings.includePrereleases === false);
    const nightly = decoded.find((d) => d.settings.includePrereleases === true);

    expect(stable).toBeDefined();
    expect(nightly).toBeDefined();

    expect(stable.appConfig).toMatchObject({
      id: BUNDLE_ID,
      url: 'https://github.com/chiehmin/minptt',
      author: 'chiehmin',
    });
    const stableApkRe = new RegExp(stable.settings.apkFilterRegEx);
    expect(stableApkRe.test('minptt-0.1.0-android.apk')).toBe(true);
    expect(stableApkRe.test('minptt-nightly-android.apk')).toBe(false);

    expect(nightly.appConfig).toMatchObject({
      id: BUNDLE_ID,
      url: 'https://github.com/chiehmin/minptt',
      author: 'chiehmin',
    });
    expect(nightly.settings.fallbackToOlderReleases).toBe(true);
    expect(nightly.settings.releaseTitleAsVersion).toBe(true);
    expect(nightly.settings.versionDetection).toBe(true);
    expect(nightly.settings.refreshBeforeDownload).toBe(true);

    const titleFilterRe = new RegExp(nightly.settings.filterReleaseTitlesByRegEx);
    const sampleTitle = 'Nightly Preview (v0.1.0-nightly+12 · 4b5e707)';
    expect(titleFilterRe.test(sampleTitle)).toBe(true);
    expect(titleFilterRe.test('v0.1.0')).toBe(false);

    const versionExtractRe = new RegExp(nightly.settings.versionExtractionRegEx);
    expect(sampleTitle.match(versionExtractRe)?.[0]).toBe('0.1.0-nightly+12');

    const nightlyApkRe = new RegExp(nightly.settings.apkFilterRegEx);
    expect(nightlyApkRe.test('minptt-nightly-android.apk')).toBe(true);
    expect(nightlyApkRe.test('minptt-0.1.0-android.apk')).toBe(false);
  });

  it('keeps Obtainium links in README.md and README.en.md identical to site/index.html', () => {
    const siteLinks = siteHtml.match(OBTAINIUM_REDIRECT_RE) ?? [];
    const readmeLinks = readme.match(OBTAINIUM_REDIRECT_RE) ?? [];
    const readmeEnLinks = readmeEn.match(OBTAINIUM_REDIRECT_RE) ?? [];
    expect(readmeLinks).toEqual(siteLinks);
    expect(readmeEnLinks).toEqual(siteLinks);
  });

  it('points all AltStore & Obtainium JSON links to GitHub Pages HTTPS endpoints', () => {
    expect(siteHtml).toContain(`altstore://source?url=${encodeURIComponent(SOURCE_URL)}`);
    expect(siteHtml).toContain(`altstore://source?url=${encodeURIComponent(NIGHTLY_SOURCE_URL)}`);
    expect(siteHtml).toContain(OBTAINIUM_STABLE_JSON_URL);
    expect(siteHtml).toContain(OBTAINIUM_NIGHTLY_JSON_URL);
    expect(readme).toContain(SOURCE_URL);
    expect(readme).toContain(NIGHTLY_SOURCE_URL);
    expect(readme).toContain(OBTAINIUM_STABLE_JSON_URL);
    expect(readme).toContain(OBTAINIUM_NIGHTLY_JSON_URL);
    expect(siteHtml).not.toContain('releases/download/nightly/altstore-nightly-source.json');
    expect(readme).not.toContain('releases/download/nightly/altstore-nightly-source.json');
  });
});
