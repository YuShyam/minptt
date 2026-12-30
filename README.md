# MinPtt（個人安全客製版）

本專案 Fork 自 **[chiehmin/minptt](https://github.com/chiehmin/minptt)**（MIT License）。
完整原版功能說明、使用文件與 Wiki，請直接參閱上游專案：

- **上游專案：** https://github.com/chiehmin/minptt
- **原版 Wiki：** https://github.com/chiehmin/minptt/wiki
- **授權條款：** [MIT License](LICENSE)

---

## 本 Fork 客製化改動

1. **編譯層停用遙測與自動更新提示**
   - `.github/workflows/mobile.yml` 於 Android 建置時強制帶入 `VITE_DISABLE_ANALYTICS=true` 與 `VITE_ENABLE_SELF_UPDATE=false`。
2. **GitHub Actions 專編 Android APK**
   - 停用 macOS iOS 建置 job（`if: false`），`publish-nightly` 僅打包與發布 `minptt-nightly-android.apk`。
3. **新增「在 PttWeb 查全站紀錄」捷徑**
   - 在文章列表長按選單、文章作者選單、推文者選單加入按鈕，透過系統 Custom Tabs 開啟 `https://www.pttweb.cc/user/<ID>`（不破壞 `PttNativePlugin` HTTPS 白名單）。
4. **停用推文列長按彈窗（防下滑誤觸）**
   - 於 `ArticleReader.tsx` 將推文列 `usePushRowLongPress` 設為 `disabled: true`，避免滑動長文推文時誤觸；仍可透過**直接點擊作者 ID** 開啟同一份操作選單。
5. **熱門文章時間篩選與操作體驗優化**
   - 時間篩選移除 `AUTO` 模式，改為 `6h / 12h / 24h / 3天`（預設 `12h`）。
   - 分區標頭擴大為整條標題列（含左側英文看板名、中文標題與右側「進入看板 →」）皆可點擊進入該看板。
   - 修正返回動線：從「熱門文章」進入看板後，按左上返回鍵、手機系統返回鍵或右滑返回皆會退回「熱門文章」，不再誤跳「看板列表」。
6. **閱讀器左滑開啟「主題式閱讀」**
   - 閱讀文章時由右向左滑（或點右上角選單）即可開啟同標題討論串清單，支援直接點選同串文章或透過底部「上一篇／下一篇」連續閱讀，不影響左向右滑返回文章列表手勢。

---

## 待優化清單（Backlog）

- [ ] **閱讀頁內直接調整字體大小**：目前需回到主頁「設定」才能調整，未來若有需要再於閱讀頁內補上即時調整入口（例如 `A- / A+` 浮層）。

---

## 建置說明

每次推送至 `main` 會自動觸發 GitHub Actions 執行型別檢查、單元測試與 Android APK 打包，完成後至本 Repo 的 **Releases (`nightly`)** 下載 `minptt-nightly-android.apk`。
