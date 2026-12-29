// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectHasAnsiArt } from '../../shared/pttParserCore';
import type { ArticleDetail } from '../../shared/types';
import { parseArticle, parseBoardPage } from '../../server/pttParser';
import { parseArticleDom, parseBoardPageDom } from './pttHtmlParser';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');
const GOLDEN_DIR = join(REPO_ROOT, 'scripts/fixtures/ui-golden');
const DEMO_SNAPSHOT_PATH = join(REPO_ROOT, 'site/demo-snapshot.json');

interface GoldenArticleSpec {
  id: string;
  kind: 'real-snapshot' | 'synthetic';
  articleKey: string;
  board: string;
  articleId: string;
  title: string;
  capturedAt: string;
  purpose: string;
  expected: {
    hasAnsiArt: boolean;
    commentMode: 'legacy' | 'nest';
    minPushes: number;
    exactPushes?: number;
    hasMedia?: boolean;
    hasRating?: boolean;
  };
}

interface GoldenHtmlSpec {
  id: string;
  file: string;
  kind: 'article' | 'board';
  board: string;
  articleId?: string;
  over18Confirmed: boolean;
  purpose: string;
  expected: Record<string, unknown>;
}

interface GoldenManifest {
  version: number;
  pttFormatVersion: number;
  capturedAt: string;
  articles: GoldenArticleSpec[];
  htmlFixtures: GoldenHtmlSpec[];
}

const manifest = JSON.parse(
  readFileSync(join(GOLDEN_DIR, 'manifest.json'), 'utf8'),
) as GoldenManifest;
const goldenArticles = JSON.parse(
  readFileSync(join(GOLDEN_DIR, 'articles.json'), 'utf8'),
) as Record<string, ArticleDetail>;

