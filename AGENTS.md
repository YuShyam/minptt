# MinPtt — Engineering & Agent Guide

MinPtt is a zero-ad, zero-server, open-source cross-platform PTT client packaged as a standalone **Android APK**, **unsigned ARM64 iOS IPA** (AltStore / Sideloadly), and optional **Web PWA** (`chiehmin/minptt`, site at `https://cmwang.dev/minptt/`).

---

## 1. Architecture Overview

- **Zero-Server Native Mobile Mode (`VITE_MOBILE_BUILD=1` / Capacitor 8)**:
  - Runs 100% on-device with no developer relay server.
  - Native plugin **`PttNative`** (`src/native/pttNative.ts`):
    - **Android**: `android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java` (`OkHttp` TLS HTTP + WebSocket with `Origin: https://term.ptt.cc`, `AndroidKeyStore` AES-256-GCM credential vault, Chrome Custom Tabs, Android Share sheet).
    - **iOS**: `ios/App/App/PttNativePlugin.swift` (`URLSession` + `URLSessionWebSocketTask` with `Origin: https://term.ptt.cc`, Apple Keychain `kSecClassGenericPassword`, `SFSafariViewController`, `UIActivityViewController`).
  - Client-side HTML parsing (`src/lib/pttHtmlParser.ts` via native `DOMParser`, incl. full ANSI `f0..f7`/`b0..b7`/`hl` tokens, 80-col `hasAnsiArt` detection, and metaline-stripped fallback recovery), real-time push hydration via `www.ptt.cc`'s `#article-polling` `/v1/longpoll` + `/poll` delta endpoints (`src/api/pttApi.ts`, `server/pttClient.ts`), Hot Articles aggregation (`shared/hotRank.ts`, `src/lib/hotThumbnailHydrator.ts` with 48 KB native `maxBytes` cap), full-site board search (`src/data/pttBoardDirectory.ts`), and opt-out cookieless Umami telemetry with `mp-edge` failover (`src/lib/analytics/`).
- **Optional Web PWA / Self-Host Mode (`server/`)**:
  - Lightweight Hono + `ws` server (`server/index.ts`, `server/pttClient.ts`, `server/pttParser.ts`, `server/wsRelay.ts`) serving `dist/` and proxying `www.ptt.cc` / `wss://ws.ptt.cc/bbs` for desktop/NAS browsers.
- **Headless PTT BBS Engine (`src/bbs/`)**:
  - `protocol.ts`: HTTP preface strip, Telnet IAC / NAWS (`80×24`), seamless Big5 → UTF-8 auto-switch.
  - `screen.ts`: 24×80 double-width CJK ANSI screen emulator.
  - `prompts.ts`: Pure bottom-line prompt & restriction detectors (strictly tested).
  - `mailParser.ts`: PTT mailbox list, pager merge, and letter content parser.
  - `session.ts`: Singleton `pttBbsSession` handling silent Keychain/Keystore auto-login, foreground reconnect, keepalive, FIFO serialized operation queue (`runQueuedOp`), in-flight deduplication (`inFlightMailList`, `inFlightFavorites`), classic & 2026 multiline push, post/reply (`Ctrl-P` / `y` returning `{ aid, articleId }`), delete article (`d`), multi-page auto-synced favorites + safe two-way `addFavoriteBoard`/`removeFavoriteBoard`, and mailbox CRUD.
- **Shared Core (`shared/`)**:
  - `aid.ts`: Deterministic 48-bit `pttbbs` `#AID` ↔ `M./G.` conversion, Big5 byte budgeting (`splitPushText`), and `#AID` / PTT URL direct-jump parser (`parseArticleJumpTarget`).
  - `hotRank.ts`: Time-decay + per-board diversity ranking for Hot Articles.
  - `types.ts`: Shared TypeScript contracts across client and server.

---

## 2. Common Commands

