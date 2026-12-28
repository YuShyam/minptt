# MinPtt — Engineering & Agent Guide

MinPtt is a zero-ad, zero-server, open-source cross-platform PTT client packaged as a standalone **Android APK**, **unsigned ARM64 iOS IPA** (AltStore / Sideloadly), and optional **Web PWA** (`chiehmin/minptt`, site at `https://cmwang.dev/minptt/`).

---

## 1. Architecture Overview

- **Zero-Server Native Mobile Mode (`VITE_MOBILE_BUILD=1` / Capacitor 8)**:
  - Runs 100% on-device with no developer relay server.
  - Native plugin **`PttNative`** (`src/native/pttNative.ts`):
    - **Android**: `android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java` (`OkHttp` TLS HTTP + WebSocket with `Origin: https://term.ptt.cc`, `AndroidKeyStore` AES-256-GCM encrypted v2 multi-account credential vault with `deactivateOnly` logout retention & `listSavedAccounts`, Chrome Custom Tabs, Android Share sheet).
    - **iOS**: `ios/App/App/PttNativePlugin.swift` (`URLSession` + `URLSessionWebSocketTask` with `Origin: https://term.ptt.cc`, Apple Keychain `kSecClassGenericPassword` encrypted v2 multi-account vault, `SFSafariViewController`, `UIActivityViewController`).
  - Client-side HTML parsing (`src/lib/pttHtmlParser.ts` via native `DOMParser`, incl. full ANSI `f0..f7`/`b0..b7`/`hl` tokens, 80-col `hasAnsiArt` detection with `2ch` SVG box-drawing cells in `src/components/Reader/boardModeCells.tsx`, and metaline-stripped fallback recovery), real-time push hydration via `www.ptt.cc`'s `#article-polling` `/v1/longpoll` + `/poll` delta endpoints (`src/api/pttApi.ts`, `server/pttClient.ts`), Hot Articles aggregation (`shared/hotRank.ts`, `src/lib/hotThumbnailHydrator.ts` with 48 KB native `maxBytes` cap), full-site board search (`src/data/pttBoardDirectory.ts`), and opt-out cookieless Umami telemetry with `mp-edge` failover (`src/lib/analytics/`).
- **Optional Web PWA / Self-Host Mode (`server/`)**:
  - Lightweight Hono + `ws` server (`server/index.ts`, `server/pttClient.ts`, `server/pttParser.ts`, `server/wsRelay.ts`) serving `dist/` and proxying `www.ptt.cc` / `wss://ws.ptt.cc/bbs` for desktop/NAS browsers.
- **Headless PTT BBS Engine (`src/bbs/`)**:
  - `protocol.ts`: HTTP preface strip, Telnet IAC / NAWS (`80×24`), seamless Big5 → UTF-8 auto-switch.
  - `screen.ts`: 24×80 double-width CJK ANSI screen emulator.
  - `prompts.ts`: Pure bottom-line prompt, restriction, and PTT login-block (`detectPttLoginBlock`) detectors (strictly tested).
  - `mailParser.ts`: PTT mailbox list, pager merge, and letter content parser.
  - `liveGuard.ts`: Cooldown (`os.tmpdir()/minptt-ptt-live-cooldown.json`), global circuit-breaker, and single-login guardrails for `live.integration.test.ts`.
  - `session.ts`: Singleton `pttBbsSession` handling silent Keychain/Keystore auto-login, 4-state `accountState` (`connected | reconnecting | offline_ready | logged_out`), foreground reconnect, `TELNET_NOP` keepalive, anti-DDoS/rate-limit cooldown guards, FIFO serialized operation queue (`runQueuedOp`), in-flight deduplication (`inFlightMailList`, `inFlightFavorites`), classic & 2026 multiline push, post/reply (`Ctrl-P` / `y` returning `{ aid, articleId }`), push-safe article editing (`editArticleTitle` `T` / `editArticleBody` `E` / combined `editArticle`), delete article (`d`), multi-page auto-synced favorites + safe two-way `addFavoriteBoard`/`removeFavoriteBoard`/`moveFavoriteBoard`, and mailbox CRUD.
