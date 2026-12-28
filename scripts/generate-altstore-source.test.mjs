import { describe, expect, it } from 'vitest';
import {
  buildAltStoreSource,
  buildNightlyAltStoreSource,
  buildNightlyAltStoreSourceFromReleases,
  BUNDLE_ID,
  CAMERA_USAGE_DESCRIPTION,
  formatAltStoreIsoDate,
  NIGHTLY_SOURCE_URL,
  SITE_BASE_URL,
  SOURCE_URL,
} from './generate-altstore-source.mjs';

describe('generate-altstore-source', () => {
  it('formats strict RFC 3339 date without fractional seconds', () => {
    expect(formatAltStoreIsoDate('2026-12-26T13:50:12.505Z')).toBe('2026-12-26T13:50:12Z');
  });

  it('builds stable AltStore manifest preferring stable releases over prereleases', () => {
    const releases = [
      {
        tag_name: 'nightly',
        name: 'Nightly Preview (v0.1.0-nightly+5 · abc1234)',
        prerelease: true,
        draft: false,
        published_at: '2026-12-26T14:00:00Z',
        body: 'Nightly build',
        assets: [
          {
            name: 'minptt-nightly-5-ios-unsigned.ipa',
            size: 4000000,
            browser_download_url:
              'https://github.com/chiehmin/minptt/releases/download/nightly/minptt-nightly-5-ios-unsigned.ipa',
          },
        ],
      },
      {
        tag_name: 'v0.1.0',
        name: 'v0.1.0',
        prerelease: false,
        draft: false,
        published_at: '2026-12-26T13:00:00Z',
        body: 'Initial stable release',
        assets: [
          {
            name: 'minptt-0.1.0-ios-unsigned.ipa',
            size: 3800000,
            browser_download_url:
              'https://github.com/chiehmin/minptt/releases/download/v0.1.0/minptt-0.1.0-ios-unsigned.ipa',
          },
        ],
      },
    ];

    const manifest = buildAltStoreSource(releases);
    expect(manifest.sourceURL).toBe(SOURCE_URL);
    expect(manifest.apps).toHaveLength(1);
    expect(manifest.apps[0].bundleIdentifier).toBe(BUNDLE_ID);
    expect(manifest.apps[0].version).toBe('0.1.0');
    expect(manifest.apps[0].versions).toHaveLength(1);
    expect(manifest.apps[0].versions[0].buildVersion).toBeUndefined();
    expect(manifest.apps[0].versions[0].downloadURL).toContain('minptt-0.1.0-ios-unsigned.ipa');
    expect(manifest.apps[0].appPermissions.privacy).toEqual({
      NSCameraUsageDescription: CAMERA_USAGE_DESCRIPTION,
    });
  });

  it('builds build-pinned Nightly AltStore manifest from nightly pre-release', () => {
    const releases = [
      {
        tag_name: 'nightly',
        name: 'Nightly Preview (v0.1.0-nightly+12 · 9f8e7d6)',
        prerelease: true,
        draft: false,
        published_at: '2026-12-26T14:10:00.123Z',
        body: 'Built from main @ `9f8e7d6`, run #12',
        assets: [
          {
            name: 'minptt-nightly-12-ios-unsigned.ipa',
            size: 4123456,
            browser_download_url:
              'https://github.com/chiehmin/minptt/releases/download/nightly/minptt-nightly-12-ios-unsigned.ipa',
          },
        ],
      },
    ];
    const nightly = buildNightlyAltStoreSourceFromReleases(releases);
    expect(nightly).not.toBeNull();
    expect(nightly.sourceURL).toBe(NIGHTLY_SOURCE_URL);
    expect(nightly.apps[0].version).toBe('0.1.0');
    expect(nightly.apps[0].buildVersion).toBe('12');
    expect(nightly.apps[0].downloadURL).toContain(
      'minptt-nightly-12-ios-unsigned.ipa?build=12&sha=9f8e7d6',
    );
    expect(nightly.apps[0].versionDate).toBe('2026-12-26T14:10:00Z');
    expect(nightly.apps[0].appPermissions.privacy).toEqual({
      NSCameraUsageDescription: CAMERA_USAGE_DESCRIPTION,
    });
  });

  it('defaults to the single cutting-edge nightly IPA asset with build/sha cache-buster', () => {
    const releases = [
      {
        tag_name: 'nightly',
        name: 'Nightly Preview (v0.4.4-nightly+107 · e920e70)',
        prerelease: true,
        draft: false,
        published_at: '2026-12-28T11:00:00Z',
        body: 'Built from main @ `e920e70`, run #107',
        assets: [
          {
            name: 'minptt-nightly-ios-unsigned.ipa',
            size: 1115793,
            browser_download_url:
              'https://github.com/chiehmin/minptt/releases/download/nightly/minptt-nightly-ios-unsigned.ipa',
          },
        ],
      },
    ];
    const nightly = buildNightlyAltStoreSourceFromReleases(releases);
    expect(nightly).not.toBeNull();
    expect(nightly.apps[0].downloadURL).toContain(
      'minptt-nightly-ios-unsigned.ipa?build=107&sha=e920e70',
    );
  });

  it('generates valid CLI nightly source directly', () => {
    const m = buildNightlyAltStoreSource({
      version: '0.1.0',
      buildVersion: '7',
      ipaSize: 4500000,
      sha: '1234567890',
    });
    expect(m.apps[0].buildVersion).toBe('7');
    expect(m.apps[0].downloadURL).toContain('minptt-nightly-ios-unsigned.ipa?build=7&sha=1234567');
    expect(m.apps[0].size).toBe(4500000);
    expect(m.news[0].imageURL).toBe(`${SITE_BASE_URL}/og-image.png`);
    expect(m.news[0].imageURL).not.toContain('desktop_3pane');
    expect(m.apps[0].appPermissions.privacy).toEqual({
      NSCameraUsageDescription: CAMERA_USAGE_DESCRIPTION,
    });
  });
});