```bash
npm run dev           # Run local Hono relay + Vite dev server
npm run typecheck     # Strict TypeScript check (web + server)
npm run test          # Run Vitest unit & contract test suite
npm run test:live     # Run live PTT Test-board BBS E2E (requires local .env)
npm run build:mobile  # Build standalone mobile web bundle (VITE_MOBILE_BUILD=1)
npm run build         # Build Web PWA + Node server
npm run version:sync -- <X.Y.Z>  # Sync version across package.json, package-lock, Android Gradle, iOS Xcode
npm run version:check # Verify all 4 version files match
npm run icons         # Regenerate Web PWA, iOS 1024px AppIcon & Android Adaptive PNGs from public/favicon.svg
npm run screenshots   # Capture fresh Desktop/Mobile screenshots & README/OG composites via local Chrome CDP
npm run build:site    # Assemble GitHub Pages distribution (_site/, AltStore & Obtainium manifests)
```

---

## 3. Critical Engineering Invariants (Do Not Break)

### Native Bridge & Platform Contracts (`scripts/native-bridge.test.mjs`)
1. **iOS `SceneDelegate.swift` trap**: Capacitor 8's iOS template instantiates a view controller directly in `SceneDelegate.swift`, bypassing `Main.storyboard`. `SceneDelegate.swift` **MUST** mount `AppBridgeViewController()` (never bare `CAPBridgeViewController()`), otherwise `PttNative` is never registered on iOS.
2. **Android `MainActivity.java`**: `registerPlugin(PttNativePlugin.class)` **MUST** be called before `super.onCreate(savedInstanceState)`.
3. **iOS Zoom Lock & Shake-to-Undo Suppression**: Both `index.html` (`maximum-scale=1.0, user-scalable=no`) and `AppBridgeViewController.swift` (`bouncesZoom = false`, `maximumZoomScale = 1.0`, pinch disabled) must remain intact so focusing inputs never leaves the app zoomed in; `AppDelegate.swift` sets `application.applicationSupportsShakeToEdit = false` so reading on iPhone never triggers native "Undo Typing" alerts.
4. **Android Non-Exit Back Navigation**: `src/App.tsx` registers `@capacitor/app`'s `backButton` listener **once on mount (`[]`)** through a ref and dispatches through the LIFO overlay stack in `src/lib/backButton.ts`. **Never call `CapApp.exitApp()`**; pressing Back at the root Hot Articles screen scrolls to top and stays in the app.

### PTT BBS 24×80 Protocol Invariants (`src/bbs/prompts.ts`, `src/bbs/session.ts`)
1. **Never match prompts on board article titles**: Lines `3..21` of a board screen contain user article titles (which frequently contain words like `水桶`, `確定`, `分類`, `禁止推薦`). Prompt/error detection must inspect **only bottom prompt lines (`22..23`)** or official non-board markers (`發表文章於【`, `無法發文: 未達看板要求權限`, `請輸入留言 (可多行`).
2. **Serialized FIFO Queue**: All interactive BBS operations (`fetchFavorites`, `pushArticle`, `postArticle`, `replyArticle`, `deleteArticle`, `fetchMailList`, `fetchOlderMails`, `fetchMailDetail`, `sendMail`, `deleteMail`) must execute inside `runQueuedOp(...)` instead of rejecting concurrent callers with a busy error. Concurrent `fetchMailList` calls share `inFlightMailList`.
3. **Auth State Stability**: `BbsSnapshot.isAuthenticated` remains `true` while `status === 'busy'`. Never emit snapshots on raw incoming WebSocket bytes — only on state/auth transitions.
4. **PTT Byte Limits**:
   - Post/reply titles: max **44 Big5 bytes** (`mbbsd/bbs.c` `DISP_TTLEN=46` minus 2 bytes to avoid `vkey_purge`).
   - Classic push lines: max **34 Big5 bytes** per line (safe across IP-recording aligned boards); multiline comment boards wrap at 62 bytes up to 15 lines.
   - `檔案處理` save prompts use one-shot flags (`sentSave`, `sentAnon`, `sentSign`, `sentConfirm`) because `pttbbs` keeps echoed answers visible on subsequent prompts.

