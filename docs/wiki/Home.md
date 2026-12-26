# MinPtt Wiki

歡迎來到 **MinPtt** 官方文件庫——這是一款零廣告、開源、單一獨立零伺服器直連 PTT 的跨平台客戶端（Android APK / iOS IPA / Web PWA）。

## 文件導覽

| 主題 | 說明 | 連結 |
| --- | --- | --- |
| **系統架構與自架部署** | 零伺服器原生直連架構、雙模切換設計、Docker / Node.js 選配自架與 HTTPS PWA 設定 | **[Architecture & Self-Hosting](Architecture-and-Self-Hosting)** |
| **PTT 協議與引擎技術參考** | `wss://ws.ptt.cc/bbs` 連線規格、Telnet IAC、Big5 → UTF-8 自動切換、24×80 ANSI 終端模擬與 48-bit `#AID` 演算法 | **[PTT Protocol & Engine](PTT-Protocol-and-Engine)** |
| **Android & iOS 安裝與自動更新指南** | Obtainium（穩定版／Nightly）、AltStore 軟體源、Sideloadly / LiveContainer 側載教學與疑難排解 | **[Android & iOS Install Guide](Android-and-iOS-Install)** |
| **iOS 側載快速說明** | Repo 內附繁中／英文側載指南 | [docs/ios-sideload.md](https://github.com/chiehmin/minptt/blob/main/docs/ios-sideload.md) |

## 核心設計原則

- **零伺服器直連（Zero-Server First）：** Android（OkHttp）與 iOS（URLSession / URLSessionWebSocketTask）直接由手機透過 TLS 連線 PTT 官方伺服器，不需要任何開發者維運的中繼主機，因此能永久維持零廣告與低維護成本。
- **隱私透明：** 帳號密碼僅於使用者連線 PTT 當下直接送往官方 `wss://ws.ptt.cc/bbs`，絕不經過第三方中繼伺服器，也不上傳雲端。
- **現代體驗 × 原生退路：** 95% 日常操作透過現代化卡片、自動分類膠囊、集中相冊與 `#AID` 快速推文完成；遇到 2FA、水球、站內信或特殊系統提示時，隨時可一鍵切入 80×24 觸控原生終端機接管。

---

- 🌐 **專案官網**：https://cmwang.dev/minptt/
- 📦 **GitHub Releases（APK / IPA）**：https://github.com/chiehmin/minptt/releases
- 🍎 **AltStore 正式版軟體源**：`https://cmwang.dev/minptt/altstore-source.json`
- 🤖 **Obtainium 正式版 JSON**：`https://cmwang.dev/minptt/obtainium-stable.json`