- **UI Isolation & Strict TypeScript**:
  - `ErrorBoundary` (`src/components/Layout/ErrorBoundary.tsx`) wraps the root app (`src/main.tsx`), major panels, and lazy-loaded modals (`src/App.tsx`) so isolated render errors never blank the entire app.
  - Both `tsconfig.json` and `tsconfig.server.json` enforce `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`.
- **Shared Core (`shared/`)**:
  - `aid.ts`: Deterministic 48-bit `pttbbs` `#AID` ↔ `M./G.` conversion, Big5 byte budgeting (`splitPushText`), and `#AID` / PTT URL direct-jump parser (`parseArticleJumpTarget`).
  - `hotRank.ts`: Time-decay + per-board diversity ranking for Hot Articles.
  - `types.ts`: Shared TypeScript contracts across client and server.

---

## 2. Common Commands

```bash
npm run dev           # Run local Hono relay + Vite dev server
npm run typecheck     # Strict TypeScript check (web + server; noUnusedLocals + noUnusedParameters)
npm run test          # Run offline Vitest unit, contract & native-bridge E2E suite (350+ tests; default!)
npm run test:live     # Live PTT Test-board BBS E2E (1 shared login, 5m cooldown guard; NEVER run in CI/loops)
npm run build:mobile  # Build standalone mobile web bundle (VITE_MOBILE_BUILD=1)
npm run build         # Build Web PWA + Node server
npm run version:sync -- <X.Y.Z>  # Sync version across all 9 tracked files (package/lock, Android, iOS, fallbacks)
npm run version:check # Verify all 9 tracked version files match
npm run icons         # Regenerate Web PWA, iOS 1024px AppIcon & Android Adaptive PNGs from public/favicon.svg
npm run screenshots   # Capture fresh Desktop/Mobile screenshots & README/OG composites via local Chrome CDP
npm run build:site    # Assemble GitHub Pages distribution (_site/, AltStore & Obtainium manifests)
```

---

## 3. PTT Anti-DDoS & Live Testing Policy (Mandatory)

PTT enforces strict server-side rate-limiting and `[PTT DDoS/BOT 偵測系統]` lockouts on repeated `wss://ws.ptt.cc/bbs` logins. Every agent and contributor MUST follow these rules:

1. **Default to offline tests (`npm run test`)**:
   - Use `npm run test` (350+ offline unit, contract, BBS protocol, and native-bridge E2E tests) for **all** everyday development, refactoring, UI, parser, and verification work.
   - **NEVER** run `npm run test:live` in CI, retry loops, watch mode, or after non-BBS changes.
2. **Strict gate for `npm run test:live`**:
   - Run `npm run test:live` **ONLY** when explicitly requested by the user OR after modifying low-level `src/bbs/` protocol/state-machine code — and at most **once per session**.
   - Standard `npm run test:live` is mechanically capped by `src/bbs/liveGuard.ts` to **1 single shared BBS login** in `beforeAll` (reused across post/push/reply/edit/delete/favorites/mail tests) and a **5-minute minimum cooldown** stored in `os.tmpdir()/minptt-ptt-live-cooldown.json`.
   - Tests that require extra logins, disconnect-and-relogin, or dual simultaneous sessions are gated behind explicit opt-in **`PTT_LIVE_RELOGIN_TEST=1`**. Use it only when specifically verifying reconnect or duplicate-login flows.
   - Only pass `PTT_LIVE_FORCE=1` to override the cooldown file when you have confirmed the account/IP is not under PTT lockout.
3. **Immediate hard stop on DDoS/BOT or rate-limit errors**:
   - If `beforeAll` or ANY live test sees `[PTT DDoS/BOT 偵測系統]`, `暫停連線`, `PTT 防護系統`, or `登入太頻繁`, **abort immediately** and **DO NOT retry or probe again** — retries extend PTT's lockout timer.
   - `LiveCircuitBreaker` in `src/bbs/liveGuard.ts` enforces this automatically: it records `pttBlockedError`, skips all remaining tests without opening another WebSocket or attempting teardown re-logins, and writes an immediate **60-minute lockout** to `minptt-ptt-live-cooldown.json`.
