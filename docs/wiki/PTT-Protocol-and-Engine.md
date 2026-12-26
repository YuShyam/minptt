# PTT 協議與核心引擎技術參考

本頁記錄 MinPtt 在解析 `www.ptt.cc` 與操作原生 `wss://ws.ptt.cc/bbs` 時的完整技術實作細節，所有核心模組皆具備 Vitest 單元測試保護。

---

## 1. 網頁閱讀引擎與 18 禁分級偵測

- 實作檔案：`src/lib/pttHtmlParser.ts`（原生 App 使用瀏覽器內建 `DOMParser`，0 KB 額外套件負擔）與 `server/pttParser.ts`（Node.js 中繼使用 `cheerio`）。
- **PTT 新版 18 禁機制**：近年 `www.ptt.cc` 針對 `Gossiping`、`C_Chat`、`Sex` 等看板已改由 `<head>` 注入前端 `<script>` 檢查 `document.cookie.indexOf('over18=1')` 並跳轉 `/ask/over18`，而非舊版 HTTP 302 轉址。MinPtt 會同時檢查傳統 `over18-notice` 與 `/ask/over18` 腳本，僅在使用者尚未確認 18+ 時顯示友善確認卡，確認後即帶入 `Cookie: over18=1`。
- **置底公告分離**：依序走訪 `.r-list-container` 子節點，以 `.r-list-sep` 為界線將一般文章與置底公告分開，一般文章倒序排列讓最新文置頂，置底公告則預設折疊。
- **媒體安全萃取**：先掃描正文再掃描推文，確保相冊順序為「正文圖片 → 推文圖片」；單圖 Imgur 連結（`imgur.com/<id>`）自動轉換為 `https://i.imgur.com/<id>.jpg`，渲染時一律加上 `referrerPolicy="no-referrer"` 避免破圖，載入失敗自動降級為可點擊連結卡片。

---

## 2. BBS WebSocket 協議與 Big5 → UTF-8 自動切換

實作檔案：`src/bbs/protocol.ts`（`PttStreamDecoder`）

1. **必要握手標頭**：連線 `wss://ws.ptt.cc/bbs` 必須夾帶 `Origin: https://term.ptt.cc`，否則伺服器將直接拒絕（`1002` / `403`）。
2. **HTTP 前導碼剝離**：連線建立後的第一個 WebSocket binary frame 前緣會帶有一段 `HTTP/1.1 200 OK\r\n\r\n` 文字前導，解碼器以逐位元組前綴比對安全濾除。
3. **Telnet IAC 與 NAWS 協商**：濾除所有 `0xFF` 開頭的 Telnet 控制序列與 `SB...SE` 子協商；收到 `IAC DO NAWS (0xFF 0xFD 0x1F)` 時自動回覆 `WILL NAWS` 並宣告 `80×24` 視窗尺寸，確保畫面排版不跑位。
4. **無縫 Big5 → UTF-8 切換**：
   - 進站歡迎畫面與帳號提示一律為 **Big5** 編碼。
   - 登入時於帳號尾端自動附加逗號（`<username>,\r`）要求 PTT 切換為 **UTF-8** 輸出。
   - 由於 PTT 新舊路徑切換時機略有差異（可能在密碼提示或進主選單後），解碼器在送出帳號後會啟動 **自動偵測模式**：只要收到包含高位元組（`>= 0x80`）的區塊且能通過嚴格 `TextDecoder('utf-8', { fatal: true })` 驗證，即自動鎖定為 UTF-8 串流解碼。

---

## 3. 無頭 24×80 雙寬字元 ANSI 畫面引擎

實作檔案：`src/bbs/screen.ts`（`AnsiScreen`）與 `src/bbs/prompts.ts`

- 在背景維護 24 行 × 80 欄字元格陣列（含前景色 `0..7`、背景色 `0..7`、亮色 `bold`、反白 `reverse`、以及寬度標記 `width: 0 | 1 | 2`）。
- 針對傳統 Big5 BBS 慣例，將 CJK 漢字、全形符號以及框線／方塊繪圖字元精準映射為 **2 欄寬**，供狀態機精確解析我的最愛、站內信列表、信件內文與發文／推文底部提示列。
- 底部提示列隔離（`src/bbs/prompts.ts`）：所有權限錯誤與 `確定[y/N]` 確認皆嚴格比對第 23–24 列提示行（或官方非看板全畫面標記），徹底避免板內文章標題（如「水桶」「確定」）造成誤判。
- 所有 BBS 操作透過 FIFO 排程佇列（`runQueuedOp`）依序執行，並對並發信箱同步自動去重。

---

## 4. 48-bit `#AID` 雙向換算與推文狀態機

實作檔案：`shared/aid.ts` 與 `src/bbs/session.ts`

PTT 文章檔名（如 `M.1419434423.A.DF0`）與站內文章代碼 `#AID`（`#1Kcjcttm`）遵循 `pttbbs/mbbsd/aids.c` 的 48-bit 位元封裝規則：

```text
bits 47..44 (4 bits)  : 類型前綴（M. = 0, G. = 1）
bits 43..12 (32 bits) : Unix Timestamp
bits 11..0  (12 bits) : 16 進位亂數後綴 (0x000..0xFFF)
```

以自訂 64 進位碼表 `0-9A-Za-z-_` 每 6 bits 取一字元，即可確定性地在文章檔名與 `#AID` 間雙向換算。

### 快速推文狀態機流程
1. 確保無頭 BBS 引擎位於 `【主功能表】`
2. 送出 `s` → `<board>\r`，自動通過 18+ 提示與進板畫面，並確認已進入看板列表
3. 送出 `#<AID>\r` 精準跳轉至該篇文章（不受新文章推擠位移影響）
4. 送出 `X`，嚴格依底部第 24 列提示相容傳統推文（安全分段 34 Big5 bytes，待出現 `推/噓/→ ID:` 再輸入並驗證 `確定[y/N]`）與 PTT 新版多行留言系統（`請輸入留言 (可多行`）
5. 確認返回看板列表後退回主功能表，通知閱讀器重整最新推文並自動捲動至底部