### Typography, Theming & UI Rules
1. **Use `rem` (never hardcoded `text-[Npx]`)**: Android WebView applies OS font scaling automatically while iOS `WKWebView` does not. Keep `html { font-size: 16px }` for Android/Web and `html[data-platform="ios"] { font-size: var(--ios-root-font-size, 18.5px) }` (synced live with `UIFont.preferredFont(forTextStyle: .body)` in `AppBridgeViewController.swift`).
2. **WCAG AA/AAA Light Theme**: Always use `text-[var(--accent-fg)]` on solid `bg-[var(--accent)]` buttons (white in Light Mode, dark ink in Dark/OLED). Mark intentionally dark full-screen overlays (e.g., `ImageLightbox`) with `data-surface="dark"` so the `[data-theme="light"]` contrast remap in `src/index.css` does not alter them.
3. **Keep Mobile Chrome Clean**:
   - Fixed 4-tab mobile bottom nav (never morphing): `熱門` | `看板` | `信箱` | `設定`. `熱門` is a dedicated top-level tab (`HOT_ARTICLES_BOARD`); `看板` remains active across the boards list and drilled-in boards; only `信箱` shows an unread badge dot (never add a permanent dot to `設定`).
   - Top-left icon in `ArticleList`: **no left icon** on mobile `熱門` feed, **`←` Back arrow** (`md:hidden`) when drilled into a specific board on mobile, and **`☰` drawer menu** (`hidden md:flex xl:hidden`) on tablet only.
   - Keep Article Reader top-right bar minimal (3 icons: Bookmark, Share, `⋯` More menu).
   - Do **not** re-introduce a raw BBS Terminal UI or a `跳樓層` input box.
   - Mobile segmented tabs support horizontal touch swipe (`src/hooks/useHorizontalSwipe.ts`, excluding left-edge `startX <= 28px`, scrollable children, and vertical scroll/PTR) on Hot Articles (`全站熱門 ⇄ 最愛熱門`) and Boards (`最愛 ⇄ 熱門 ⇄ 收藏 ⇄ 紀錄`); PTT favorites auto-sync seamlessly on login and pull-to-refresh (with two-way star sync, no manual sync buttons).
   - Master brand icon (`public/favicon.svg`, synced to `site/favicon.svg`) is a flat 2D dark-canvas (`#090E1A`) folded-ribbon mark regenerated across Web/PWA, opaque 1024px iOS AppIcon, and Android adaptive + monochrome mipmaps via `npm run icons`.
   - Settings footer stays clean and minimal (`© 2026 cmwang.dev · GitHub` / `MinPtt · vX.Y.Z`) without internal architecture jargon.

### Self-Update Channels & Store Compliance (`src/lib/update/`, `src/components/Update/`)
- Control self-update at build time via `VITE_DISTRIBUTION_CHANNEL=sideload|playstore|appstore|web` (defaults to `sideload` on native builds, `web` on browser/PWA) or hard-disable with `VITE_ENABLE_SELF_UPDATE=false`.
- `playstore`, `appstore`, and `VITE_ENABLE_SELF_UPDATE=false` force `noopUpdateProvider` (zero network requests) and omit both `<UpdateBanner />` and the Settings「檢查更新」row for full store-policy compliance.
- Fully removable without touching store or BBS logic: delete `src/lib/update/` + `src/components/Update/` and remove the single `useAppUpdate()` + `<UpdateBanner />` / `appUpdate` prop wiring in `src/App.tsx`.

### Copywriting & Security
- **Never mention competing PTT clients** (e.g., JPTT, BePTT, MoPTT, PiTT) in `README*`, `site/`, `docs/`, AltStore/Obtainium metadata, UI strings, or code comments.
- **Never commit or print signing keystores, passwords, or user PTT credentials.** Android release signing uses GitHub Actions Secrets (`ANDROID_KEYSTORE_*`).

---

## 4. Release & Verification Checklist

Before tagging a release (`vX.Y.Z`):
1. Run `node scripts/sync-version.mjs X.Y.Z` and update fallback `APP_VERSION` in `src/components/Settings/SettingsPanel.tsx`.
2. Verify all checks pass:
   ```bash
   npm run version:check && npm run typecheck && npm run test && npm run build:mobile && npm run build
   ```
3. Visually inspect mobile `390×844` changes (Dark & Light themes) before shipping UI changes.
4. Push `main` and annotated tag `vX.Y.Z`; `.github/workflows/mobile.yml` builds signed APK + unsigned ARM64 IPA and publishes the GitHub Release, which automatically triggers `.github/workflows/pages.yml` to update `https://cmwang.dev/minptt/`, `altstore-source.json`, and `obtainium-stable.json`.