4. **App-side anti-storm invariants (do not weaken in `src/bbs/` or `src/api/`)**:
   - **Stateless HTTPS reading**: Browsing boards, reading articles, hot feeds, and live push polling always run over `www.ptt.cc` HTTPS — never require a BBS WebSocket just to read.
   - **Fast block detection (`detectPttLoginBlock` in `src/bbs/prompts.ts`)**: Detect `[PTT DDoS/BOT 偵測系統]` / `暫停連線` / `登入太頻繁` immediately on the initial screen, after username, and post-login (before waiting for 9s timeouts), parse PTT's recovery duration (clamped 5m–60m, default 15m), and tear down transport cleanly.
   - **Persisted per-account cooldown (`minptt_bbs_login_cooldown_v2` in `localStorage`)**: Persist `ddos_bot` cooldowns per account across app reloads/restarts so restarting the app cannot bypass lockout protection while keeping cooldowns and login errors isolated across saved accounts.
   - **Hard guard & auto-login anti-storm guard (`src/bbs/session.ts`)**: Preserve the **60s hard guard** (`DDOS_HARD_GUARD_MS = 60_000`) preventing immediate manual retry storms after a DDoS/BOT block, and the persisted per-account auto-login anti-storm guard (`AUTO_LOGIN_GUARD_STORAGE_KEY = 'minptt_bbs_autologin_guard_v1'`): `AUTO_LOGIN_MIN_INTERVAL_MS = 3 * 60 * 1000` (3m minimum interval), max `AUTO_LOGIN_MAX_PER_WINDOW = 3` attempts per `AUTO_LOGIN_WINDOW_MS = 15 * 60 * 1000`, and `AUTO_LOGIN_FAILURE_BACKOFF_MS = [30_000, 120_000, 300_000, 900_000]` (30s / 2m / 5m / 15m failure backoff) preventing foreground/network flaps from hammering login.
   - **Keepalive (`TELNET_NOP`)**: Keep the 120s `IAC NOP` (`0xFF 0xF1`) heartbeat intact so idle authenticated sockets stay alive instead of dropping and re-logging in.

---

## 4. Critical Engineering Invariants (Do Not Break)

### Native Bridge & Platform Contracts (`scripts/native-bridge.test.mjs`)
1. **iOS `SceneDelegate.swift` trap**: Capacitor 8's iOS template instantiates a view controller directly in `SceneDelegate.swift`, bypassing `Main.storyboard`. `SceneDelegate.swift` **MUST** mount `AppBridgeViewController()` (never bare `CAPBridgeViewController()`), otherwise `PttNative` is never registered on iOS.
2. **Android `MainActivity.java`**: `registerPlugin(PttNativePlugin.class)` **MUST** be called before `super.onCreate(savedInstanceState)`.
3. **iOS Zoom Lock, Native Keyboard Viewport Lock & Shake-to-Undo Suppression**:
   - Both `index.html` (`maximum-scale=1.0, user-scalable=no`) and `AppBridgeViewController.swift` (`bouncesZoom = false`, `maximumZoomScale = 1.0`, pinch disabled) must remain intact so focusing inputs never leaves the app zoomed in.
   - `AppBridgeViewController.swift` also locks the outer `WKWebView` scroll view (`scrollView.isScrollEnabled = false`, `scrollView.bounces = false`, `scrollView.contentInsetAdjustmentBehavior = .never`, KVO `scrollOffsetObservation` snapping `contentOffset` to `.zero`) and observes `keyboardWillChangeFrameNotification` / `keyboardWillHideNotification` to sync `--keyboard-height`, `data-keyboard-open`, and `data-native-keyboard="ios"` directly on `document.documentElement` (while `src/lib/keyboardInset.ts` provides the `visualViewport` fallback for Web/PWA).
   - `AppDelegate.swift` sets `application.applicationSupportsShakeToEdit = false` so reading on iPhone never triggers native "Undo Typing" alerts.
4. **Android Double-Back-to-Exit Navigation**: `src/App.tsx` registers `@capacitor/app`'s `backButton` listener **once on mount (`[]`)** through a ref and dispatches through the LIFO overlay stack in `src/lib/backButton.ts`. At the root screen (Hot Articles, custom Boards startup root, or tablet/xl root), the first back gesture/press shows a 2-second confirmation toast (`EXIT_BACK_PROMPT_MESSAGE`, `EXIT_BACK_CONFIRM_WINDOW_MS = 2000`) and only a second back within that window calls `CapApp.exitApp()` (resetting on navigation, overlay dismissal, or app state changes so accidental single swipes never exit).

