export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly string[] | null;
  build: string | null;
}

const CORE_PART_RE = /^\d+$/;
const PRERELEASE_IDENT_RE = /^[0-9A-Za-z-]+$/;

/**
 * Strictly parses a 3-part SemVer string (with optional `v` prefix, prerelease suffix,
 * and `+build` metadata). Returns `null` for malformed inputs.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^[vV]/, '');
  if (!trimmed) return null;

  const plusIdx = trimmed.indexOf('+');
  const build = plusIdx >= 0 ? trimmed.slice(plusIdx + 1) : null;
  if (plusIdx >= 0 && !build) return null;

  const withoutBuild = plusIdx >= 0 ? trimmed.slice(0, plusIdx) : trimmed;
  const dashIdx = withoutBuild.indexOf('-');
  const corePart = dashIdx >= 0 ? withoutBuild.slice(0, dashIdx) : withoutBuild;
  const prePart = dashIdx >= 0 ? withoutBuild.slice(dashIdx + 1) : null;

  const coreSegments = corePart.split('.');
  if (coreSegments.length !== 3) return null;
  if (!coreSegments.every((seg) => CORE_PART_RE.test(seg))) return null;

  const major = Number(coreSegments[0]);
  const minor = Number(coreSegments[1]);
  const patch = Number(coreSegments[2]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  let prerelease: string[] | null = null;
  if (prePart !== null) {
    if (!prePart) return null;
    const parts = prePart.split('.');
    if (!parts.every((part) => part.length > 0 && PRERELEASE_IDENT_RE.test(part))) {
      return null;
    }
    prerelease = parts;
  }

  return { major, minor, patch, prerelease, build };
}

export function isValidSemver(raw: string): boolean {
  return parseSemver(raw) !== null;
}

/**
 * Compares two SemVer 2.0.0 version strings (`a` vs `b`).
 * Returns `1` if `a > b`, `-1` if `a < b`, and `0` if equal (or either input is invalid).
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (pa.prerelease === null && pb.prerelease === null) return 0;
  if (pa.prerelease === null) return 1; // stable beats prerelease
  if (pb.prerelease === null) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = CORE_PART_RE.test(idA) ? Number(idA) : null;
    const numB = CORE_PART_RE.test(idB) ? Number(idB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
      continue;
    }
    // SemVer 2.0.0 §11.4.3: numeric identifiers always have lower precedence than non-numeric
    if (numA !== null) return -1;
    if (numB !== null) return 1;
    return idA < idB ? -1 : 1;
  }

  return 0;
}

export function isNightlyVersion(version: string): boolean {
  return /-nightly(?:\.|\+|$)/i.test(version.trim());
}

/**
 * Returns `true` strictly when `latestVersion` is a valid SemVer newer than `currentVersion`.
 *
 * Nightly builds (e.g. `0.3.5-nightly+42.abc1234`) are built ahead of stable `0.3.5`,
 * so they only report an available update once a strictly newer stable release (`> 0.3.5`) ships.
 */
export function hasNewerUpdate(latestVersion: string, currentVersion: string): boolean {
  const parsedLatest = parseSemver(latestVersion);
  const parsedCurrent = parseSemver(currentVersion);
  if (!parsedLatest || !parsedCurrent) return false;

  if (isNightlyVersion(currentVersion) && parsedLatest.prerelease === null) {
    const currentBase = `${parsedCurrent.major}.${parsedCurrent.minor}.${parsedCurrent.patch}`;
    return compareSemver(latestVersion, currentBase) > 0;
  }

  return compareSemver(latestVersion, currentVersion) > 0;
}

/**
 * Formats a binary byte count as a compact human-readable MB label (e.g. `"3.8 MB"`).
 */
export function formatAssetSize(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}
