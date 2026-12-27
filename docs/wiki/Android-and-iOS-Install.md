# Android & iOS 安裝與自動更新指南

MinPtt 的 Android `.apk` 與 iOS / iPadOS `.ipa` 皆由 GitHub Actions 公開自動編譯並發佈於 **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)**。

> **想先免安裝體驗介面？** 可直接開啟每日定期更新真實 PTT 快照的 **[線上試用 Web Demo](https://cmwang.dev/minptt/demo/)**（純瀏覽模式；登入、推文、發文、修文與站內信請安裝 Android / iOS App）。

---

## iOS / iPadOS（`.ipa` · 推薦 Sideloadly，亦支援 AltStore / SideStore）

每一版 MinPtt 都會自動建置 **未簽章真機版 ARM64 `.ipa`**（支援 iOS / iPadOS 15.0+），不使用任何需付費 Apple Developer 帳號的特殊權限，使用**免費 Apple ID** 即可側載安裝。

### 方法一（推薦）：使用 Sideloadly 安裝（支援 Windows / macOS、免架設 AltServer）

近期若遇到 AltStore 安裝或續簽異常，建議優先使用 **[Sideloadly](https://sideloadly.io/)**：

1. 在電腦下載並安裝 **[Sideloadly](https://sideloadly.io/)**（支援 Windows / macOS；**Windows 使用者請安裝蘋果官網非 Microsoft Store 版本的 iTunes 與 iCloud**）。
2. 從 **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)**（或 [Nightly Pre-release](https://github.com/chiehmin/minptt/releases/tag/nightly)）下載最新的 `minptt-*-ios-unsigned.ipa`。
3. 使用 USB 傳輸線連接 iPhone / iPad，開啟 Sideloadly 拖入 `.ipa` 檔案、登入 Apple ID，點擊 **Start** 完成安裝（可開啟同區網 Wi-Fi 自動續簽，減少 7 天手動重簽麻煩）。
4. 首次安裝完成後，請至 iPhone / iPad：
   - **設定 → 一般 → VPN 與裝置管理** → 信任你的開發者憑證
   - **iOS 16 以上**：**設定 → 隱私權與安全性 → 開發者模式** → 開啟開發者模式並依指示重新啟動

### 方法二：AltStore / SideStore（訂閱官方軟體源）

若已在使用 **[AltStore](https://altstore.io/)** 或 **SideStore**，訂閱官方軟體源後可在釋出新版時直接覆蓋升級並保留最愛看板、書籤、已存帳號與設定：

1. 在 iPhone / iPad Safari 開啟 [https://cmwang.dev/minptt/#altstore-source](https://cmwang.dev/minptt/#altstore-source)，點選 **「一鍵加入 AltStore」**。
2. 或開啟 AltStore / SideStore → **Sources** → 右上角 **`+`**，手動貼上軟體源網址：
   - **正式版軟體源**：`https://cmwang.dev/minptt/altstore-source.json`
   - **Nightly 預覽版軟體源**：`https://cmwang.dev/minptt/altstore-nightly-source.json`
3. 亦支援透過 **LiveContainer** 匯入 `.ipa` 執行（適合已達免費 Apple ID 3 個側載 App 上限的使用者）。

---

## Android（`.apk` · 支援 Obtainium 自動更新）

### 方法一（推薦）：透過 Obtainium 自動追蹤與一鍵更新

1. 在 Android 裝置安裝開源更新管理工具 **[Obtainium](https://github.com/ImranR98/Obtainium/releases/latest)**。
2. 開啟 [MinPtt 官網 Android 下載區](https://cmwang.dev/minptt/#android-download)，點選 **「一鍵加入 Obtainium」**。
3. 或於 Obtainium 匯入設定 JSON：
   - **正式版**：`https://cmwang.dev/minptt/obtainium-stable.json`
   - **Nightly 預覽版**：`https://cmwang.dev/minptt/obtainium-nightly.json`

### 方法二：手動下載 APK

前往 **[GitHub Releases](https://github.com/chiehmin/minptt/releases/latest)** 下載最新的 `minptt-*-android.apk`，開啟檔案並允許安裝未知來源應用程式即可完成。

> **覆蓋升級不掉資料**：MinPtt 正式版與 Nightly APK 皆使用相同的固定正式簽章金鑰建置，未來升級可直接覆蓋安裝，最愛看板、書籤、瀏覽紀錄、已存帳號與黑名單都會完整保留。

---

## App 內更新提示與商店合規設計

- **側載版本（`sideload` 通道）**：App 內提供「檢查更新」與新版橫幅提醒，偵測到新版時引導透過 Obtainium、AltStore 或 GitHub Releases 更新。
- **商店／網頁合規模式**：自我更新模組採編譯期可插拔設計（`VITE_DISTRIBUTION_CHANNEL=sideload|playstore|appstore|web` 或 `VITE_ENABLE_SELF_UPDATE=false`）；於 App Store / Google Play 建置與 Web Demo 中會自動切換為零網路請求的空實作並隱藏更新介面，完全符合各平台商店規範。

---

## Nightly 預覽通道

Nightly 預覽版在每次推送至 `main` 並通過自動化測試後發佈：

- 與正式版共用相同的 Bundle ID（`dev.cmwang.minptt`）與 Android 簽章金鑰。
- iOS Nightly 軟體源指向 build-pinned IPA，避免 AltStore 快取造成的版號衝突。
- 發佈頁面：[GitHub Nightly Pre-release](https://github.com/chiehmin/minptt/releases/tag/nightly)

遇到側載憑證、開發者模式、PTT 註冊或連線冷卻問題？請參閱 **[常見問題與疑難排解](Troubleshooting)**。
