<div align="center">

<img src="public/favicon.svg" alt="MinPtt Logo" width="88" height="88" />

# MinPtt

**把純淨與流暢還給 PTT 閱讀——開源、無廣告的現代化 Android / iOS PTT App，免登入即可純瀏覽，進電梯或切換 Wi-Fi / 5G 也不斷線。**

[繁體中文](README.md) · [English](README.en.md)

**[專案官網](https://cmwang.dev/minptt/)** · **[線上試用 Demo](https://cmwang.dev/minptt/demo/)** · **[下載 APK / IPA](https://github.com/chiehmin/minptt/releases/latest)** · **[Wiki](https://github.com/chiehmin/minptt/wiki)**

[![Latest Release](https://img.shields.io/github/v/release/chiehmin/minptt?style=flat&label=Release&color=10b981)](https://github.com/chiehmin/minptt/releases/latest)
[![Mobile CI](https://img.shields.io/github/actions/workflow/status/chiehmin/minptt/mobile.yml?style=flat&label=APK%20%26%20IPA)](https://github.com/chiehmin/minptt/actions/workflows/mobile.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-6b7280?style=flat)](LICENSE)

</div>

---

## 線上試用（內建真實 PTT 定期更新快照）

內建定期更新的真實 PTT 靜態快照，免安裝即可在瀏覽器體驗排版、熱門文章、左右滑動切換、80 欄 NBA 計分板看板模式與三種主題：

- 🌐 **[正式版線上試用（Live Demo）](https://cmwang.dev/minptt/demo/)**：純瀏覽定期更新的真實 PTT 熱門文章、精選看板與文章內文（登入、推文、發文與站內信請下載 iOS / Android App）
- 🧪 **[Nightly 線上試用（Nightly Demo）](https://cmwang.dev/minptt/demo/nightly/)**：每次推送至 `main` 自動部署，搶先體驗與檢驗最新開發中的介面與功能

---

## 畫面預覽

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MinPtt 桌面雙欄與手機閱讀頁（深色主題）" width="100%" />
  <br />
  <sub><b>桌面雙欄 × 手機閱讀器（深色主題）</b> · 本機計算熱門文章聚合、自動分類快篩、極簡推文篩選列與底部快速推文欄</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MinPtt 手機 App 五大畫面預覽（看板與紀錄、熱門文章、高對比淺色閱讀、夜間閱讀、80 欄 NBA 計分板看板模式）" width="100%" />
  <br />
  <sub><b>手機 App 實機畫面（Android / iOS）</b> · 看板與紀錄、熱門文章與縮圖、高對比日間淺色、夜間純淨閱讀、80 欄 NBA 計分板看板模式</sub>
</p>

<p align="center">
  <img src="docs/screenshots/mobile-board-mode.png" alt="MinPtt 80 欄原色 ANSI 看板模式（NBA Boxscore 計分板零折行）" width="320" />
  <br />
  <sub><b>自動偵測 80 欄原色 ANSI 看板模式</b> · 自動辨識 ANSI 色塊／繪圖、製表框線與寬版多欄數據表（避開簽名檔誤判），點開 NBA Boxscore 或賽程文即自動零折行對齊，也可隨時一鍵切回純淨閱讀</sub>
</p>

---

## 為什麼要做 MinPtt？

想找一款介面現代、100% 開源無廣告、且進電梯或切換網路不會動不動斷線的 PTT App，乾脆自己動手做一個。

| 核心亮點 | 說明 |
|---|---|
| **免登入即可純瀏覽** | 開啟 App **免 PTT 帳號、免登入**即可透過無狀態 HTTPS 瀏覽全站熱門文章、看板列表、文章內文與即時推文；僅在推文、發文、修刪文、站內信與同步我的最愛時才需登入 |
| **100% 開源無廣告** | MIT 授權、零廣告與商業追蹤；帳密僅加密存於系統 **Apple Keychain / AndroidKeyStore**（App 內僅提供可於設定一鍵關閉的無 Cookie 匿名使用統計，絕不收集 PTT 帳號、看板或文章內容） |
| **多帳號登入與一鍵切換** | 支援多組 PTT 帳號加密儲存於系統 **Apple Keychain / AndroidKeyStore**，登出仍安全保留已存帳號清單，隨時一鍵快速切換登入 |
| **進電梯／切網路不斷線** | **無狀態 HTTPS 閱讀 ＋ 隨需連線（On-Demand）**：閱讀看板、看文章與即時追文全走無狀態 HTTPS，進電梯、切換 Wi-Fi / 5G 或鎖屏切 App 依然順暢不中斷、絕不彈「已斷線」；推文、發文、修刪文、站內信與最愛同步時才**隨需連線（On-Demand）** `wss://ws.ptt.cc/bbs`，背景不維持無謂連線也不頻繁重連，並內建**防風暴冷卻保護**與**自動保留其他登入**（不踢電腦版下線） |
| **本機計算熱門文章（非雲端）** | **100% 裝置端即時運算**全站與個人最愛熱門文章，沒有開發者後端爬蟲與雲端推薦伺服器，也絕不上傳你的最愛看板清單與閱讀偏好；內建自適應推文門檻、時間衰減公式、看板多樣性降權與 48 KB 縮圖預載，支援 `6h / 24h / 3天`、全站／最愛、混搭／分區零網路即時切換（選配自架 Web PWA 亦於你自己的伺服器執行相同演算法）。完整權重與公式詳見 **[本機熱門文章排行演算法 Wiki](https://github.com/chiehmin/minptt/wiki/On-Device-Hot-Ranking)** |
| **手機、iPhone Duo、平板與大螢幕自適應** | 一套介面自然適配各種螢幕尺寸：原生串接 iOS 27.1+ `UIVerticalBarEdge` 與 `horizontalSizeClass`，在 **iPhone Duo** 合蓋外螢幕（`466×678`）將導覽列收進右側共享垂直列、展開大螢幕（`951×669`／`669×951`）即時切換為雙欄並列閱讀；iPad / 平板與桌面大螢幕（選配自架 Web PWA，見 **[系統架構與自架部署指南](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)**）亦享有一致流暢的雙欄體驗 |
| **自動偵測 80 欄 ANSI 看板模式** | 自動偵測 ANSI 色塊／繪圖、製表框線與寬版多欄數據表（並避開簽名檔誤判），點開 NBA Boxscore 或賽程戰績文即自動切換 80 欄零折行原色看板模式，亦可隨時一鍵切回純淨閱讀 |
| **Mobile-First 原生手勢與自訂閱讀習慣** | 左右滑動流暢切換分頁、**原生 1:1 整頁互動式右滑返回**（看板／文章／信件皆直接揭露上一頁與視差）、Android 首頁雙返回防誤退、手機端**推文全寬滿版**排版與**同作者連續推文合併**（含換時微標頭與開關）、**底部單手常用功能列**（推文膠囊支援一鍵清除＋重整／智慧跳轉／更多，並支援左右手位置切換與長按快捷選單）；支援**自訂啟動首頁**（熱門文章／我的最愛／熱門看板／上次看板）、**看板文章反序排列**（最新在底＋底部上拉更新）、**熱門文章混搭／依看板分區自由切換**、**我的最愛目錄資料夾、分隔線與跨目錄拖曳排序**、**連續字體縮放（75%–150%，可獨立調整文章字級）**、**三段列表密度（舒適／精簡／極致緊湊）**、**已讀標題色差區分（明顯／柔和，含置底公告）**、**推文原色／現代雙配色**，以及深邃暗黑 / 純黑 OLED / WCAG 高對比淺色三主題 |
| **豐富閱讀預覽與社群實戰工具** | 內建**網址 Open Graph 預覽卡片**、**去 EXIF／GIF 中繼資料圖片上傳（支援取消與拍照）與一鍵縮網址**、**長按推文保留上下文高亮同 ID 並跳轉／一鍵複製／引用樓層**、**原 PO 推文區作者補充獨立區塊**、**站內信長按多選批次刪除**與 **`>>N` 樓層跳轉**；並已搶先完成 **PTT 新式多行留言（`X`）與獨立評分系統（`%`）**雙模相容（已於 PTT2 實測驗證） |

> **完整 PTT 日常功能一覽：** 多帳號加密儲存與一鍵切換 · 即時 Live 長輪詢追文與 BBS 尾端補抓 · 推／噓／→ 即時推文（原色／現代配色、長推文自動分段、手機滿版）· 長按推文高亮同 ID 跳轉、只看此人、複製推文與引用樓層 · 去 EXIF／GIF 中繼資料圖片上傳（fail-closed）與一鍵縮網址 · 分類發文／引文回文（草稿自動保存）、修改文章標題與內文及本人刪文 · PTT 站內信收發與管理 · 我的最愛目錄資料夾、分隔線、跨目錄拖曳排序與雙向同步 · 熱門文章混搭／依看板分區切換（6h / 24h / 3天）· 看板文章反序排列（最新在底）、三段列表密度與 75%–150% 連續字體縮放 · 原 PO 推文插行回覆與 `>>N` 樓層跳轉引用 · 全站 280+ 看板搜尋與 `#AID`／網址直達 · 圖片預覽、網址 OG 預覽卡片與集中相冊燈箱 · PTT 新式多行留言與獨立評分雙模預備 · 書籤、最近 100 篇紀錄、同標題串讀與黑名單過濾。

> 📖 **完整系統架構、PTT 協議與 `#AID` 演算法細節**：請見 **[MinPtt GitHub Wiki](https://github.com/chiehmin/minptt/wiki)**。

---

## 快速安裝

> **免登入即可純瀏覽：** 安裝後開啟即可直接透過無狀態 HTTPS 瀏覽看板、文章與即時推文，無需先註冊或登入 PTT 帳號；需要推文、發文或使用站內信時再登入即可。

### Android（`.apk` · 支援 Obtainium 自動更新）
- ✨ **[一鍵加入 Obtainium 正式版自動更新](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)** · 📋 Obtainium JSON：`https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[前往 GitHub Releases 下載最新正式簽章 Android APK](https://github.com/chiehmin/minptt/releases/latest)**
- 採用固定正式簽章金鑰，未來新版可直接覆蓋升級並保留最愛看板、書籤、瀏覽紀錄與黑名單。

### iOS / iPadOS（`.ipa` · 早期 Alpha 側載試用，推薦 Sideloadly，亦支援 AltStore / SideStore）

> **早期 Alpha 測試說明**：MinPtt 目前尚未上架 App Store / Google Play。老實說，使用免費 Apple ID 側載需要接電腦設定並受限於每 7 天重新續簽，門檻確實偏高；現階段先提供給願意嘗鮮測試與回報問題的朋友，如果大家反饋不錯、穩定度也更成熟，會考慮正式上架 **App Store** 與 **Google Play**。完整側載說明見 **[iOS 側載指南](docs/ios-sideload.md#繁體中文指南)**。

#### 方式一：Sideloadly（推薦，免架設 AltServer、支援 Windows / macOS）
近期若遇到 AltStore 安裝或續簽異常，建議優先使用 Sideloadly：
1. 下載並安裝 **[Sideloadly](https://sideloadly.io/)**（Windows / macOS；Windows 需安裝非 Microsoft Store 版 iTunes 與 iCloud）。
2. 從 **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)** 下載最新的 `minptt-*-ios-unsigned.ipa`。
3. 用 USB 連接 iPhone / iPad，開啟 Sideloadly 拖入 `.ipa`、登入 Apple ID，點擊 **Start** 安裝（支援同區網 Wi-Fi 自動續簽）。
4. 首次安裝請至 iPhone **設定 → 一般 → VPN 與裝置管理** 信任開發者憑證（iOS 16+ 需於 **隱私權與安全性 → 開發者模式** 開啟開發者模式）。

#### 方式二：AltStore / SideStore（訂閱官方軟體源）
- ✨ **[一鍵加入 AltStore 官方軟體源](https://cmwang.dev/minptt/#altstore-source)**（`https://cmwang.dev/minptt/altstore-source.json`）
- 亦支援 **SideStore** 與 **LiveContainer** 匯入 `.ipa` 安裝。

### 桌面端 / PC（選配自架 Web PWA）
目前尚未推出獨立打包的 Windows / macOS / Linux 桌面安裝檔；上方展示的桌面雙欄介面可透過專案內建的輕量 Hono + WebSocket 服務於本機或 NAS 自架 Web PWA 使用，完整步驟與架構說明請見 **[系統架構與自架部署指南 (Wiki)](https://github.com/chiehmin/minptt/wiki/Architecture-and-Self-Hosting)**。

<details>
<summary><b>🧪 Nightly 測試版（搶先體驗 main 最新建置）</b> — Obtainium 自動更新 APK &amp; iOS AltStore Nightly 軟體源</summary>

Nightly 預覽版在每次推送至 `main` 並通過自動化測試後發佈，與正式版共用相同 Bundle ID（`dev.cmwang.minptt`）與固定簽章金鑰：

- **網頁版 Nightly Demo** *（內建定期更新真實 PTT 靜態快照，免安裝搶先檢驗 `main` 最新介面）*：https://cmwang.dev/minptt/demo/nightly/
- **Nightly Pre-release 頁面：** https://github.com/chiehmin/minptt/releases/tag/nightly
- **Android Nightly（Obtainium 一鍵訂閱）：** [一鍵加入 Obtainium Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON：`https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly（AltStore）：** [官網 Nightly 通道一鍵加入](https://cmwang.dev/minptt/#nightly-channel)
- **iOS Nightly AltStore 軟體源網址：**
  ```text
  https://cmwang.dev/minptt/altstore-nightly-source.json
  ```

</details>

---

## 開發與測試

```bash
npm install
npm run dev           # 啟動本機開發環境
npm run test          # 執行完整離線單元與契約測試（全站看板搜尋、匿名統計、AID、熱門排行、BBS 協議與提示比對、信箱、原生橋接、AltStore/Obtainium 契約）
npm run test:live     # 選配：於 PTT Test 板執行真實發文／單行與多行推文／回文／編修／最愛／信箱端對端驗證（需本機 .env；單次登入＋5 分鐘冷卻保護，請勿頻繁執行以免觸發 PTT 防護系統暫停連線）
npm run typecheck     # 前後端嚴格 TypeScript 檢查
npm run version:check # 驗證全部 9 個版本同步檔案一致
```

開發規範、技術架構與發版前手動驗證清單請見 **[AGENTS.md](AGENTS.md)**、**[docs/manual-qa.md](docs/manual-qa.md)** 與 **[MinPtt GitHub Wiki](https://github.com/chiehmin/minptt/wiki)**。

## License

[MIT](LICENSE)