describe('Deterministic UI golden corpus (scripts/fixtures/ui-golden)', () => {
  it('has valid schema metadata and every manifest article present', () => {
    expect(manifest.version).toBe(1);
    expect(manifest.pttFormatVersion).toBeGreaterThanOrEqual(1);
    expect(manifest.articles.length).toBeGreaterThanOrEqual(9);
    expect(manifest.htmlFixtures.length).toBeGreaterThanOrEqual(5);

    for (const spec of manifest.articles) {
      expect(spec.purpose.trim().length).toBeGreaterThan(10);
      expect(goldenArticles[spec.articleKey]).toBeDefined();
    }
  });

  for (const spec of manifest.articles) {
    it(`article [${spec.id}] (${spec.board}/${spec.articleId}) matches expected contract`, () => {
      const article = goldenArticles[spec.articleKey];
      expect(article.board).toBe(spec.board);
      expect(article.id).toBe(spec.articleId);

      // Recompute detectHasAnsiArt directly from stored ANSI lines so changes
      // to shared/pttParserCore.ts are always verified even against static JSON.
      expect(detectHasAnsiArt(article.lines)).toBe(spec.expected.hasAnsiArt);
      expect(Boolean(article.hasAnsiArt)).toBe(spec.expected.hasAnsiArt);
      expect(article.commentMode ?? 'legacy').toBe(spec.expected.commentMode);
      expect(article.pushes.length).toBeGreaterThanOrEqual(spec.expected.minPushes);
      if (typeof spec.expected.exactPushes === 'number') {
        expect(article.pushes.length).toBe(spec.expected.exactPushes);
      }
      if (typeof spec.expected.hasMedia === 'boolean') {
        expect((article.media?.length ?? 0) > 0).toBe(spec.expected.hasMedia);
      }
      if (spec.expected.hasRating) {
        expect(article.rating?.enabled).toBe(true);
        expect(typeof article.rating?.score).toBe('number');
      }
    });
  }

  for (const fx of manifest.htmlFixtures) {
    it(`HTML fixture [${fx.id}] parses identically on client DOMParser and server Cheerio`, () => {
      const html = readFileSync(join(GOLDEN_DIR, fx.file), 'utf8');
      if (fx.kind === 'article') {
        const domRes = parseArticleDom(html, fx.board, fx.articleId ?? 'M.1.A.001', fx.over18Confirmed);
        const srvRes = parseArticle(html, fx.board, fx.articleId ?? 'M.1.A.001', fx.over18Confirmed);
        expect(domRes).toEqual(srvRes);

        const exp = fx.expected;
        expect(Boolean(domRes.hasAnsiArt)).toBe(exp.hasAnsiArt);
        expect(domRes.commentMode ?? 'legacy').toBe(exp.commentMode);
        if (typeof exp.requiresOver18 === 'boolean') {
          expect(Boolean(domRes.requiresOver18)).toBe(exp.requiresOver18);
        }
        if (typeof exp.pushCount === 'number') {
          expect(domRes.pushes).toHaveLength(exp.pushCount);
        }
        if (typeof exp.score === 'number') {
          expect(domRes.stats.score).toBe(exp.score);
        }
        if (typeof exp.imageCount === 'number') {
          expect(domRes.media).toHaveLength(exp.imageCount);
        }
        if (typeof exp.youtubeCount === 'number') {
          const ytSegs = domRes.lines.flatMap((l) => l.segments).filter((s) => s.type === 'youtube');
          expect(ytSegs).toHaveLength(exp.youtubeCount);
        }
        if (typeof exp.includesUrl === 'string') {
          const allUrls = domRes.lines
            .flatMap((l) => l.segments)
            .filter((s) => s.type === 'link')
            .map((s) => s.url);
          expect(allUrls).toContain(exp.includesUrl);
        }
        if (typeof exp.ratingScore === 'number') {
          expect(domRes.rating?.score).toBe(exp.ratingScore);
          expect(domRes.rating?.upvotes).toBe(exp.ratingUpvotes);
          expect(domRes.rating?.downvotes).toBe(exp.ratingDownvotes);
        }
      } else {
        const domRes = parseBoardPageDom(html, fx.board, null, null, fx.over18Confirmed);
        const srvRes = parseBoardPage(html, fx.board, null, null, fx.over18Confirmed);
        expect(domRes).toEqual(srvRes);

        const exp = fx.expected;
        expect(Boolean(domRes.requiresOver18)).toBe(exp.requiresOver18);
        if (typeof exp.articleCount === 'number') {
          expect(domRes.articles).toHaveLength(exp.articleCount);
        }
        if (typeof exp.pinnedCount === 'number') {
          expect(domRes.pinnedArticles).toHaveLength(exp.pinnedCount);
        }
        if (typeof exp.deletedCount === 'number') {
          expect(domRes.articles.filter((a) => a.isDeleted)).toHaveLength(exp.deletedCount);
        }
        if (typeof exp.prevPage === 'number') {
          expect(domRes.prevPage).toBe(exp.prevPage);
        }
      }
    });
  }
});

describe('Full site/demo-snapshot.json conservative ANSI invariant', () => {
  it('detects ANSI art on the pinned NBA/Baseball tables without mass false positives across all snapshot articles', () => {
    const demo = JSON.parse(readFileSync(DEMO_SNAPSHOT_PATH, 'utf8')) as {
      articles: Record<string, ArticleDetail>;
    };
    const entries = Object.entries(demo.articles);
    expect(entries.length).toBeGreaterThanOrEqual(50);

    const detectedKeys: string[] = [];
    for (const [key, article] of entries) {
      if (detectHasAnsiArt(article.lines)) {
        detectedKeys.push(key);
      }
    }

    // Pinned real boxscore & stats table must always be detected as ANSI art.
    if (demo.articles['nba:M.1798265140.A.C62']) {
      expect(detectedKeys).toContain('nba:M.1798265140.A.C62');
    }
    if (demo.articles['baseball:M.1798338503.A.67B']) {
      expect(detectedKeys).toContain('baseball:M.1798338503.A.67B');
    }
    // Real prose with ANSI background highlight & photo-heavy post must stay Reading Mode.
    expect(detectedKeys).not.toContain('gossiping:M.1798332486.A.0F7');
    expect(detectedKeys).not.toContain('c_chat:M.1798340569.A.F34');
    expect(detectedKeys).not.toContain('soft_job:M.1797814677.A.688');

    // Guardrail: conservative detector should never classify > 15% of general hot articles as ANSI art.
    expect(detectedKeys.length).toBeGreaterThanOrEqual(2);
    expect(detectedKeys.length / entries.length).toBeLessThanOrEqual(0.15);
  });
});
