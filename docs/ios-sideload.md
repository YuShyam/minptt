# MinPtt iOS 側載安裝指南 / iOS Sideloading Guide (`.ipa`)

[繁體中文](#繁體中文指南) · [English](#english-guide)

---

<a id="繁體中文指南"></a>

## 繁體中文指南

每一版 MinPtt 在 [GitHub Releases](https://github.com/chiehmin/minptt/releases) 都會由 GitHub Actions 自動編譯並附上 **未簽章真機版 `.ipa`**（ARM64，支援 iOS / iPadOS 15.0+）。

這個 `.ipa` 是**單一獨立 App（零伺服器直連 PTT）**，不使用任何付費 Apple Developer 專屬權限（不需要 Push、iCloud 或 App Groups），因此可以直接用**免費 Apple ID** 搭配 AltStore / Sideloadly / LiveContainer 安裝到 iPhone 或 iPad 上使用。

### 方法 A（最推薦）：加入 AltStore 官方軟體源（自動更新）

先在電腦與 iPhone 安裝好 **[AltStore](https://altstore.io/)**，直接訂閱 MinPtt 軟體源，之後釋出新版時 AltStore 會自動顯示更新通知、一鍵覆蓋升級並保留最愛看板與設定：

- 👉 **在 iPhone Safari 開啟 [官網一鍵加入按鈕](https://cmwang.dev/minptt/#altstore-source)**，點 **「一鍵加入 AltStore」**
- 或手動複製下方軟體源網址，到 **AltStore → Sources → `+`** 貼上加入：
  - **正式版軟體源**：
    ```text
    https://cmwang.dev/minptt/altstore-source.json
    ```
  - **Nightly 預覽版軟體源**（搶先測試 `main` 最新版本）：
    ```text
    https://cmwang.dev/minptt/altstore-nightly-source.json
    ```

### 方法 B：手動下載 `.ipa` 安裝

1. 前往 [GitHub Releases](https://github.com/chiehmin/minptt/releases)（或 [Nightly Pre-release](https://github.com/chiehmin/minptt/releases/tag/nightly)），下載 `.ipa` 檔案。
2. 透過 **AltStore**（My Apps → `+`）、**Sideloadly**（拖曳 `.ipa` → 輸入 Apple ID → Start）或 **LiveContainer** 匯入安裝。
3. 首次安裝後前往 iPhone **設定 → 一般 → VPN 與裝置管理** 信任憑證，並於 **設定 → 隱私權與安全性 → 開發者模式** 開啟開發者模式（iOS 16+）。

---

<a id="english-guide"></a>

## English Guide

Every MinPtt release automatically builds an **unsigned ARM64 `.ipa`** (iOS / iPadOS 15.0+) with zero paid Apple Developer entitlements and zero backend server required — your iPhone/iPad connects directly to `www.ptt.cc` and `wss://ws.ptt.cc/bbs`.

### Recommended: Subscribe via AltStore Source

Open [https://cmwang.dev/minptt/#altstore-source](https://cmwang.dev/minptt/#altstore-source) in iOS Safari for one-tap install, or add the source URL manually in **AltStore → Sources → `+`**:

- **Stable Source**: `https://cmwang.dev/minptt/altstore-source.json`
- **Nightly Source**: `https://cmwang.dev/minptt/altstore-nightly-source.json`

### Manual Install

Download `minptt-*-ios-unsigned.ipa` from [GitHub Releases](https://github.com/chiehmin/minptt/releases) and sideload via **AltStore**, **Sideloadly**, or **LiveContainer**.