### PTT BBS 24×80 Protocol Invariants (`src/bbs/prompts.ts`, `src/bbs/session.ts`)
1. **Never match prompts on board article titles**: Lines `3..21` of a board screen contain user article titles (which frequently contain words like `水桶`, `確定`, `分類`, `禁止推薦`). Prompt/error detection must inspect **only bottom prompt lines (`22..23`)** or official non-board markers (`發表文章於【`, `無法發文: 未達看板要求權限`, `請輸入留言 (可多行`).
2. **Serialized FIFO Queue**: All interactive BBS operations (`fetchFavorites`, `addFavoriteBoard`, `removeFavoriteBoard`, `moveFavoriteBoard`, `pushArticle`, `postArticle`, `replyArticle`, `editArticleTitle`, `editArticleBody`, `editArticle`, `deleteArticle`, `fetchMailList`, `fetchOlderMails`, `fetchMailDetail`, `sendMail`, `deleteMail`) must execute inside `runQueuedOp(...)` instead of rejecting concurrent callers with a busy error. Concurrent `fetchMailList` and `fetchFavorites` calls share `inFlightMailList` / `inFlightFavorites`.
3. **Auth & Account State Stability**: Expose the 4-state `accountState` (`connected | reconnecting | offline_ready | logged_out`) cleanly so saved-credential users stay `offline_ready` / `reconnecting` rather than flashing logged-out chrome. `BbsSnapshot.isAuthenticated` remains `true` while `status === 'busy'`. Never emit snapshots on raw incoming WebSocket bytes — only on state/auth transitions.
4. **PTT Byte Limits & Push-Safe Editing**:
   - Post/reply titles: max **44 Big5 bytes** (`mbbsd/bbs.c` `DISP_TTLEN=46` minus 2 bytes to avoid `vkey_purge`).
   - Edit article titles (`editArticleTitle` via `T`): max **64 Big5 bytes** (`MAX_EDIT_TITLE_BYTES = 64`).
   - Edit article body (`editArticleBody` via `E`, combined via `editArticle`): **push-safe** — MUST preserve the header, `※ 發信站:` origin marker, and all pushes below it (`※ 編輯:` appended by PTT).
   - Classic push lines: max **34 Big5 bytes** per line (safe across IP-recording aligned boards); multiline comment boards wrap at 62 bytes up to 15 lines.
   - `檔案處理` save prompts use one-shot flags (`sentSave`, `sentAnon`, `sentSign`, `sentConfirm`) because `pttbbs` keeps echoed answers visible on subsequent prompts.
5. **Auto-Reconnect Keeps Duplicate Sessions by Default**: `tryAutoLogin()` (both silent resume and interactive `ensureAuthenticated()` / `reconnectNow()`) **MUST** keep `autoKeepDuplicate: true` so users logged in on desktop are never interrupted by a duplicate-kick prompt when pushing or posting from mobile. Only pause at `needs_kick_confirm` during non-silent auto-reconnect when PTT explicitly reports `已超過最大重複登入` alongside `您想刪除其他重複登入`.
6. **Fresh-Post `#AID` Lookup & Row-22 `pressanykey()` Overlays**:
   - `ptt/pttbbs` `mbbsd/read.c` prints AID errors (`找不到這個文章代碼`, `不合法的文章代碼`, `無法使用搜尋文章代碼`) on **row 22** with `pressanykey()` on **row 23** while rows `0..2` keep board chrome. `jumpToAid()` must inspect row 22 **only** when `!isBoardListScreen(l) && row23.includes('任意鍵')` (preserving pinned row-22 title immunity when the normal board footer is active).
   - `common/bbs/aids.c` returns `0` immediately when `search.svc` has not indexed a brand-new post yet (`svc_idx == 0`). On `找不到這個文章代碼` for a recently published or fresh (`<= 5 min`) AID, `jumpToAid()` retries once and falls back to `$` + scanning up to 5 newest regular rows with strict `Q` AID verification.
   - `captureLatestPublishedMeta()` must wait for the cursor to actually arrive on the target regular row (never a single `waitForScreenUpdate` after multi-`k` movement past pinned `★` notices) before pressing `Q`.
   - **Test-change discipline**: Never weaken or flip an existing user-contract assertion (e.g., changing an auto-keep duplicate E2E test to expect `needs_kick_confirm`) to match a new change without confirming the behavior change with the user first. Every `src/bbs/` protocol fix must be verified against actual `ptt/pttbbs` C source/rows and locked with a permanent regression test simulating the exact multi-packet screen sequence.

