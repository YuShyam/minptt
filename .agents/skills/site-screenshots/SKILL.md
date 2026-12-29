---
name: site-screenshots
description: >-
  Automatically captures fresh, crisp WebP & PNG app screenshots from the live MinPtt
  production server across Desktop (2-pane Dark & High-Contrast Light) and Mobile
  (Boards/History, Hot Articles with Thumbnails, Dark Reader, Light Reader) using
  Headless Chrome CDP, and composes framed README showcase mockups + OpenGraph card.
  Use whenever UI changes require refreshing landing page, AltStore, or README preview images.
---

# MinPtt Automated Screenshot & Mockup Generator

Captures up-to-date landing page, AltStore, and README showcase images directly from the built MinPtt production app using **zero external npm dependencies** (Node 22+ built-in WebSocket CDP, system Chrome/Chromium, and `cwebp`/`ffmpeg`).

## 1. Run the Capture Script

From the repository root:

```bash
npm run screenshots
```

What this automates:

1. Builds MinPtt (`npm run build`, skippable via `--skip-build`) and launches the local production server on an ephemeral `127.0.0.1` port.
2. Drives Headless Chrome via CDP with exact viewports, DPR, theme overrides (`dark` / `light`), and pinned live evergreen PTT content (`Soft_Job/M.1797814677.A.688` `#1hA7cLQ8` for text-rich reader shots and `NBA/M.1798265140.A.C62` `#1hBraqnY` for 80-column ANSI Board Mode):
   - `desktop.webp` / `desktop.png` — `1280×804 @ 1.5x` (`1920×1206`, Dark theme, 2-pane Desktop layout with 72px Left Navigation Rail and pinned text-rich article)
   - `desktop-light.webp` / `desktop-light.png` — `1280×804 @ 1.5x` (`1920×1206`, High-Contrast Light theme, 2-pane Desktop layout with 72px Left Navigation Rail)
   - `mobile-boards.webp` / `mobile-boards.png` — `414×810 @ 2x` (`828×1620`, Dark theme, Boards / Favorites / Bookmarks / History)
   - `mobile-list.webp` / `mobile-list.png` — `414×810 @ 2x` (`828×1620`, Dark theme, Hot Articles feed with `6h / 24h / 3天` filter & thumbnails)
   - `mobile-reader-light.webp` / `mobile-reader-light.png` — `414×810 @ 2x` (`828×1620`, High-Contrast Light theme, daytime reading & pushes)
   - `mobile-reader-dark.webp` / `mobile-reader-dark.png` — `414×810 @ 2x` (`828×1620`, Dark theme, text-rich article reader + push composer)
   - `mobile-board-mode.webp` / `mobile-board-mode.png` — `414×810 @ 2x` (`828×1620`, Dark theme, NBA Boxscore 80-column ANSI Board Mode with zero line wrapping)
3. Encodes optimized WebP files into `site/screenshots/` and syncs PNGs to `docs/screenshots/` (for AltStore `altstore-source.json` and `scripts/build-site.mjs` `<img onerror>` fallbacks).
4. Composes framed showcase mockups directly in Headless Chrome:
   - `docs/screenshots/readme-hero.png` (`1800×1040` — macOS browser frame + floating Dynamic Island iPhone)
   - `docs/screenshots/readme-mobile.png` (`2240×1032` — 5 staggered iPhones including 80-column NBA Boxscore Board Mode)
   - `site/og-image.png` (`1200×630` — OpenGraph / Twitter social share preview card)

### CLI Options

- `--skip-build`: reuse existing `dist/` and `dist-server/` builds.
- `--no-readme`: skip README composites and OG image.
- `--board <Board>` & `--article <ArticleId>`: override the pinned default reader article (`Soft_Job` / `M.1797814677.A.688`).
- `--nba-board <Board>` & `--nba-article <ArticleId>`: override the pinned NBA Boxscore Board Mode article (`NBA` / `M.1798265140.A.C62`).
- `--auto`: opt-in dynamic live text-rich article selection instead of the pinned default.
- `--chrome /path/to/chrome`: explicitly specify Chrome/Chromium binary.
- `--quality 86`: tune WebP quality (`50`–`100`, default `86`).
- `--dry-run`: verify Chrome and WebP encoder availability without writing files.

## 2. Visual Verification Checklist (Required)

After regenerating screenshots, always inspect `docs/screenshots/readme-hero.png`, `docs/screenshots/readme-mobile.png`, `docs/screenshots/mobile-reader-dark.png`, `docs/screenshots/mobile-board-mode.png`, `docs/screenshots/mobile-reader-light.png`, and `site/og-image.png` via `read_file` to verify:

1. Real live PTT content loaded cleanly (zero loading skeletons, zero error banners).
2. Reader screenshots display crisp, structured Chinese text + pushes (not an image-only post).
3. NBA Boxscore Board Mode screenshot displays the complete 80-column ANSI scoreboard with zero line wrapping and authentic colors.
4. Both dark and light theme shots show sharp contrast and readable CJK typography.
5. App header shows the current flat dark folded-ribbon icon without any removed badges or broken images.

## 3. Companion Store Asset Scripts & Copy Hygiene

- For App Store and Google Play assets, use `npm run screenshots:ios` (iOS Simulator `simctl` captures) and `npm run playstore:assets` (`scripts/generate-playstore-assets.mjs`).
- Never mention competing PTT clients in `README.md`, `site/`, AltStore/Obtainium metadata, or generated captions.
