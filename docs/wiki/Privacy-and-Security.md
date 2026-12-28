# 隱私與安全性

MinPtt 以 **開源透明、憑證本機硬體加密、最小權限邊界** 為核心原則設計，所有程式碼皆可於 [GitHub Repository](https://github.com/chiehmin/minptt) 公開檢視。

---

## 1. v2 多帳號硬體加密儲存庫（Apple Keychain / AndroidKeyStore）

當你登入並儲存 PTT 帳號以便互動操作時**隨需連線（On-Demand）**（搭配防風暴冷卻保護）與多帳號一鍵切換時，所有帳號密碼**絕不會**寫入瀏覽器 `localStorage`，也不會上傳至任何第三方伺服器或雲端資料庫：

- **v2 多帳號加密架構（`version: 2`）**：
  - 支援在同一裝置上安全儲存多組 PTT 帳號並記錄目前啟用帳號（`activeUsername`），可隨時於登入面板或設定頁一鍵切換登入。
  - **登出預設安全保留清單**：執行登出時預設僅停用目前工作階段（`deactivateOnly`），保留系統金鑰庫中的已存帳號清單以利快速切回；使用者亦可隨時個別刪除任一已存帳號，或一次清除全部本機憑證。
- **iOS / iPadOS（`PttNativePlugin.swift`）**：
  - 使用系統原生 **Apple Keychain**（`kSecClassGenericPassword`，service：`dev.cmwang.minptt.ptt`）加密儲存。
- **Android（`PttNativePlugin.java`）**：
  - 使用硬體支援的 **AndroidKeyStore** 產生對稱金鑰（`AES-256-GCM`），加密後僅存於 App 專屬私密空間，並於 `AndroidManifest.xml` 強制設定 `android:allowBackup="false"` 防止系統雲端備份帶出憑證。
- **連線傳輸**：
  - 登入帳號與密碼直接透過 TLS 加密連線送往批踢踢官方站台（`wss://ws.ptt.cc/bbs`）。

---

## 2. 網路白名單與重導向安全邊界

原生橋接外掛 `PttNative` 對所有網路請求強制套用最小權限白名單：

- **網域白名單鎖死**：原生 HTTP 僅允許連線 `https://www.ptt.cc`，原生 WebSocket 僅允許連線 `wss://ws.ptt.cc`，拒絕任何其他網域、明文 HTTP 或內網位址。
- **重導向防護**：HTTP 請求停用自動跟隨重導向並逐跳驗證每一次 3xx 目標（最多 5 次），若跳轉離開 `https://www.ptt.cc` 會立即阻斷。
- **回應大小上限**：單次 HTTP 回應硬性限制最大 8 MB；熱門文章縮圖預載額外限制 `maxBytes` 為 48 KB，兼顧省流量與安全性。
- **外部連結隔離**：點擊文章內外部網址時，透過系統原生 **SFSafariViewController**（iOS）或 **Chrome Custom Tabs**（Android）開啟，與 App 主程序隔離。
- **選配自架中繼保護（`server/`）**：Node.js 中繼伺服端強制檢查 WebSocket Origin 白名單、設定 256 KB 單筆訊息上限與最多 20 個並發連線，且禁止萬用字元 `*` CORS 設定。

---

## 3. 零 XSS 結構化渲染與媒體隱私

- **絕不使用 `dangerouslySetInnerHTML`**：所有自 `www.ptt.cc` 取得的 HTML 皆經由 `DOMParser` 解析為純資料結構節點（文字、ANSI 色彩 token、`2ch` SVG 框線格、連結、圖片、YouTube 卡片），從結構上杜絕跨站腳本（XSS）注入風險。
- **外連圖片隱私保護**：文章與推文圖片一律加上 `referrerPolicy="no-referrer"`，不向外部圖床洩漏來源頁面，同時避免防盜連破圖。
- **上傳圖片中繼資料清除（Fail-Closed）**：透過發文框或推文列上傳圖片時，優先以本機 Canvas 重編碼清除 EXIF／GPS 等中繼資料；若 Canvas 不可用或解碼失敗，自動改以零依賴二進位清除器（`src/lib/imageMetadataStrip.ts`）移除 JPEG／PNG／WebP 敏感區段與尾端資料。GIF 圖片則驗證 `GIF87a`/`GIF89a` 魔術位元組並移除 Comment、Plain Text、XMP 等非動畫擴充與尾端資料（保留 `NETSCAPE2.0`／`ANIMEXTS1.0` 動圖資訊）。若解析失敗或格式不符即**直接拒絕上傳**，不會略過清除；並支援於上傳途中取消原生／網頁請求。
- **最小化裝置權限（相機與剪貼簿）**：僅在使用者主動點選上傳圖片並選擇「拍照」時請求相機權限（iOS `NSCameraUsageDescription`）；複製推文或 `#AID` 僅透過原生 API 執行**單向寫入**剪貼簿，絕不讀取使用者既有的剪貼簿內容。

---

## 4. 透明、無 Cookie 的匿名使用統計與可插拔更新

MinPtt **沒有任何廣告，也不包含商業廣告追蹤 SDK**。

- **無 Cookie 匿名彙總統計（Umami）**：僅用於掌握版本分佈與及早發現 PTT 站台改版造成的協議異常。
  - **僅收集**：App 版本號、作業系統平台（`ios` / `android` / `web`）與粗粒度操作成功／錯誤類型代碼。
  - **絕不收集**：你的 PTT 帳號、密碼、瀏覽看板、文章編號、推文文字、站內信內容或任何可識別個人身分的資料（零 PII）。
  - **隨時退出**：可隨時在 App 內 **設定 → 匿名使用統計** 一鍵關閉；自行從原始碼建置時可設定 `VITE_DISABLE_ANALYTICS=true` 於編譯期完全停用。
- **商店合規的自我更新隔離**：於 App Store / Google Play 建置（`VITE_DISTRIBUTION_CHANNEL=appstore|playstore`）或設定 `VITE_ENABLE_SELF_UPDATE=false` 時，更新模組切換為零網路請求的 `noopUpdateProvider`，不向任何外部端點發送版本查詢。
