<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**A clean, ad-free, open-source PTT client for Android, iOS & Web — built so elevators and Wi-Fi↔5G switches never interrupt your reading.**

[繁體中文](README.md) · [English](README.en.md)

**[Website](https://cmwang.dev/minptt/?lang=en)** · **[Download APK / IPA](https://github.com/chiehmin/minptt/releases/latest)** · **[Documentation Wiki](https://github.com/chiehmin/minptt/wiki)** · **[iOS Sideload Guide](docs/ios-sideload.md#english-guide)**

[![Latest Release](https://img.shields.io/github/v/release/chiehmin/minptt?style=flat&label=Release&color=10b981)](https://github.com/chiehmin/minptt/releases/latest)
[![Mobile CI](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/mobile.yml?style=flat&label=APK%20%26%20IPA)](https://github.com/chiehmin/minptt/actions/workflows/mobile.yml)
[![Pages](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/pages.yml?style=flat&label=AltStore%20%26%20Pages)](https://cmwang.dev/minptt/)
[![License: MIT](https://img.shields.io/badge/License-MIT-6b7280?style=flat)](LICENSE)

</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MinPtt Desktop 3-pane and Mobile Reader" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt Mobile App Showcase" width="100%" />
</p>

---

## Install

### Android (`.apk` · Obtainium Supported)
- ✨ **[One-Tap Add to Obtainium (Stable)](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · JSON: `https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[Download Latest Signed APK](https://github.com/chiehmin/minptt/releases/latest)**

### iOS / iPadOS (`.ipa` · Sideloadly Recommended, AltStore / SideStore Supported)

No paid Apple Developer account required — sideload with a free Apple ID (see **[iOS Sideload Guide](docs/ios-sideload.md#english-guide)** for details):

#### Option 1: Sideloadly (Recommended — No AltServer Needed, Windows / macOS)
A reliable alternative when AltStore has issues:
1. Download and install **[Sideloadly](https://sideloadly.io/)** (Windows / macOS; on Windows, install the non-Microsoft Store versions of iTunes and iCloud).
2. Download the latest `minptt-*-ios-unsigned.ipa` from **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)**.
3. Connect your iPhone / iPad via USB, open Sideloadly, drag in the `.ipa`, sign in with your Apple ID, and click **Start** (supports automatic Wi-Fi refreshing on the same network).
4. On first install, trust the developer certificate in **Settings → General → VPN & Device Management** (on iOS 16+, also enable **Privacy & Security → Developer Mode**).

#### Option 2: AltStore / SideStore (Official Source Feed)
- ✨ **[One-Tap Add to AltStore](https://cmwang.dev/minptt/#altstore-source)** (`https://cmwang.dev/minptt/altstore-source.json`)
- Also works with **SideStore** and **LiveContainer** by importing the `.ipa`.

<details>
<summary><b>🧪 Nightly Preview Channel</b> — Obtainium &amp; AltStore</summary>

- **Android Nightly (Obtainium):** [Add MinPtt Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON: `https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly (AltStore Source):** `https://cmwang.dev/minptt/altstore-nightly-source.json`

</details>

---

## Why MinPtt?

In the AI era, there still wasn't an open-source, ad-free PTT app — so I built one. Clean, fast, and built so elevators or Wi-Fi↔5G switches never interrupt your reading.

## Highlights

- **Ultra-Stable Connection (No Elevator / Wi-Fi ↔ 5G Disconnects):** Browsing boards, reading articles, and real-time push updates run over stateless HTTPS — no fragile BBS long-connection means zero "disconnected" popups in elevators, during Wi-Fi ↔ 5G switches, or when switching apps. Interactive actions (push, post, delete, mail, favorites sync) use on-demand `wss://ws.ptt.cc/bbs` with heartbeat keepalive, OS Keychain / AndroidKeyStore encrypted silent auto-login, and background auto-reconnect that automatically preserves other active sessions (never kicking your desktop login offline).
- **Seamless Favorites Auto-Sync & Swipe Tabs:** Multi-page PTT favorites auto-sync seamlessly on login and pull-to-refresh with two-way star toggle sync; swipe horizontally across mobile tabs (`Hot All ⇄ Hot Favorites`, `Favorites ⇄ Hot ⇄ Bookmarks ⇄ History`).
- **Hot Articles Feed:** Client-side aggregation across top & favorite boards with `6h / 24h / 3d` instant filtering, right-side thumbnail previews, and SWR instant cold-start caching.
- **Full-Site Board Search & `#AID` Direct Jump:** Search across favorites, live hot boards, a curated 280+ board directory, and live `www.ptt.cc` verification from any board tab, plus 100-item reading history and instant `#AID` / PTT URL jumping.
- **Modern Reader, 80-Col ANSI Board Mode & Instant Pushes:** Streamlined 3-button header, auto-detected **80-column ANSI Board Mode** (full-width edge-to-edge NBA boxscores & ANSI art with authentic fg/bg colors), unified body + push lightbox, **instant optimistic push + real-time `/poll` hydration**, 15s Live refresh mode, Jump-to-Latest pushes, auto-split long comments, and Push User Bottom Sheet.
- **Full PTT Interactivity:** Board posting & article replying with auto-saved drafts and **instant 0ms optimistic post visibility**, long-press / right-click **Article Action Sheet** (bookmark, thread search, author search, share, block, and 2-step confirmed **delete own article** in both list and reader), plus a full PTT Mailbox (inbox, read, reply, compose, delete) and favorites sync.
- **Mobile-First Polish & Transparent Privacy:** Pull-to-refresh, swipe-right back, Android non-exit back stack, iOS Dynamic Type scaling, and Dark / OLED / High-Contrast Light themes. Cookieless anonymous usage statistics (version, platform, and coarse reliability codes via Umami with automatic `mp-edge` fallback — zero PII) can be opted out anytime in Settings. Includes full unit/contract tests (`npm run test`) and live Test-board BBS E2E (`npm run test:live`).

## License

[MIT](LICENSE)
