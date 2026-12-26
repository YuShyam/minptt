# Android & iOS 安裝與自動更新指南

MinPtt 的 Android APK 與 iOS IPA 皆為**零伺服器單一獨立 App**，並由 GitHub Actions 公開自動編譯發佈。

---

## Android（APK / Obtainium）

### 方法 A：透過 Obtainium 自動追蹤與一鍵更新（推薦）

1. 在 Android 手機安裝開源更新工具 **[Obtainium](https://github.com/ImranR98/Obtainium/releases/latest)**。
2. 開啟 [MinPtt 官網下載區](https://cmwang.dev/minptt/#android-download)，點選 **「一鍵加入 Obtainium」**（或於 Obtainium 匯入設定 JSON：`https://cmwang.dev/minptt/obtainium-stable.json`）。
3. 想要搶先測試 `main` 最新功能，也可改訂閱 Nightly 通道：`https://cmwang.dev/minptt/obtainium-nightly.json`。

### 方法 B：手動下載 APK

前往 [GitHub Releases](https://github.com/chiehmin/minptt/releases/latest) 下載 `minptt-X.Y.Z-android.apk`，開啟後允許安裝未知來源應用程式即可完成。

> **升級提醒**：MinPtt 正式版與 Nightly 皆採用固定簽章金鑰打包，日後升級可直接覆蓋安裝，最愛看板、書籤、已讀紀錄與黑名單都會完整保留。

---

## iOS / iPadOS（IPA / AltStore）

每一版 MinPtt 都會產出 **未簽章真機版 ARM64 `.ipa`**（支援 iOS / iPadOS 15.0+），不使用任何需付費 Apple Developer 帳號的特殊權限。

### 方法 A：加入 AltStore 官方軟體源（最推薦）

1. 在電腦與 iPhone/iPad 安裝 **[AltStore](https://altstore.io/)**。
2. 在 iPhone / iPad Safari 開啟 [https://cmwang.dev/minptt/#altstore-source](https://cmwang.dev/minptt/#altstore-source)，點選 **「一鍵加入 AltStore」**。
3. 或開啟 AltStore → **Sources** → 右上角 **`+`**，貼上軟體源網址：
   - **正式版**：`https://cmwang.dev/minptt/altstore-source.json`
   - **Nightly 預覽版**：`https://cmwang.dev/minptt/altstore-nightly-source.json`
4. 之後只要 iPhone 與電腦（執行 AltServer）處於同一個 Wi-Fi，AltStore 便會自動在背景續簽（解決免費 Apple ID 7 天效期限制）並推送新版更新通知。

### 方法 B：手動下載 `.ipa` 搭配 Sideloadly / LiveContainer

1. 前往 [GitHub Releases](https://github.com/chiehmin/minptt/releases/latest) 下載 `minptt-X.Y.Z-ios-unsigned.ipa`。
2. 透過 **Sideloadly**（拖曳 `.ipa` → 輸入 Apple ID → Start）或 **LiveContainer**（突破免費帳號 3 個側載 App 上限）安裝。
3. 首次安裝後前往 iOS **設定 → 一般 → VPN 與裝置管理** 信任憑證，並於 **設定 → 隱私權與安全性 → 開發者模式** 開啟開發者模式（iOS 16+）。
