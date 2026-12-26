# MinPtt

> 零廣告、開源、現代化跨平台 PTT PWA（Web / Android / iOS / 平板）

**MinPtt** 是一款結合 **JPTT 高效閱讀節奏** 與 **BePTT 極簡純淨美學** 的開源 PTT 客戶端，採用 **雙引擎混合架構**，打開網頁即免登入高速瀏覽，登入後更支援真實 PTT WebSocket 推文、同步「我的最愛」與完整 80×24 觸控終端機。

---

## 核心特色

- **完全無廣告、無追蹤、零商業干擾**：純粹內容優先，開箱即用。
- **全裝置響應式 PWA**：
  - **手機（iOS / Android）**：單欄流暢切換＋安全區底部導覽列＋文章底部快捷推文欄，支援「加入主畫面」獨立全螢幕執行。
  - **平板（iPad / Android Tablet）**：左右雙欄 Master-Detail＋側滑看板抽屜。
  - **桌面 Web**：三欄全視野＋完整鍵盤快捷鍵（`j`/`k` 換篇、`r` 刷新、`g` 跳至推文區、`t` 開啟 BBS 終端機）。
- **比傳統 App 更順手的閱讀強化**：
  - **自動分類膠囊快篩**：進板自動萃取熱門分類（如 `[問卦]`、`[新聞]`、`[情報]`），一鍵過濾。
  - **同標題討論串**：文章頁一鍵搜尋同標題系列文（`thread:`）。
  - **整篇集中相冊**：自動彙整本文與全部推文內圖片，內建燈箱支援縮放與鍵盤／手勢切換（自動 `no-referrer` 解決常見圖床破圖）。
  - **推文增強系統**：樓層編號、原 PO 標記、點擊任一 ID 只看該 ID 推文、同 ID 連續推文視覺分組、跳樓層、推文有圖篩選。
  - **三種主題與黑名單**：深邃暗黑 / 純黑 OLED / 清爽淺色、4 段字體縮放、封鎖作者 ID 與標題關鍵字。
- **真實 PTT WebSocket 互動引擎 (`wss://ws.ptt.cc/bbs`)**：
  - 內建 Big5 → UTF-8 自動切換與 24×80 ANSI 虛擬終端機。
  - 登入支援重複登入處理與 2FA 兩步驟驗證。
  - 文章頁直接 **推 / 噓 / →**（透過 `#AID` 精準跳轉，附即時 Big5 位元組計數）。
  - 一鍵同步 PTT 帳號「我的最愛」。
  - 隨時開啟 **觸控友善 BBS 終端機**（附方向鍵、推文、發文、中文輸入列），絕不因冷門提示畫面卡死。

---

## 快速啟動

需求：Node.js 20+

```bash
npm install
npm run dev
```

啟動後：
- 電腦瀏覽器開啟：`http://localhost:5173`
- 同 Wi-Fi 手機／平板測試：開啟終端機顯示的區網 IP（例如 `http://192.168.x.x:5173`）

### 正式版單一 Port 啟動（含 PWA Service Worker）

```bash
npm run build
npm start
# 預設於 http://localhost:3000 同時提供 PWA 與 API/WS 中繼
```

### Docker 自架

```bash
docker build -t minptt .
docker run -p 3000:3000 minptt
```

---

## 架構說明

```text
minptt/
├── shared/       # 前後端共用型別、48-bit #AID 雙向換算、Big5 字節計算
├── server/       # 輕量 Hono + Cheerio 結構化解析 API + wss://ws.ptt.cc/bbs Relay
└── src/
    ├── bbs/      # Telnet IAC 過濾、Big5/UTF-8 串流解碼、24x80 ANSI 終端與狀態機
    ├── api/      # 前端 API 封裝
    ├── store/    # 本機持久化設定（最愛、書籤、已讀、黑名單、主題）
    └── components/
        ├── Boards/    # 熱門／最愛／收藏面板
        ├── Articles/  # 高密度文章列表、搜尋與自動分類快篩
        ├── Reader/    # 現代閱讀器、推文強化、圖片相冊燈箱、快速推文列
        ├── Terminal/  # PTT 登入彈窗與 80x24 觸控終端機
        └── Settings/  # 主題、字級、黑名單與自訂 Relay 設定
```

## 隱私與安全設計

- 後端中繼服務**不儲存、不記錄**任何使用者帳號密碼與操作內容。
- HTTP 代理僅鎖定白名單 `https://www.ptt.cc/bbs/*`，WebSocket 僅鎖定 `wss://ws.ptt.cc/bbs`，避免 SSRF 與開放代理風險。
- 文章內容採結構化安全節點渲染，不使用 `dangerouslySetInnerHTML`，避免 XSS 注入。

## 測試

```bash
npm run test
npm run typecheck
npm run build
```

## License

MIT
