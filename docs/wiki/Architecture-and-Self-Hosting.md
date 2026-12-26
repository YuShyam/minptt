# 系統架構與自架部署指南

MinPtt 採用 **「同源程式碼、雙傳輸層自動切換」** 設計：同一套 React + TypeScript 介面與 BBS 狀態機，在手機原生 App 環境下**完全零伺服器直連 PTT**；在桌面瀏覽器或 NAS 自架環境下則自動啟用極輕量中繼層解決瀏覽器 CORS 與 WebSocket `Origin` 限制。

---

## 1. 零伺服器原生直連架構（Android & iOS）

透過 Capacitor 8 封裝自研原生橋接外掛 `PttNativePlugin`：

```text
[MinPtt React UI + BBS 狀態機]
         │
         ▼  Capacitor.isNativePlatform() === true
[PttNativePlugin]
  ├─ Android: OkHttp 4.12 (PttNativePlugin.java)
  └─ iOS:     URLSession + URLSessionWebSocketTask (PttNativePlugin.swift)
         │
         ├─ Direct HTTPS GET ──▶ https://www.ptt.cc/bbs/* (端內 DOMParser 解析)
         └─ Direct WSS TLS   ──▶ wss://ws.ptt.cc/bbs (原生注入 Origin: https://term.ptt.cc)
```

### 安全邊界
- **網域白名單鎖死**：原生外掛僅允許存取 `https://www.ptt.cc` 與 `wss://ws.ptt.cc`，拒絕任何其他網域或內網位址。
- **不存憑證於伺服器**：根本沒有伺服器；登入帳號密碼僅直接透過 TLS 傳送給 PTT 官方主機。
- **結構化安全渲染**：網頁版 HTML 經 `DOMParser` 解析為純資料節點（`text`、`link`、`image`、`youtube`），絕不使用 `dangerouslySetInnerHTML`，杜絕 XSS 風險。

---

## 2. 本機資料儲存

所有個人化資料皆儲存於裝置本機（`localStorage`），包含：
- 自訂「我的最愛看板」與排序（登入後可一鍵由 PTT 帳號同步）
- 收藏文章（書籤）與已讀文章紀錄
- 黑名單（封鎖指定作者 ID 與標題關鍵字）
- 外觀主題（深邃暗黑 / 純黑 OLED / 清爽淺色）、4 段字體、精簡列表、省流量開圖與 18 禁分級確認狀態

---

## 3. 選配：自架 Web PWA（Docker / Node.js）

手機與平板使用者建議直接安裝上方獨立 APK / IPA。若你想在電腦瀏覽器使用，或在自家 NAS（如 Synology / TrueNAS / 樹莓派）自架成不受 iOS 7 天續簽限制的 Web PWA，可用單一容器部署：

### Docker Compose

```yaml
services:
  minptt:
    build: .
    container_name: minptt
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
```

### Node.js 直接啟動

```bash
git clone https://github.com/chiehmin/minptt.git
cd minptt
npm ci
npm run build
npm start
# 預設監聽 http://0.0.0.0:3000（同時提供 PWA 靜態檔、/api/* 與 /api/ws/bbs）
```

### 啟用 HTTPS 以解鎖 iOS / Android PWA「加入主畫面」
瀏覽器規定 Service Worker 與獨立全螢幕 PWA 必須運行於 `localhost` 或 **HTTPS** 網域下。若要將自架版本加入手機主畫面，建議在前方搭配任一反向代理加上 TLS 憑證：
- **Tailscale Serve / Funnel**：一條指令即可取得私人 HTTPS 網址（`tailscale serve --bg 3000`）
- **Cloudflare Tunnel**：免開防火牆埠口即可綁定個人網域與自動 HTTPS
- **Caddy / Nginx Proxy Manager**：注意為 `/api/ws/bbs` 開啟 WebSocket Upgrade 標頭（`Upgrade` 與 `Connection`）
