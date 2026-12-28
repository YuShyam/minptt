<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**A clean, ad-free, open-source PTT app for Android & iOS — browse without signing in, and never get interrupted by elevators or Wi-Fi↔5G switches.**

[繁體中文](README.md) · [English](README.en.md)

**[Website](https://cmwang.dev/minptt/?lang=en)** · **[Live Demo](https://cmwang.dev/minptt/demo/)** · **[Download APK / IPA](https://github.com/chiehmin/minptt/releases/latest)** · **[Wiki](https://github.com/chiehmin/minptt/wiki)**

[![Latest Release](https://img.shields.io/github/v/release/chiehmin/minptt?style=flat&label=Release&color=10b981)](https://github.com/chiehmin/minptt/releases/latest)
[![Mobile CI](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/mobile.yml?style=flat&label=APK%20%26%20IPA)](https://github.com/chiehmin/minptt/actions/workflows/mobile.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-6b7280?style=flat)](LICENSE)

</div>

---

## Live Web Demo (Real PTT Snapshot · No Install Needed)

Powered by a periodically refreshed real PTT snapshot — try MinPtt's layout, Hot Feed, swipe tabs, 80-column NBA ANSI Board Mode, in-board search, and all 3 themes right in your browser:

- 🌐 **[Stable Live Demo](https://cmwang.dev/minptt/demo/)** — Read-only real PTT snapshot (download the iOS / Android App for live full-site browsing, login, pushes, posting, and mailbox)
- 🧪 **[Nightly Live Demo](https://cmwang.dev/minptt/demo/nightly/)** — Continuously deployed from `main` to preview upcoming UI & features

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MinPtt Desktop 2-pane and Mobile Reader" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt Mobile App Showcase (Boards, Hot Feed, Light Reader, Dark Reader, 80-Col NBA Board Mode)" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/mobile-board-mode.png" alt="MinPtt 80-Column ANSI Board Mode (NBA Boxscore with zero line wrapping)" width="320" />
  <br />
  <sub><b>Auto-Detected 80-Column ANSI Board Mode</b> · Detects ANSI color art, box-drawing frames &amp; wide multi-column stats (ignoring signatures) to auto-switch NBA boxscores into zero-wrap 80-col view, with one-tap toggle back to clean reading</sub>
</p>

---

## Install

> **Browse without logging in:** Open the app and read boards, articles, and live pushes right away over stateless HTTPS — no PTT account required. Sign in anytime when you want to push, post, check mail, or sync favorites.

### Android (`.apk` · Obtainium Supported)
- ✨ **[One-Tap Add to Obtainium (Stable)](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · JSON: `https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[Download Latest Signed APK](https://github.com/chiehmin/minptt/releases/latest)**

### iOS / iPadOS (`.ipa` · Early Alpha Sideload via Sideloadly or AltStore / SideStore)

> **Early Alpha Note:** MinPtt is not on the App Store or Google Play yet. Honestly, sideloading with a free Apple ID is a hassle — it takes a computer setup and requires 7-day re-signing. It's meant for early Alpha testing right now; if community feedback is positive and stability matures, we plan to consider an official **App Store** and **Google Play** release. Full steps in the **[iOS Sideload Guide](docs/ios-sideload.md#english-guide)**.

#### Option 1: Sideloadly (Recommended — No AltServer Needed, Windows / macOS)
A reliable alternative when AltStore has issues:
1. Download and install **[Sideloadly](https://sideloadly.io/)** (Windows / macOS; on Windows, install the non-Microsoft Store versions of iTunes and iCloud).
2. Download the latest `minptt-*-ios-unsigned.ipa` from **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)**.
3. Connect your iPhone / iPad via USB, open Sideloadly, drag in the `.ipa`, sign in with your Apple ID, and click **Start** (supports automatic Wi-Fi refreshing on the same network).
4. On first install, trust the developer certificate in **Settings → General → VPN & Device Management** (on iOS 16+, also enable **Privacy & Security → Developer Mode**).

#### Option 2: AltStore / SideStore (Official Source Feed)
- ✨ **[One-Tap Add to AltStore](https://cmwang.dev/minptt/#altstore-source)** (`https://cmwang.dev/minptt/altstore-source.json`)
- Also works with **SideStore** and **LiveContainer** by importing the `.ipa`.

### Desktop / PC (Optional Self-Hosted Web PWA)
There is no standalone Windows / macOS / Linux desktop binary yet. To run the 2-pane desktop layout in a desktop browser or on a NAS, deploy the optional lightweight Hono + WebSocket Web PWA — see the **[Architecture & Self-Hosting Guide (Wiki)](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)** for architecture and setup details.

<details>
<summary><b>🧪 Nightly Preview Channel</b> — Obtainium &amp; AltStore</summary>

- **Web Demo Nightly** *(real PTT snapshot preview continuously deployed from `main`)*: https://cmwang.dev/minptt/demo/nightly/
- **Android Nightly (Obtainium):** [Add MinPtt Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON: `https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly (AltStore Source):** `https://cmwang.dev/minptt/altstore-nightly-source.json`

</details>

---

## Why MinPtt?

I wanted a modern, open-source, ad-free PTT app where elevators and Wi-Fi↔5G switches never interrupt reading — so I built one.

## Highlights

- **Browse Without Logging In:** Read boards, Hot Feed, articles, and live pushes straight away over stateless HTTPS with no PTT account needed; sign in only when pushing, posting, editing/deleting, using mail, or syncing favorites.
- **100% Open Source & Ad-Free:** Clean MIT-licensed UI with zero ads or commercial trackers. Credentials stay encrypted locally in Apple Keychain / AndroidKeyStore (opt-out cookieless anonymous aggregate telemetry in Settings, zero PII).
- **Multi-Account Login & 1-Tap Switching:** Save multiple PTT accounts safely in OS **Apple Keychain / AndroidKeyStore** — saved accounts are preserved on logout for instant one-tap switching.
- **Ultra-Stable Connection (Stateless HTTPS + On-Demand WSS):** Reading boards, articles, and live push polling run over stateless HTTPS — smooth across elevators, Wi-Fi ↔ 5G switches, and app switches with zero "disconnected" popups. BBS WebSocket (`wss://ws.ptt.cc/bbs`) connects strictly **on demand** when you push, post, edit/delete, check mail, or sync favorites — no unnecessary background connections or reconnect loops, paired with anti-storm cooldown protection and heartbeat keepalive while preserving desktop logins.
- **On-Device Hot Articles Ranking (No Cloud Backend):** Both **All-Site** and **Personal Favorites** hot feeds are computed **100% locally on your device** in the native app — no developer crawler, no cloud recommendation server, and your favorite boards or reading tastes are never uploaded. Uses adaptive push thresholds, time-decay scoring, per-board diversity decay, and 48 KB thumbnail hydration for instant zero-network `6h / 24h / 3d`, Favorites/All, and mixed/grouped switching (optional self-hosted Web PWA runs the exact same formula on your own server). See the full weights & math in the **[On-Device Hot Ranking Wiki](https://github.com/chiehmin/minptt/wiki/On-Device-Hot-Ranking)**.
- **Fluid Layout Across Phone, iPhone Duo, Tablet & Desktop:** One responsive interface adapts naturally to every screen size — bridges native iOS 27.1+ `UIVerticalBarEdge` and `horizontalSizeClass` so **iPhone Duo** docks navigation inside the right-edge shared vertical bar when closed (`466×678`) and transitions seamlessly into a 2-pane split reader when unfolded (`951×669` / `669×951`), alongside iPad, tablets, and desktop screens (via the optional self-hosted Web PWA — see **[Architecture & Self-Hosting Guide (Wiki)](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)**).
- **Auto-Detected 80-Column ANSI Board Mode:** Automatically detects ANSI color art, box-drawing tables, and wide multi-column stats (while ignoring signature blocks) — opening NBA boxscores or schedules switches straight into zero-wrap 80-column Board Mode, with one-tap toggle back to clean reading.
- **Mobile-First Gestures & Custom Reading Flows:** Horizontal swipe across tabs, **native 1:1 full-page interactive swipe-back** (revealing the previous screen with parallax across boards, articles, and mail), Android double-back-to-exit guard at root, mobile **full-bleed push layout**, **optional consecutive same-author push merging** (with burst micro-headers), **one-handed bottom reader dock** (push pill with 1-tap clear + refresh / smart jump / more, configurable left/right handedness), and long-press shortcuts — plus **custom startup page** (Hot Articles / Favorites / Hot Boards / Last Board), optional **reversed board article list** (newest at bottom with bottom pull-up refresh), **mixed or grouped-by-board Hot Feed**, **PTT favorite folders & separators with cross-folder drag reorder**, **continuous font scaling (75%–150%, with optional independent article scale)**, **3-tier list density (comfortable / compact / ultra-compact)**, **read-title contrast (distinct / subtle, incl. pinned notices)**, **classic & modern push color styles**, and Dark / OLED / High-Contrast Light themes.
- **Rich Reading Previews & Built-in Publishing Tools:** Automatic **Open Graph link preview cards**, **fail-closed EXIF/GIF metadata-stripped image upload (cancellable, with camera capture) & 1-tap URL shortener**, **long-press push actions (context-preserving highlight & jump bar for any ID, 1-tap copy, quote floor)**, **standalone OP inline author-note blocks**, **long-press multi-select batch mail deletion**, clickable **`>>N` floor jumps**, and forward-compatible dual-mode support for **PTT's upcoming new comment (`X`) & independent rating (`%`) systems** (live-verified on PTT2).

> **Complete Everyday PTT Toolkit:** Multi-account encrypted login & 1-tap switching · Real-time Live long-polling & BBS tail push sync · Live pushes (classic/modern colors, auto-split, full-bleed mobile) · Long-press ID push highlight with jump bar, filter, copy & quote · Fail-closed EXIF/GIF metadata-stripped image upload & 1-tap URL shortener · Board posting, replies with auto-saved drafts, editing your own post title & body, and 2-step delete · Full PTT Mailbox · PTT favorite folders, separators, cross-folder drag reorder & two-way sync · Mixed or grouped-by-board Hot Feed (`6h / 24h / 3d`) · Reversed board list, 3-tier list density & 75%–150% continuous font scaling · Inline OP push replies & `>>N` floor jump/quote · 280+ full-site board search & `#AID`/URL jump · Image previews, OG link preview cards & unified lightbox · Dual-mode PTT new comments & rating ready · Bookmarks, 100-item reading history, thread view & mute list.

## Development

```bash
npm install
npm run dev           # Local dev server
npm run test          # Full offline unit & contract test suite
npm run typecheck     # Strict frontend & backend TypeScript checks
```

See **[AGENTS.md](AGENTS.md)**, **[docs/manual-qa.md](docs/manual-qa.md)**, and the **[MinPtt GitHub Wiki](https://github.com/chiehmin/minptt/wiki)** for architecture, protocol details, and the pre-release QA checklist.

## License

[MIT](LICENSE)
