# MinPtt iOS 側載安裝指南 / iOS Sideloading Guide (`.ipa`)

[繁體中文](#繁體中文指南) · [English](#english-guide)

---

<a id="繁體中文指南"></a>

## 繁體中文指南

每一版 MinPtt 在 [GitHub Releases](https://github.com/chiehmin/minptt/releases) 都會由 GitHub Actions 自動編譯並附上 **未簽章真機版 `.ipa`**（ARM64，支援 iOS / iPadOS 15.0+）。

這個 `.ipa` 不使用任何付費 Apple Developer 專屬權限（不需要 Push、iCloud 或 App Groups），因此可以直接用**免費 Apple ID** 搭配 Sideloadly / AltStore / SideStore / LiveContainer 安裝到 iPhone 或 iPad 上使用。

### 方法 A（推薦）：使用 Sideloadly 安裝（免架設 AltServer、支援 Windows / macOS）

近期若遇到 AltStore 安裝或續簽異常，建議優先使用 **[Sideloadly](https://sideloadly.io/)**：

1. 下載並安裝 **[Sideloadly](https://sideloadly.io/)**（支援 Windows / macOS；Windows 需安裝非 Microsoft Store 版 iTunes 與 iCloud）。
2. 從 **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)**（或 [Nightly Pre-release](https://github.com/chiehmin/minptt/releases/tag/nightly)）下載最新的 `minptt-*-ios-unsigned.ipa`。
3. 用 USB 連接 iPhone / iPad，開啟 Sideloadly 拖入 `.ipa`、登入 Apple ID，點擊 **Start** 安裝（支援同區網 Wi-Fi 自動續簽）。
4. 首次安裝請至 iPhone **設定 → 一般 → VPN 與裝置管理** 信任開發者憑證（iOS 16+ 需於 **設定 → 隱私權與安全性 → 開發者模式** 開啟開發者模式）。

### 方法 B：AltStore / SideStore（訂閱官方軟體源）

在電腦與 iPhone 安裝好 **[AltStore](https://altstore.io/)** 或 **SideStore** 後訂閱 MinPtt 軟體源，釋出新版時可一鍵覆蓋升級並保留最愛看板與設定（亦支援 **LiveContainer** 匯入 `.ipa`）：

- 👉 **在 iPhone Safari 開啟 [官網一鍵加入按鈕](https://cmwang.dev/minptt/#altstore-source)**，點 **「一鍵加入 AltStore」**
- 或手動複製下方軟體源網址，到 **AltStore / SideStore → Sources → `+`** 貼上加入：
  - **正式版軟體源**：
    ```text
    https://cmwang.dev/minptt/altstore-source.json
    ```
  - **Nightly 預覽版軟體源**（搶先測試 `main` 最新版本）：
    ```text
    https://cmwang.dev/minptt/altstore-nightly-source.json
    ```

---

<a id="english-guide"></a>

## English Guide

Every MinPtt release automatically builds an **unsigned ARM64 `.ipa`** (iOS / iPadOS 15.0+) with zero paid Apple Developer entitlements — sideload it to your iPhone or iPad with a free Apple ID.

### Option A (Recommended): Sideloadly (No AltServer Needed, Windows / macOS)

A reliable choice when AltStore runs into issues:

1. Download and install **[Sideloadly](https://sideloadly.io/)** (Windows / macOS; on Windows, install the non-Microsoft Store versions of iTunes and iCloud).
2. Download the latest `minptt-*-ios-unsigned.ipa` from **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)** (or [Nightly Pre-release](https://github.com/chiehmin/minptt/releases/tag/nightly)).
3. Connect your iPhone / iPad via USB, open Sideloadly, drag in the `.ipa`, sign in with your Apple ID, and click **Start** (supports automatic Wi-Fi refreshing on the same network).
4. On first install, trust the developer certificate in **Settings → General → VPN & Device Management** (on iOS 16+, also enable **Settings → Privacy & Security → Developer Mode**).

### Option B: AltStore / SideStore (Official Source Feed)

Open [https://cmwang.dev/minptt/#altstore-source](https://cmwang.dev/minptt/#altstore-source) in iOS Safari for one-tap install, or add the source URL manually in **AltStore / SideStore → Sources → `+`** (also compatible with **LiveContainer**):

- **Stable Source**: `https://cmwang.dev/minptt/altstore-source.json`
- **Nightly Source**: `https://cmwang.dev/minptt/altstore-nightly-source.json`
