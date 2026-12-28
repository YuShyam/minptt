# 本機運算熱門文章排行（非雲端演算法）

MinPtt 的**「全站熱門」**與**「我的最愛熱門」**排行榜在 **iOS / Android 原生 App 中 100% 於你的裝置本機即時計算**，完全沒有開發者後端爬蟲、沒有雲端推薦伺服器，也不會上傳你的最愛看板清單、瀏覽偏好或帳號資訊。

所有候選文章皆由裝置透過無狀態 HTTPS 直接向 `https://www.ptt.cc` 抓取公開看板搜尋頁，再以完全公開透明的純函式 [`shared/hotRank.ts`](https://github.com/chiehmin/minptt/blob/main/shared/hotRank.ts) 在本機完成去重、時間衰減評分、看板多樣性降權與配額保留。

> **選配自架 Web PWA 說明：** 瀏覽器因 CORS 限制無法直連 `www.ptt.cc`，因此在自行架設的 Web PWA 模式下，會由**你自己的 Hono 伺服器**（[`server/pttClient.ts`](https://github.com/chiehmin/minptt/blob/main/server/pttClient.ts)）執行完全相同的 `shared/hotRank.ts` 演算法（仍無任何 MinPtt 官方雲端服務介入）。

---

## 為什麼選擇本機運算，而不是雲端後端？

| 面向 | 傳統雲端排行伺服器 | MinPtt 本機即時運算 |
| --- | --- | --- |
| **隱私保護** | 需將你的最愛清單、點擊或推文習慣送至第三方伺服器 | **最愛看板與篩選條件完全留在裝置內**，零使用者畫像追蹤 |
| **零單點故障** | 開發者伺服器當機、過期或被擋，整個熱門頁即失效 | 直接對接 `www.ptt.cc`，只要 PTT 活著就能算 |
| **零伺服器成本** | 仰賴廣告或訂閱維持爬蟲與資料庫 | **無後端維運成本**，得以長期維持開源、免費、無廣告 |
| **演算法透明** | 黑箱權重，可能夾帶業配或商業置頂 | **每一行公式與常數皆 MIT 開源**，無任何置頂或暗箱加權 |

---

## 完整運算流程（`fetchHotArticles` + `rankHotArticles`）

```text
1. 取得即時熱門看板人氣 (hotBoards nuser)
        │
        ▼
2. 組合「單一統一掃描清單」(selectUnifiedHotScanBoards)
   · 最愛看板先依即時人氣排序，取前 18 個（非死板切 .fav 前幾列）
   · 全站熱門看板取前 16 個
   · 去重合併上限 32 個看板；前 6 個為最高人氣最愛，首批優先回填畫面
        │
        ▼
3. 並行分批抓取 (concurrency = 6) + 自適應推文門檻
   · nuser >= 2000  → recommend:30（避免超大板被 15 分鐘前 10 推文塞滿）
   · 300 ~ 1999     → recommend:10
   · < 300 / 小眾最愛 → recommend:5（避免冷門最愛板被餓死）
        │
        ▼
4. 本機評分、多樣性降權與配額保留 (rankHotArticles)
   · 過濾已刪除、置底公告、推文 <= 0 且非「爆」、異常未來時間戳 (> +10 分鐘)
   · baseScore = pushWeight / (ageHours + 2.0)^1.35
   · hotScore  = baseScore × max(0.38, diversityDecay^count)
   · 保留前 240 篇 + 每板最低保底（一般 4 篇／最愛 8 篇，總上限 400 篇）
        │
        ▼
5. UI 端 0 網路即時切換（全站／我的最愛、6h／24h／3天、分區／混搭、黑名單）
```

---

## 核心權重與參數細節

### 1. 統一掃描池與首批優先（[`shared/hotRank.ts`](https://github.com/chiehmin/minptt/blob/main/shared/hotRank.ts)）

MinPtt 不會分別為「全站」與「我的最愛」各自重掃一次 PTT，而是合併為**單一統一池（`unified`）**，因此切換 `我的最愛 ⇄ 全站` 與 `6h / 24h / 3天` 皆為 **0 額外網路請求**的瞬間篩選：

- **最愛排序（`prioritizeFavoriteBoards`）：** 先比對即時 `hotBoards` 在線人數（`nuser`）由高到低排序（`nuser` 相同時保留 `.fav` 原始順序）。即使你的 `.fav` 有 50 個以上看板、把常逛的高人氣看板排在後面，仍會優先納入掃描。
- **掃描上限：**
  - 全站熱門看板上限：`16` 個（無法取得即時排行時退回內建 `DEFAULT_HOT_SCAN_BOARDS`）
  - 個人最愛看板上限：`18` 個
  - 去重合併總上限：`32` 個
- **首批優先回填：** 將前 `6` 個最高人氣最愛看板放在掃描佇列最前面，搭配每批並行 `6` 個請求（`HOT_CONCURRENCY = 6`）與 `onProgress` 串流回調，冷啟動第一批回應就能立刻呈現「我的最愛」內容；其餘看板再交錯排入全站熱門與剩餘最愛。
- **登入後增量補掃（`fetchMissingFavoriteHotBoards`）：** 登入同步完 PTT `.fav` 後，只針對尚未涵蓋於 `scannedBoards` / `skippedOver18Boards` 的最愛看板發起增量補抓，再合併重排；若已全數涵蓋則 0 網路請求。
- **18+ 看板尊重設定：** 未確認 18+ 時遇分級看板會直接記錄為 `skippedOver18Boards` 並跳過。

### 2. 自適應推文門檻（`getBoardHotSearchQuery`）

不同看板的流量差距可達百倍，使用單一門檻會讓超大板只剩幾分鐘前的小文章，或讓小板完全空空如也。MinPtt 依看板即時在線人數 `nuser` 自動調整 PTT 搜尋條件：

| 看板規模 | 條件 | 實際查詢語法 | 設計目的 |
| --- | --- | --- | --- |
| 超大熱門板 | `nuser >= 2000`（或無即時人氣時屬內建大板名單） | `recommend:30` | 讓單頁覆蓋數小時內真正高熱度文章 |
| 中型活躍板 | `300 <= nuser < 2000`（或非最愛且無即時人數） | `recommend:10` | 兼顧熱度與日常討論量 |
| 小型／小眾最愛板 | `nuser < 300`（或最愛且無即時人數） | `recommend:5` | 確保小眾興趣板也能上榜 |

### 3. 基礎熱度公式（時間衰減）

文章發佈時間直接解析自 PTT 文章檔名 `M.<unix_seconds>.A.<hex>` 內的 Unix 時間戳（不需逐篇點開內文即可得知精確秒數）：

```text
ageHours   = max(0.2, (nowSec - createdAt) / 3600)
pushWeight = 125                     （若 pushRaw === '爆' 或 pushScore >= 100）
           = max(1, pushScore)       （其餘文章）

baseScore  = pushWeight / (ageHours + 2.0)^1.35
```

- **為什麼「爆」給 `125`？** PTT 列表頁在超過 99 推後統一顯示 `爆`，不揭露實際推數；給予 `125` 讓爆文穩定高於 `99` 推文，同時避免單篇極端爆文永遠霸榜。
- **為什麼有 `+ 2.0` 與 `max(0.2, ...)`？** 防止剛發表幾分鐘、僅獲得少量推文的新文章因分母趨近 0 而暴衝至第一名，讓新舊文章的上升曲線更平滑。
- **重力指數 `1.35`：** 隨時間自然衰減，平衡即時突發話題與數小時內累積的高推討論。舉例對照：
  - 剛發 0.5 小時、50 推：`50 / 2.5^1.35 ≈ 14.51`
  - 2 小時前、爆文（125）：`125 / 4.0^1.35 ≈ 19.24`
  - 6 小時前、爆文（125）：`125 / 8.0^1.35 ≈ 7.55`
  - 18 小時前、爆文（125）：`125 / 20.0^1.35 ≈ 2.19`

### 4. 貪婪式看板多樣性降權（避免單一大板洗版）

先依 `baseScore` 由高到低排序（同分時較新者優先），確保**每個看板最強的第 1 篇文章維持 `1.0×` 滿分**；同看板隨後出現的第 `k` 篇（從 `0` 起算）依序乘上衰減係數，並設 `0.38` 下限：

```text
penalty  = max(0.38, diversityDecay^count)
hotScore = round3(baseScore × penalty)
```

| 排行模式 | `diversityDecay` | 第 1 篇 | 第 2 篇 | 第 3 篇 | 第 5 篇 | 最低下限 |
| --- | --- | --- | --- | --- | --- | --- |
| `unified` / `all`（全站） | `0.86` | `1.00×` | `0.86×` | `0.74×` | `0.55×` | `0.38×` |
| `favorites`（純最愛） | `0.90` | `1.00×` | `0.90×` | `0.81×` | `0.66×` | `0.38×` |

最後再依 `hotScore` 由高到低（同分以較新者優先）完成最終排序。

### 5. 時間視窗與冷門回退

- 主掃描視窗預設為 **`72` 小時（3 天）**。
- 若整個候選池在 72 小時內不足 **`10`** 篇（例如使用者只收藏少量低頻看板），會自動放寬至 **`168` 小時（7 天）**；若仍不足 10 篇，則保留所有有效候選文章，避免畫面空白。
- UI 上的 **`6h` / `24h` / `3天`** 切換直接依每篇 `ageHours` 即時過濾，不重打網路。

### 6. 統一池保底配額（`unified` 模式）

為了避免切到「我的最愛」或檢視特定中型看板時，文章被超大板擠出前 240 名：

- 先取 `hotScore` 前 **`240`** 篇（一般單一模式為 `120` 篇）。
- 接著由第 241 名往後補齊各看板保底篇數（總池擴充上限為 `240 + 160 = 400` 篇）：
  - **一般看板（`minPerBoard`）：** 至少保留 **`4`** 篇
  - **我的最愛看板（`minPerFavoriteBoard`）：** 至少保留 **`8`** 篇

### 7. 分區排序與檢視選項（[`ArticleList.tsx`](https://github.com/chiehmin/minptt/blob/main/src/components/Articles/ArticleList.tsx)）

在熱門文章頁可隨時切換**「混搭」**與**「分區（依看板）」**（分區每板預設展開前 **`4`** 篇，可點「展開更多」）：

- **依熱度（預設 `hot`）：** 依各看板內最高 `hotScore` 排序（同分依篇數）。
- **依人氣（`popularity`）：** 依看板即時 `nuser` 在線人數排序。
- **依最愛順序（`favorites`，僅「我的最愛」模式）：** 依你的最愛看板排列順序顯示。

---

## 快取策略與縮圖預載（48 KB 流量上限）

- **熱門池快取（[`src/api/hotFeed.ts`](https://github.com/chiehmin/minptt/blob/main/src/api/hotFeed.ts)）：**
  - 記憶體 LRU 快取 TTL **`180` 秒（3 分鐘）**（最多 `40` 筆）。
  - `localStorage` SWR（Stale-While-Revalidate）快取保存最長 **`24` 小時**，冷啟動先秒開舊畫面再背景靜默更新；若使用者已捲動超過 `120px` 則暫緩替換並顯示「有新文章」提示避免跳動。
  - 刪除文章或遇到 404 時會同步從記憶體與 SWR 快取剔除。
- **縮圖背景預載（[`src/lib/hotThumbnailHydrator.ts`](https://github.com/chiehmin/minptt/blob/main/src/lib/hotThumbnailHydrator.ts)）：**
  - 僅對目前可見前 **`14`** 篇熱門文章背景預載，並行上限 **`3`**、批次合併更新間隔 **`60ms`**、記憶體快取 TTL **`15` 分鐘**（最多 `240` 筆）。
  - 每篇僅讀取前 **`48 KB`（`49,152` bytes）** 串流即中止下載（原生端透過 `PttNative` `maxBytes`，Web 端透過 `?preview=1&maxBytes=49152`），省流量且不汙染完整文章快取。
  - 縮圖挑選優先順序：**內文第一張圖片 → 內文第一個 YouTube 縮圖（`mqdefault.jpg`）→ 第一張推文圖片**。

---

## 相關原始碼與文件

- [`shared/hotRank.ts`](https://github.com/chiehmin/minptt/blob/main/shared/hotRank.ts) — 選板、推文門檻、時間衰減評分與多樣性降權
- [`src/api/hotFeed.ts`](https://github.com/chiehmin/minptt/blob/main/src/api/hotFeed.ts) — 統一池並行抓取、增量補掃與 SWR 快取
- [`src/lib/hotThumbnailHydrator.ts`](https://github.com/chiehmin/minptt/blob/main/src/lib/hotThumbnailHydrator.ts) — 48 KB 串流縮圖預載
- [系統架構與自架部署](Architecture-and-Self-Hosting) · [隱私與安全性](Privacy-and-Security) · [PTT 協議與核心引擎](PTT-Protocol-and-Engine)