### Typography, Theming & UI Rules
1. **Use `rem` (never hardcoded `text-[Npx]`)**: Android WebView applies OS font scaling automatically while iOS `WKWebView` does not. Keep `html { font-size: 16px }` for Android/Web and `html[data-platform="ios"] { font-size: var(--ios-root-font-size, 18.5px) }` (synced live with `UIFont.preferredFont(forTextStyle: .body)` in `AppBridgeViewController.swift`).
2. **WCAG AA/AAA Light Theme**: Always use `text-[var(--accent-fg)]` on solid `bg-[var(--accent)]` buttons (white in Light Mode, dark ink in Dark/OLED). Mark intentionally dark full-screen overlays (e.g., `ImageLightbox`) with `data-surface="dark"` so the `[data-theme="light"]` contrast remap in `src/index.css` does not alter them.
3. **Single Source of Truth for Settings Previews**: Whenever changing visual tokens, typography, or colors for articles, lists, or pushes (e.g., push author/body colors, read-title contrast, font sizes), share the exact helper/CSS classes between the live component and `SettingsPanel.tsx`'s live previews (such as `src/lib/pushColorClasses.ts`) and verify both with tests so Settings previews never drift out of sync.
4. **Unified 4-Tab Responsive Shell, iPhone Duo Native Support & Clean Chrome**:
   - One shared 4-tab navigation model (`熱門` | `看板` | `信箱` | `設定`) drives the Mobile Bottom Bar (`< md` candy-bar phones), the **iPhone Duo Shared Vertical Bar** (`ios/App/App/AppBridgeViewController.swift` bridges iOS 27.1+ `traitCollection.verticalBarEdge`, `UITraitCollection.systemTraitsAffectingVerticalBarEdge`, `view.reservedRegions(kind: .occlusion / .division)`, and `horizontalSizeClass` — guarded with `#if compiler(>=6.4)` and `#available(iOS 27.1, *)` so Xcode 26 CI continues compiling cleanly — into `src/lib/iosLayoutTraits.ts`, placing the 4-tab vertical rail directly inside Apple's 84pt trailing/leading column below `--ios-vbar-occ-bottom` on outer `466×678` & unfolded sideways `951×669`, and upgrading Regular-width upright `669×951` into compact 2-pane mode with `@container`-aware `QuickPushBar`), and the 72px (plus `pl-safe`) Left Navigation Rail (`>= md`, with brand home button & live account status indicator) paired with a unified **2-pane** layout (fluid master pane `w-[clamp(18.5rem,35vw,25rem)]` or compact `w-[clamp(16.75rem,40.5vw,19.5rem)]` shared identically by `BoardsPanel` and `ArticleList` + `flex-1` `ArticleReader`) across foldables, tablets, and desktops. `熱門` is a dedicated top-level tab (`HOT_ARTICLES_BOARD`); `看板` remains active across the boards list and drilled-in boards; `信箱` shows an unread badge dot (`mail-nav-dot`), and `設定` shows a conditional update dot (`settings-nav-dot`) only when an actionable app update is available (remaining visible while the floating `UpdateBanner` is snoozed; never add a permanent dot when up to date).
   - `MailPanel` and `SettingsPanel` render as single inline workspaces (`asModal={false}`) shared across phone, tablet, and desktop (no duplicate modal vs. tab instances).
   - Top-left icon in `ArticleList`: **no left icon** on the `熱門` feed, and a **`←` Back arrow** (`showBackButton={!isHotFeed}`) whenever drilled into a specific board (both mobile single-pane and `>= md` 2-pane).
   - Keep Article Reader chrome minimal: on desktop/tablet (`sm+`), top-right keeps 3 icons (Bookmark, Share, `⋯` More menu); on mobile (`< sm`), top-right keeps Bookmark and Share while the idle bottom bar merges the rounded `推文…` pill (keeping the `<textarea>` mounted for synchronous iOS focus) with 3 thumb actions (Refresh, Smart Jump when long, `⋯` More menu).
   - Do **not** re-introduce a raw BBS Terminal UI or a `跳樓層` input box.
   - Mobile segmented tabs support horizontal touch swipe (`src/hooks/useHorizontalSwipe.ts`, excluding left-edge `startX <= 28px`, scrollable children, and vertical scroll/PTR) on Hot Articles (`全站熱門 ⇄ 最愛熱門`) and Boards (`最愛 ⇄ 熱門 ⇄ 收藏 ⇄ 紀錄`); PTT favorites auto-sync seamlessly on login and pull-to-refresh (with two-way star add/remove and drag-reorder sync via `M`, no manual sync buttons).
   - Master brand icon (`public/favicon.svg`, synced to `site/favicon.svg`) is a flat 2D dark-canvas (`#090E1A`) folded-ribbon mark regenerated across Web/PWA, opaque 1024px iOS AppIcon, and Android adaptive + monochrome mipmaps via `npm run icons`.
   - Settings footer stays clean and minimal (`© 2026 cmwang.dev · GitHub` / `MinPtt · vX.Y.Z`) without internal architecture jargon.

### Self-Update Channels & Store Compliance (`src/lib/update/`, `src/components/Update/`)
- Control self-update at build time via `VITE_DISTRIBUTION_CHANNEL=sideload|playstore|appstore|web` (defaults to `sideload` on native builds, `web` on browser/PWA) or hard-disable with `VITE_ENABLE_SELF_UPDATE=false`.
- `playstore`, `appstore`, and `VITE_ENABLE_SELF_UPDATE=false` force `noopUpdateProvider` (zero network requests) and omit both `<UpdateBanner />` and the Settings「檢查更新」row for full store-policy compliance.
- Fully removable without touching store or BBS logic: delete `src/lib/update/` + `src/components/Update/` and remove the single `useAppUpdate()` + `<UpdateBanner />` / `appUpdate` prop wiring in `src/App.tsx`.

### Copywriting & Security
- **Never mention competing PTT clients** by name in `README*`, `site/`, `docs/`, `AGENTS.md`, AltStore/Obtainium metadata, UI strings, or code comments.
- **Never commit or print signing keystores, passwords, or user PTT credentials.** Android release signing uses GitHub Actions Secrets (`ANDROID_KEYSTORE_*`).

---

## 5. Release & Verification Checklist

Before tagging a release (`vX.Y.Z`):
1. Run `node scripts/sync-version.mjs X.Y.Z` (automatically syncs all 9 tracked version files: `package.json`, `package-lock.json`, `android/app/build.gradle`, `ios/App/App.xcodeproj/project.pbxproj`, `src/components/Settings/SettingsPanel.tsx`, `src/lib/update/config.ts`, `src/lib/analytics/config.ts`, `vite.config.ts`, and `scripts/build-site.mjs`).
2. Verify all offline checks pass (never run `npm run test:live` as part of routine release checks unless BBS protocol code changed):
   ```bash
   npm run version:check && npm run typecheck && npm run test && npm run build:mobile && npm run build
   ```
3. **Wiki & Docs Release Check**:
   - Before tagging, review whether the release changed user-facing features, installation/sideload steps, or core architecture/protocol flows.
   - Update `docs/wiki/*.md` (and publish via `npm run wiki:push`), `README*.md`, or `site/index.html` **only when substantive behavior changed** — **skip when no docs need updating** (do NOT force-edit docs on pure bugfix/patch releases).
   - **Never hardcode `vX.Y.Z` version stamps inside `docs/wiki/*.md` prose** (link to GitHub Releases instead) so wiki pages never drift out of sync across patch releases.
4. Visually inspect mobile `390×844` changes (Dark & Light themes) before shipping UI changes, and complete the Tier 0/1 device checks in `docs/manual-qa.md` against the latest Nightly build (keeping total live PTT logins minimal).
5. Push `main` and annotated tag `vX.Y.Z`; `.github/workflows/mobile.yml` runs the `verify` job (`version:check`, `typecheck`, `test`, and `npm run build`), builds signed APK + unsigned ARM64 IPA, and publishes the GitHub Release, which automatically triggers `.github/workflows/pages.yml` to update `https://cmwang.dev/minptt/`, `altstore-source.json`, and `obtainium-stable.json`.
