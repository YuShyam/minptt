<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**把純淨與流暢還給 PTT 閱讀——零廣告、開源的單一獨立 Android / iOS / Web 客戶端，手機原生直連批踢踢官方伺服器、免架設任何中繼主機。**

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
  <sub><b>桌面三欄 × 手機閱讀器（深色主題）</b> · 全站熱門文章聚合、自動分類快篩、推文分級與底部快速推文欄</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt 獨立手機 App 四大畫面預覽（熱門文章、看板與紀錄、高對比淺色閱讀、夜間推文）" width="100%" />
  <br />
  <sub><b>單一獨立手機 App（Android / iOS · 零伺服器直連）</b> · 熱門文章與縮圖、看板與瀏覽紀錄、高對比日間淺色、夜間推文與一鍵到底</sub>
</p>

---

## 為什麼要做 MinPtt？

都 AI 時代了，居然還沒有一款開源、無廣告的 PTT App，乾脆自己做一個。

所有連線與解析都直接在你的手機端完成，不需要中繼伺服器，零廣告與商業追蹤（App 內僅提供可於設定一鍵關閉的無 Cookie 匿名使用統計，絕不收集 PTT 帳號、看板或文章內容）：

| 核心功能 | 說明 |
|---|---|
| **單一 App 零伺服器直連** | Android 採原生 **OkHttp**、iOS 採原生 **URLSession / URLSessionWebSocketTask**，直接由手機透過 TLS 連線 `www.ptt.cc` 與 `wss://ws.ptt.cc/bbs`（原生注入 `Origin: https://term.ptt.cc`），免架設任何伺服器；帳密僅加密存於系統 **Apple Keychain / AndroidKeyStore** 並支援靜默自動登入 |
| **全站與最愛熱門文章聚合** | 零伺服器即時彙整全站熱門與最愛看板高推文，支援 **6h / 24h / 3天** 零延遲時間篩選、看板快篩、右側省流量縮圖預覽與 SWR 秒開快取 |
| **現代化閱讀、80 欄看板模式與即時推文** | 極簡 3 鍵閱讀頂欄、**80 欄原色 ANSI 看板模式**（自動偵測 NBA Boxscore / ANSI 色塊畫並一鍵切換、手機零斷行不裁切）、本文＋推文集中相冊燈箱（`no-referrer` 防破圖）、**即時推文輪詢＋樂觀顯示**（推文送出後瞬間出現並於 ~350ms 內同步 PTT 即時推文）、**Live 15 秒自動追文**、一鍵直達底部與推文 ID 快捷選單 |
| **完整互動：發文、回文、刪文與站內信** | 支援看板分類發文與文章回文（含自動保存草稿、引用原文開關與**發文後 0ms 即時顯示於列表**）、文章列表**長按／右鍵快捷選單**（收藏、同標題串、搜尋作者、分享、封鎖作者）與**本人文章二段確認刪除**（列表與閱讀頁皆支援）、完整 PTT 站內信箱（收件匣快取、閱讀、回覆、寄信與刪除）以及同步 PTT 我的最愛 |
| **全站看板搜尋、瀏覽紀錄與 `#AID` 直達** | 內建 280+ 精選全站看板索引並搭配即時 `www.ptt.cc` 看板驗證，在最愛或熱門頁皆可直接搜尋全站看板並一鍵收藏；自動保留最近 100 篇閱讀紀錄，貼上 `#1xxxxx (看板)`、板內 `#AID` 或完整 `ptt.cc` 網址即可一鍵開啟文章 |
| **行動優先與雙主題高對比** | 下拉更新、右滑返回、捲動位置保留、Android 返回鍵防誤退、iPhone 動態字級（Dynamic Type）；提供深邃暗黑、純黑 OLED 與 WCAG 高對比清爽淺色三種主題，橫跨手機、平板雙欄與桌面三欄 |

> 📖 **完整系統架構、PTT 協議與 `#AID` 演算法細節**：請見 **[MinPtt GitHub Wiki](https://github.com/chiehmin/minptt/wiki)**。

---

## 快速安裝（單一 App，免架設伺服器）

### Android（`.apk` · 支援 Obtainium 自動更新）
- ✨ **[一鍵加入 Obtainium 正式版自動更新](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · 📋 Obtainium JSON：`https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[前往 GitHub Releases 下載最新正式簽章 Android APK](https://github.com/chiehmin/minptt/releases/latest)**
- 採用固定正式簽章金鑰，未來新版可直接覆蓋升級並保留最愛看板、書籤、瀏覽紀錄與黑名單。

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

若希望在電腦瀏覽器或自家 NAS 上以 Web PWA 方式使用，可透過內建輕量 Node.js / Docker 容器啟動：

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

完整自架說明與開發指南請見 **[Wiki — 系統架構與自架部署](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)** 與 **[AGENTS.md](AGENTS.md)**。

---

## 開發與測試

```bash
npm run test          # 執行完整單元與契約測試（全站看板搜尋、匿名統計、AID、熱門排行、BBS 協議與提示比對、信箱、原生橋接、AltStore/Obtainium 契約）
npm run test:live     # 選配：於 PTT Test 板執行真實發文／單行與多行推文／回文／最愛／信箱端對端驗證（需本機 .env）
npm run typecheck     # 前後端嚴格 TypeScript 檢查
npm run version:check # 驗證 package.json / Android Gradle / iOS Xcode 版本一致
```

## License

[MIT](LICENSE)
