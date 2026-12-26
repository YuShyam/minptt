<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**A clean, ad-free, open-source PTT client for Android, iOS & Web — connecting directly to PTT from your phone with zero relay server required.**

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
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt Standalone Mobile App Showcase" width="100%" />
</p>

---

## Install (Zero-Server Standalone Mobile App)

### Android (`.apk` · Obtainium Supported)
- ✨ **[One-Tap Add to Obtainium (Stable)](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · JSON: `https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[Download Latest Signed APK](https://github.com/chiehmin/minptt/releases/latest)**

### iOS / iPadOS (`.ipa` · AltStore Source Supported)
- ✨ **[One-Tap Add to AltStore](https://cmwang.dev/minptt/#altstore-source)** (`https://cmwang.dev/minptt/altstore-source.json`)
- 👉 **[Download Latest Unsigned ARM64 IPA](https://github.com/chiehmin/minptt/releases/latest)** · 📖 **[iOS Sideload Guide](docs/ios-sideload.md#english-guide)**

<details>
<summary><b>🧪 Nightly Preview Channel</b> — Obtainium &amp; AltStore</summary>

- **Android Nightly (Obtainium):** [Add MinPtt Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON: `https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly (AltStore Source):** `https://cmwang.dev/minptt/altstore-nightly-source.json`

</details>

---

## Why MinPtt?

In the AI era, there still wasn't an open-source, ad-free PTT app — so I built one. Everything runs directly on your device with zero relay servers and zero ads.

## Highlights

- **Zero-Server Native Transport & Secure Auto-Login:** Android (`OkHttp` + `AndroidKeyStore`) and iOS (`URLSession` + Apple Keychain) connect directly to `www.ptt.cc` and `wss://ws.ptt.cc/bbs` with `Origin: https://term.ptt.cc` injected on-device.
- **Hot Articles Feed:** Client-side aggregation across top & favorite boards with `6h / 24h / 3d` instant filtering, right-side thumbnail previews, and SWR instant cold-start caching.
- **Modern Reader & Push Experience:** Streamlined 3-button reader header, unified body + push lightbox, 15s Live refresh mode, one-tap Jump-to-Latest pushes, auto-split long comments, and a Push User Bottom Sheet (filter ID, search board, send mail, block).
- **Full PTT Interactivity:** Board posting & article replying with auto-saved drafts, full PTT Mailbox (inbox, read, reply, compose, delete), 100-item reading history, and instant `#AID` / PTT URL direct jump.
- **Mobile-First Polish:** Pull-to-refresh, swipe-right back, Android non-exit back stack, iOS Dynamic Type scaling, and Dark / OLED / High-Contrast Light themes.

## License

[MIT](LICENSE)
