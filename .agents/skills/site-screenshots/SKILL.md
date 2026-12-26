---
name: site-screenshots
description: >-
  Automatically captures fresh, crisp WebP & PNG app screenshots from the live MinPtt
  production server across Desktop (3-pane Dark & High-Contrast Light) and Mobile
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
2. Drives Headless Chrome via CDP with exact viewports, DPR, theme overrides (`dark` / `light`), and real live PTT content:
   - `desktop.webp` / `desktop.png` — `1280×804 @ 1.5x` (`1920×1206`, Dark theme, 3-pane Desktop layout with live article & image)
   - `desktop-light.webp` / `desktop-light.png` — `1280×804 @ 1.5x` (`1920×1206`, High-Contrast Light theme, 3-pane Desktop layout)
   - `mobile-boards.webp` / `mobile-boards.png` — `414×860 @ 2x` (`828×1720`, Dark theme, Boards / Favorites / Bookmarks / History)
   - `mobile-list.webp` / `mobile-list.png` — `414×860 @ 2x` (`828×1720`, Dark theme, Hot Articles feed with `6h / 24h / 3天` filter & thumbnails)
   - `mobile-reader-light.webp` / `mobile-reader-light.png` — `414×860 @ 2x` (`828×1720`, High-Contrast Light theme, daytime reading & pushes)
   - `mobile-reader-dark.webp` / `mobile-reader-dark.png` — `414×860 @ 2x` (`828×1720`, Dark theme, article reader + push composer)
3. Encodes optimized WebP files into `site/screenshots/` and syncs PNGs to `docs/screenshots/` (for AltStore `altstore-source.json` and `<img onerror>` fallbacks).
4. Composes framed showcase mockups directly in Headless Chrome:
   - `docs/screenshots/readme-hero.png` (`1800×1040` — macOS browser frame + floating Dynamic Island iPhone)
   - `docs/screenshots/readme-mobile.png` (`1920×1000` — 4 staggered iPhones with feature legend dots)
   - `site/og-image.png` (`1200×630` — OpenGraph / Twitter social share preview card)

### CLI Options

- `--skip-build`: reuse existing `dist/` and `dist-server/` builds.
- `--no-readme`: skip README composites and OG image.
- `--chrome /path/to/chrome`: explicitly specify Chrome/Chromium binary.
- `--quality 86`: tune WebP quality (`50`–`100`, default `86`).
- `--dry-run`: verify Chrome and WebP encoder availability without writing files.

## 2. Visual Verification Checklist (Required)

After regenerating screenshots, always inspect `docs/screenshots/readme-hero.png`, `docs/screenshots/readme-mobile.png`, `docs/screenshots/desktop-light.png`, `docs/screenshots/mobile-reader-light.png`, and `site/og-image.png` via `read_file` to verify:

1. Real live PTT content loaded cleanly (zero loading skeletons, zero error banners).
2. Both dark and light theme shots show sharp contrast and readable CJK typography.
3. App header shows the current `P_` icon without any removed badges or permanent dots.
4. No broken images or horizontal overflow in any viewport.
