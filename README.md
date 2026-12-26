<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**把純淨與流暢還給 PTT 閱讀——零廣告、開源的單一獨立 Android / iOS / Web 客戶端，手機原生直連批踢踢官方伺服器、免架設任何中繼主機，結合 JPTT 高效閱讀節奏與 BePTT 極簡雙欄美學。**

[繁體中文](README.md) · [English](README.en.md)

**[專案官網](https://cmwang.dev/minptt/)** · **[下載 APK / IPA](https://github.com/chiehmin/minptt/releases/latest)** · **[架構與協議 Wiki](https://github.com/chiehmin/minptt/wiki)** · **[iOS 側載指南](docs/ios-sideload.md#繁體中文指南)**

[![Latest Release](https://img.shields.io/github/v/release/chiehmin/minptt?style=flat&label=Release&color=10b981)](https://github.com/chiehmin/minptt/releases/latest)
[![Mobile CI](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/mobile.yml?style=flat&label=APK%20%26%20IPA)](https://github.com/chiehmin/minptt/actions/workflows/mobile.yml)
[![Pages](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/pages.yml?style=flat&label=AltStore%20%26%20Pages)](https://cmwang.dev/minptt/)
[![License: MIT](https://img.shields.io/badge/License-MIT-6b7280?style=flat)](LICENSE)

</div>

---

## 畫面預覽

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MinPtt 桌面三欄與手機閱讀頁（深色主題）" width="100%" />
  <br />
  <sub><b>桌面三欄 × 手機閱讀器（深色主題）</b> · 最愛／熱門看板、自動分類快篩、推文數分級、自動開圖與底部快速推文欄</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt 獨立手機 App 四大畫面預覽（看板、列表、淺色閱讀、深色推文）" width="100%" />
  <br />
  <sub><b>單一獨立手機 App（Android / iOS · 零伺服器直連）</b> · 看板探索、分類快篩列表、日間清爽淺色與夜間推文互動</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-terminal.png" alt="MinPtt 內建 80x24 ANSI 原生 PTT BBS 終端機" width="100%" />
  <br />
  <sub><b>內建 80×24 觸控原生 BBS 終端機</b> · 直連 <code>wss://ws.ptt.cc/bbs</code>，自動 Big5 → UTF-8 切換，隨時接管 2FA、站內信與發文</sub>
</p>

---

## 為什麼要做 MinPtt？

市面上的商業 PTT App 為了維持後端爬蟲與推播主機，往往在列表、內文與啟動頁塞滿廣告與追蹤；而過往開源專案則常卡在瀏覽器 CORS / WebSocket `Origin` 限制或缺乏維護而停擺。

**MinPtt 把所有解析與連線完全拉回你的裝置端：**

| 核心設計 | 特色說明 |
|---|---|
| **單一 App 零伺服器直連** | Android 採原生 **OkHttp**、iOS 採原生 **URLSession / URLSessionWebSocketTask**，直接由手機透過 TLS 連線 `https://www.ptt.cc` 與 `wss://ws.ptt.cc/bbs`（自動注入 `Origin: https://term.ptt.cc`），免架設任何伺服器、帳號密碼絕不經過第三方 |
| **自動分類快篩與同標題追劇** | 進板自動萃取熱門文章分類（`問卦`、`新聞`、`情報`、`心得`）一鍵過濾；置底公告自動收合；文章頁一鍵跳轉 `thread:` 同標題討論串 |
| **集中相冊與智慧開圖** | 自動彙整本文與全部推文中的圖片成單一縮放燈箱，強制 `no-referrer` 解決 Imgur 破圖，並支援省流量點擊展開與 YouTube 輕量預覽卡 |
| **推文雷達與樓層系統** | 樓層編號（`1F..NF`）、原 PO 徽章、點擊任意 ID 只看該 ID 推文、同 ID 連續推文視覺分組、快速跳樓層與推文有圖篩選 |
| **#AID 直接推文與原生終端** | 實作標準 `pttbbs` 48-bit `#AID` 雙向換算與即時 Big5 位元組計數；登入後可於文章頁直接推／噓／→、同步 PTT 我的最愛，遇到 2FA 或站內信可隨時滑開 80×24 觸控終端機 |
| **跨裝置一致美學** | 手機單欄＋安全區底欄、平板（iPad / Android）左右雙欄 Master-Detail、桌面三欄＋鍵盤快捷鍵（`j`/`k`/`r`/`g`/`t`）；支援深邃暗黑 / 純黑 OLED / 清爽淺色與本地黑名單 |

> 📖 **完整系統架構、PTT 協議與 `#AID` 演算法細節**：請見 **[MinPtt GitHub Wiki](https://github.com/chiehmin/minptt/wiki)**。

---

## 快速安裝（單一 App，免架設伺服器）

### Android（`.apk` · 支援 Obtainium 自動更新）
- ✨ **[一鍵加入 Obtainium 正式版自動更新](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · 📋 Obtainium JSON：`https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[前往 GitHub Releases 下載最新正式簽章 Android APK](https://github.com/chiehmin/minptt/releases/latest)**
- 採用固定正式簽章金鑰，未來新版可直接覆蓋升級並保留最愛看板、書籤與黑名單。

### iOS / iPadOS（`.ipa` · 透過 AltStore 側載自動更新）
- ✨ **[一鍵加入 AltStore 官方軟體源](https://cmwang.dev/minptt/#altstore-source)**（`https://cmwang.dev/minptt/altstore-source.json`）
- 👉 **[前往 GitHub Releases 下載最新未簽章 iOS IPA](https://github.com/chiehmin/minptt/releases/latest)** · 📖 **[完整 iOS 側載指南](docs/ios-sideload.md#繁體中文指南)**
- 無需付費 Apple Developer 帳號，使用免費 Apple ID 搭配 **AltStore / Sideloadly / LiveContainer** 即可安裝（AltStore + AltServer 可於同區網 Wi-Fi 自動續簽與檢查更新）。

<details>
<summary><b>🧪 Nightly 測試版（搶先體驗 main 最新建置）</b> — Obtainium 自動更新 APK &amp; iOS AltStore Nightly 軟體源</summary>

Nightly 預覽版在每次推送至 `main` 並通過自動化測試後發佈，與正式版共用相同 Bundle ID（`dev.cmwang.minptt`）與固定簽章金鑰：

- **Nightly Pre-release 頁面：** https://github.com/chiehmin/minptt/releases/tag/nightly
- **Android Nightly（Obtainium 一鍵訂閱）：** [一鍵加入 Obtainium Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON：`https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly（AltStore）：** [官網 Nightly 通道一鍵加入](https://cmwang.dev/minptt/#nightly-channel)
- **iOS Nightly AltStore 軟體源網址：**
  ```text
  https://cmwang.dev/minptt/altstore-nightly-source.json
  ```

</details>

---

## 選配：Web PWA 與本機開發（Docker / Node.js）

若希望在電腦瀏覽器或自家 NAS 上以 Web PWA 方式使用（無需 iOS 7 天續簽），可透過內建輕量 Node.js / Docker 容器啟動：

```bash
# Node.js 本機開發
npm install
npm run dev

# 正式版單一 Port 啟動（同時提供 PWA 與中繼）
npm run build && npm start

# 或使用 Docker
docker build -t minptt .
docker run -d -p 3000:3000 --name minptt minptt
```

完整自架說明、HTTPS PWA 安裝方式與開發指南請見 **[Wiki — 系統架構與自架部署](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)**。

---

## 開發與測試

```bash
npm run test          # 執行 26 項單元測試（AID、HTML 解析、BBS 協議、終端模擬、AltStore/Obtainium 連結契約）
npm run typecheck     # 前後端嚴格 TypeScript 檢查
npm run version:check # 驗證 package.json / Android Gradle / iOS Xcode 版本一致
```

## License

[MIT](LICENSE)
