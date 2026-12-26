# MinPtt

> 零廣告、開源、單一獨立零伺服器直連 PTT App（Android APK / iOS IPA / Web PWA）

**MinPtt** 是一款結合 **JPTT 高效閱讀節奏** 與 **BePTT 極簡純淨美學** 的開源 PTT 客戶端。
**Android APK 與 iOS IPA 皆為單一獨立 App**——內建原生網路插件（Android OkHttp / iOS `URLSession` + `URLSessionWebSocketTask`），手機直接連線 `https://www.ptt.cc` 與 `wss://ws.ptt.cc/bbs`，**完全不需要架設任何伺服器或中繼主機**，帳號密碼絕不經過第三方！

🌐 **下載頁與軟體源總覽**：https://cmwang.dev/minptt/

---

## 安裝方式（免自架伺服器，單一 App 直接使用）

### Android（`.apk` · 支援 Obtainium 自動更新）
- ✨ **[一鍵加入 Obtainium（穩定版）](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)**
- 📋 **Obtainium JSON 匯入設定**：`https://cmwang.dev/minptt/obtainium-stable.json`
- 👉 **[前往 GitHub Releases 直接下載最新 Android APK](https://github.com/chiehmin/minptt/releases/latest)**

### iOS / iPadOS（`.ipa` · 支援 AltStore 軟體源自動更新）
- ✨ **[一鍵加入 AltStore 官方軟體源](https://cmwang.dev/minptt/#altstore-source)**（於 AltStore → Sources → `+` 貼上即可）：
  ```text
  https://cmwang.dev/minptt/altstore-source.json
  ```
- 👉 **[前往 GitHub Releases 下載未簽章 iOS IPA](https://github.com/chiehmin/minptt/releases/latest)** · 📖 **[完整 iOS 側載教學](docs/ios-sideload.md#繁體中文指南)**
- 不需付費 Apple Developer 帳號，使用免費 Apple ID 搭配 **AltStore / Sideloadly / LiveContainer** 即可安裝。

<details>
<summary><b>🧪 Nightly 預覽測試版（搶先體驗 main 最新建置）</b> — Obtainium / AltStore 自動更新通道</summary>

每次推送到 `main` 分支通過單元測試與編譯後，會自動產出最新 Android APK 與未簽章 iOS IPA 並更新至 `nightly` Pre-release：

- **Nightly Release 頁面**：https://github.com/chiehmin/minptt/releases/tag/nightly
- **Android Nightly（Obtainium 一鍵訂閱）**：[一鍵加入 Obtainium Nightly](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.minptt%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fminptt%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MinPtt%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522minptt-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · JSON：`https://cmwang.dev/minptt/obtainium-nightly.json`
- **iOS Nightly（AltStore 一鍵加入）**：[官網 Nightly 通道](https://cmwang.dev/minptt/#nightly-channel)
- **iOS Nightly AltStore 軟體源網址**：
  ```text
  https://cmwang.dev/minptt/altstore-nightly-source.json
  ```

</details>

---

## 核心特色

- **完全無廣告、零伺服器直連**：Android 與 iOS 原生 App 直接與 PTT 官方通訊，不需自架後端。
- **全裝置自適應排版**：
  - **手機**：單欄流暢切換＋安全區底部導覽列＋文章底部快捷推文欄＋Android 硬體返回鍵支援。
  - **平板（iPad / Android 平板）**：BePTT 風格左右雙欄 Master-Detail＋側滑看板抽屜。
  - **桌面 Web**：三欄全視野＋完整鍵盤快捷鍵（`j`/`k`、`r`、`g`、`t`）。
- **比傳統 App 更順手的閱讀強化**：
  - **自動分類膠囊快篩**：進板自動抽出常見分類（如 `[問卦]`、`[新聞]`、`[情報]`），一鍵過濾。
  - **置底公告收合**、**同標題討論串一鍵追劇**（`thread:`）、**本文＋推文集中相冊燈箱**（自動 `no-referrer` 開圖）。
  - **推文增強系統**：樓層編號、原 PO 徽章、點 ID 只看該 ID 推文、同 ID 連續推文視覺分組、跳樓層、只看有圖。
  - **三種主題與黑名單**：深邃暗黑 / 純黑 OLED / 清爽淺色、4 段字級、封鎖作者 ID 與標題關鍵字。
- **真實 PTT WebSocket 互動 (`wss://ws.ptt.cc/bbs`)**：
  - Big5 → UTF-8 自動切換、24×80 ANSI 虛擬終端機、支援重複登入處理與 2FA。
  - 文章頁直接 **推 / 噓 / →**（透過 48-bit `#AID` 精準跳轉，附即時 Big5 位元組計數）。
  - 一鍵同步 PTT 帳號「我的最愛」，並可隨時開啟 **觸控友善原生 BBS 終端機** 接管站內信、發文與任意畫面。

---

## 開發與選配 Web PWA 模式

若要在電腦瀏覽器開發、Demo 或透過 Docker 跑 Web PWA（瀏覽器端受 CORS / WebSocket Origin 限制，會自動啟用內建極輕量中繼）：

```bash
npm install
npm run dev       # 本機啟動 Web PWA (http://localhost:5173) + 本機中繼
npm run build && npm start  # 單一 port 正式版 (http://localhost:3000)
```

### Android 固定簽章金鑰設定（選配，強烈建議用於正式版無痛覆蓋升級）
若希望日後每次發佈新版 APK 都能直接覆蓋安裝而不必先移除舊版，請在 GitHub Repo 的 **Settings → Secrets and variables → Actions** 設定四個 Secrets（與 `miband-pulse` 相同命名）：
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

未設定時 CI 仍會以臨時金鑰自動簽章，方便即時測試建置與安裝。

## 測試

```bash
npm run test
npm run typecheck
npm run version:check
```

## License

MIT
