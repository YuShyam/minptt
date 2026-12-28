import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { verifyDemoAssets } from './build-site.mjs';
import { isValidSnapshotData } from './generate-demo-snapshot.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.md',
  '.json',
  '.java',
  '.swift',
  '.xml',
]);

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === 'dist-server' || entry === '_site') {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else if (TEXT_EXTENSIONS.has(extname(entry).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

describe('Native Capacitor bridge plugin registration contracts', () => {
  it('iOS SceneDelegate mounts AppBridgeViewController (not bare CAPBridgeViewController)', () => {
    const scene = readFileSync(join(root, 'ios/App/App/SceneDelegate.swift'), 'utf8');
    expect(scene).toContain('AppBridgeViewController()');
    expect(scene).not.toMatch(/rootViewController\s*=\s*CAPBridgeViewController\(\)/);
  });

  it('iOS AppDelegate disables Shake-to-Undo alerts and src/ avoids legacy document.execCommand', () => {
    const appDelegate = readFileSync(join(root, 'ios/App/App/AppDelegate.swift'), 'utf8');
    expect(appDelegate).toContain('application.applicationSupportsShakeToEdit = false');

    const srcFiles = walkFiles(join(root, 'src'));
    const execCommandOffenders = [];
    for (const file of srcFiles) {
      if (/\bexecCommand\s*\(/.test(readFileSync(file, 'utf8'))) {
        execCommandOffenders.push(file.slice(root.length + 1));
      }
    }
    expect(execCommandOffenders).toEqual([]);
  });

  it('iOS AppBridgeViewController registers PttNativePlugin, locks zoom/scroll, syncs Dynamic Type, and tracks keyboard inset', () => {
    const vc = readFileSync(join(root, 'ios/App/App/AppBridgeViewController.swift'), 'utf8');
    expect(vc).toContain('capacitorDidLoad()');
    expect(vc).toContain('registerPluginInstance(PttNativePlugin())');
    expect(vc).toContain('bouncesZoom = false');
    expect(vc).toContain('maximumZoomScale = 1.0');
    expect(vc).toContain('scrollView.isScrollEnabled = false');
    expect(vc).toContain('scrollView.bounces = false');
    expect(vc).toContain('scrollView.contentInsetAdjustmentBehavior = .never');
    expect(vc).toContain('scrollOffsetObservation');
    expect(vc).toContain('\\.contentOffset');
    expect(vc).toContain('keyboardWillChangeFrameNotification');
    expect(vc).toContain('keyboardWillHideNotification');
    expect(vc).toContain('--keyboard-height');
    expect(vc).toContain('data-keyboard-open');
    expect(vc).toContain('data-native-keyboard');
    expect(vc).toContain('preferredFont(forTextStyle: .body)');
    expect(vc).toContain('--ios-root-font-size');
  });

  it('index.css defines iOS comfortable root typography scale without altering Android default', () => {
    const css = readFileSync(join(root, 'src/index.css'), 'utf8');
    expect(css).toContain('html[data-platform="ios"]');
    expect(css).toContain('--ios-root-font-size');
  });

  it('index.html locks viewport scale for native app feel without accidental zoom-in', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toContain('maximum-scale=1.0');
    expect(html).toContain('user-scalable=no');
  });

  it('iOS PttNativePlugin conforms to CAPBridgedPlugin with full native method parity', () => {
    const plugin = readFileSync(join(root, 'ios/App/App/PttNativePlugin.swift'), 'utf8');
    expect(plugin).toContain('CAPBridgedPlugin');
    expect(plugin).toContain('jsName = "PttNative"');
    for (const method of [
      'httpGet',
      'fetchLinkPreview',
      'shortenUrl',
      'uploadImage',
      'saveCredentials',
      'loadCredentials',
      'clearCredentials',
      'listSavedAccounts',
      'openBrowser',
      'share',
      'getDeviceInfo',
      'wsConnect',
      'wsSend',
      'wsClose',
    ]) {
      expect(plugin).toContain(`name: "${method}"`);
    }
    expect(plugin).toContain('@objc public func fetchLinkPreview(');
    expect(plugin).toContain('@objc public func listSavedAccounts(');
    expect(plugin).toContain('"version": 2');
    expect(plugin).toContain('"activeUsername"');
    expect(plugin).toContain('call.getBool("deactivateOnly")');
    expect(plugin).toContain('SFSafariViewController');
    expect(plugin).toContain('kSecClassGenericPassword');
    expect(plugin).toContain('uname(&systemInfo)');
    expect(plugin).toContain('SIMULATOR_MODEL_IDENTIFIER');
    expect(plugin).toContain('"iPhone18,2": "iPhone 17 Pro Max"');
    expect(plugin).toContain('"iPhone18,1": "iPhone 17 Pro"');
    expect(plugin).toContain('"iPhone18,3": "iPhone 17"');
    expect(plugin).toContain('"iPhone18,4": "iPhone Air"');
    expect(plugin).toContain('cfg.timeoutIntervalForResource = 65');
    expect(plugin).toContain('result["lastModified"] = lastModified');
    expect(plugin).toContain('result["etag"] = etag');
  });

  it('Android PttNativePlugin implements full native method parity with Keystore & Custom Tabs', () => {
    const plugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    for (const method of [
      'public void httpGet',
      'public void fetchLinkPreview',
      'public void shortenUrl',
      'public void uploadImage',
      'public void saveCredentials',
      'public void loadCredentials',
      'public void clearCredentials',
      'public void listSavedAccounts',
      'public void openBrowser',
      'public void share',
      'public void getDeviceInfo',
      'public void wsConnect',
    ]) {
      expect(plugin).toContain(method);
    }
    expect(plugin).toContain('payload.put("version", 2)');
    expect(plugin).toContain('"activeUsername"');
    expect(plugin).toContain('call.getBoolean("deactivateOnly", false)');
    expect(plugin).toContain('AndroidKeyStore');
    expect(plugin).toContain('CustomTabsIntent');
    expect(plugin).toContain('Build.MANUFACTURER');
    expect(plugin).toContain('Build.MODEL');
    expect(plugin).toContain('out.put("lastModified", lastModified)');
    expect(plugin).toContain('out.put("etag", etag)');
    expect(plugin).toContain('Math.min(timeoutMs, 12000)');
  });

  it('Android MainActivity registers PttNativePlugin before super.onCreate', () => {
    const main = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/MainActivity.java'),
      'utf8',
    );
    const regIdx = main.indexOf('registerPlugin(PttNativePlugin.class)');
    const superIdx = main.indexOf('super.onCreate');
    expect(regIdx).toBeGreaterThan(-1);
    expect(superIdx).toBeGreaterThan(regIdx);
  });

  it('App.tsx handles Android backButton on a stable mount listener with double-back-to-exit guard', () => {
    const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
    expect(app).toContain("CapApp.addListener('backButton'");
    expect(app).toContain('EXIT_BACK_CONFIRM_WINDOW_MS = 2000');
    expect(app).toContain("EXIT_BACK_PROMPT_MESSAGE = '再返回一次即可退出'");
    const appWithoutLineComments = app.replace(/^\s*\/\/.*$/gm, '');
    const exitMatches = appWithoutLineComments.match(/CapApp\.exitApp\s*\(/g) ?? [];
    expect(exitMatches).toHaveLength(1);
  });

  it('enforces native redirect host allowlist, backup hardening, and safe WS/VC handling', () => {
    const androidPlugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    expect(androidPlugin).toContain('.followRedirects(false)');
    expect(androidPlugin).toContain('.followSslRedirects(false)');
    expect(androidPlugin).toContain('isAllowedHttpUrl(nextUrl)');
    expect(androidPlugin).toContain('KeyPermanentlyInvalidatedException');
    expect(androidPlugin).toContain('AEADBadTagException');
    expect(androidPlugin).toContain('httpCall.cancel();');
    expect(androidPlugin).toContain('boolean sent = socket.send(');
    // Android WebSocket connectionToken + activeSocket wiring contract
    const androidWsConnect = androidPlugin.slice(
      androidPlugin.indexOf('public void wsConnect('),
      androidPlugin.indexOf('public void wsSend('),
    );
    expect(androidWsConnect).toContain('synchronized (wsLock)');
    expect(androidWsConnect).toContain('oldSocket = activeSocket;');
    expect(androidWsConnect).toContain('token = ++connectionToken;');
    expect(androidWsConnect).toContain('activeSocket = ws;');
    expect(androidWsConnect).toContain('if (connectionToken != token || terminated[0]) return;');
    expect(androidWsConnect).toContain('notifyListeners("wsOpen"');
    expect(androidWsConnect).toContain('notifyListeners("wsMessage"');
    expect(androidWsConnect).toContain('notifyListeners("wsClose"');
    expect(androidWsConnect).toContain('notifyListeners("wsError"');
    const androidWsSend = androidPlugin.slice(
      androidPlugin.indexOf('public void wsSend('),
      androidPlugin.indexOf('public void wsClose('),
    );
    expect(androidWsSend).toContain('socket = activeSocket;');
    expect(androidWsSend).toContain('"NOT_CONNECTED"');
    expect(androidWsSend).toContain('"SEND_FAILED"');

    const manifest = readFileSync(
      join(root, 'android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('android:allowBackup="false"');

    const iosPlugin = readFileSync(join(root, 'ios/App/App/PttNativePlugin.swift'), 'utf8');
    expect(iosPlugin).toContain('willPerformHTTPRedirection');
    expect(iosPlugin).toContain('PttNativePlugin.isAllowedHttpUrl(targetUrl)');
    expect(iosPlugin).toContain('topMostViewController()');
    expect(iosPlugin).toContain('task.sendPing { [weak self] error in');
    // iOS WebSocket delegate proxy + wsOpen-before-receive + didCompleteWithError contract
    expect(iosPlugin).toContain('class PttWebSocketDelegateProxy: NSObject, URLSessionWebSocketDelegate');
    expect(iosPlugin).toContain('didOpenWithProtocol protocol: String?');
    expect(iosPlugin).toContain('didCloseWith closeCode: URLSessionWebSocketTask.CloseCode');
    expect(iosPlugin).toContain('didCompleteWithError error: Error?');
    expect(iosPlugin).toContain('owner?.handleWsDidOpen(webSocketTask: webSocketTask)');
    expect(iosPlugin).toContain('owner?.handleWsDidClose(webSocketTask: webSocketTask, closeCode: closeCode, reason: reason)');
    expect(iosPlugin).toContain('owner?.handleWsDidComplete(task: task, error: error)');
    const iosHandleOpen = iosPlugin.slice(
      iosPlugin.indexOf('fileprivate func handleWsDidOpen('),
      iosPlugin.indexOf('fileprivate func handleWsDidClose('),
    );
    const openNotifyIdx = iosHandleOpen.indexOf('self.notifyListeners("wsOpen"');
    const receiveLoopIdx = iosHandleOpen.indexOf('self.scheduleReceiveLoop(');
    expect(openNotifyIdx).toBeGreaterThan(-1);
    expect(receiveLoopIdx).toBeGreaterThan(openNotifyIdx);
    const iosWsSend = iosPlugin.slice(
      iosPlugin.indexOf('@objc public func wsSend('),
      iosPlugin.indexOf('@objc public func wsClose('),
    );
    expect(iosWsSend).toContain('let task = self.wsTask');
    expect(iosWsSend).toContain('"NOT_CONNECTED"');
    expect(iosWsSend).toContain('"SEND_FAILED"');
    const iosTeardown = iosPlugin.slice(
      iosPlugin.indexOf('private func teardownSocketLocked()'),
      iosPlugin.indexOf('private func startPingTimerLocked('),
    );
    expect(iosTeardown).toContain('connectionToken += 1');

    const iosVc = readFileSync(join(root, 'ios/App/App/AppBridgeViewController.swift'), 'utf8');
    expect(iosVc).toContain('if (!document.documentElement)');
    expect(iosVc).toContain('installDynamicTypeUserScript()');
  });

  it('enforces SSRF-safe fetchLinkPreview contracts on iOS & Android while keeping httpGet locked to www.ptt.cc', () => {
    const iosPlugin = readFileSync(join(root, 'ios/App/App/PttNativePlugin.swift'), 'utf8');
    // httpGet remains strictly locked to https://www.ptt.cc
    expect(iosPlugin).toContain('url.scheme?.lowercased() == "https" && url.host?.lowercased() == "www.ptt.cc"');
    const iosHttpGet = iosPlugin.slice(
      iosPlugin.indexOf('@objc public func httpGet('),
      iosPlugin.indexOf('@objc public func fetchLinkPreview('),
    );
    expect(iosHttpGet).toContain('isAllowedHttpUrl(url)');
    expect(iosHttpGet).toContain('Only https://www.ptt.cc URLs are permitted');

    // iOS fetchLinkPreview SSRF + DNS + redirect + Content-Type + bounded stream contracts
    expect(iosPlugin).toContain('getaddrinfo(');
    expect(iosPlugin).toContain('freeaddrinfo(');
    expect(iosPlugin).toContain('isBlockedIPv4(');
    expect(iosPlugin).toContain('isBlockedIPv6(');
    expect(iosPlugin).toContain('validateLinkPreviewUrlAndDns(');
    expect(iosPlugin).toContain('class LinkPreviewSessionDelegate: NSObject, URLSessionDataDelegate');
    expect(iosPlugin).toContain('cfg.httpCookieAcceptPolicy = .never');
    expect(iosPlugin).toContain('cfg.urlCache = nil');
    expect(iosPlugin).toContain('UNSUPPORTED_CONTENT_TYPE');
    expect(iosPlugin).toContain('isDirectImageContentType(');
    expect(iosPlugin).toContain('hasClosingHeadTag(');

    const androidPlugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    // httpGet remains strictly locked to https://www.ptt.cc
    expect(androidPlugin).toContain('"https".equalsIgnoreCase(url.scheme())');
    expect(androidPlugin).toContain('"www.ptt.cc".equalsIgnoreCase(url.host())');
    const androidHttpGet = androidPlugin.slice(
      androidPlugin.indexOf('public void httpGet('),
      androidPlugin.indexOf('public void fetchLinkPreview('),
    );
    expect(androidHttpGet).toContain('isAllowedHttpUrl(url)');
    expect(androidHttpGet).toContain('Only https://www.ptt.cc URLs are permitted');

    // Android fetchLinkPreview SSRF + custom Dns + CookieJar.NO_COOKIES + manual redirect + bounded stream contracts
    expect(androidPlugin).toContain('CookieJar.NO_COOKIES');
    expect(androidPlugin).toContain('SAFE_PREVIEW_DNS');
    expect(androidPlugin).toContain('isBlockedInetAddress(');
    expect(androidPlugin).toContain('isBlockedIPv4Bytes(');
    expect(androidPlugin).toContain('isNumericIpLiteral(');
    expect(androidPlugin).toContain('isAllowedLinkPreviewUrl(');
    expect(androidPlugin).toContain('LINK_PREVIEW_MAX_REDIRECTS = 4');
    expect(androidPlugin).toContain('UNSUPPORTED_CONTENT_TYPE');
    expect(androidPlugin).toContain('isDirectImageContentType(');
    expect(androidPlugin).toContain('containsClosingHeadTag(');
  });

  it('enforces shortenUrl & uploadImage allowlist contracts on iOS & Android while keeping httpGet locked to www.ptt.cc', () => {
    const iosPlugin = readFileSync(join(root, 'ios/App/App/PttNativePlugin.swift'), 'utf8');
    expect(iosPlugin).toContain('name: "shortenUrl"');
    expect(iosPlugin).toContain('name: "uploadImage"');
    expect(iosPlugin).toContain('@objc public func shortenUrl(');
    expect(iosPlugin).toContain('@objc public func uploadImage(');
    expect(iosPlugin).toContain('isAllowedLinkPreviewUrlSyntax(parsedUrl)');
    expect(iosPlugin).toContain('isBlockedIpLiteral(');
    expect(iosPlugin).toContain('inet_aton(');
    expect(iosPlugin).toContain('Self.isAllowedLinkPreviewUrlSyntax(url)');
    expect(iosPlugin).toContain('!Self.isBlockedIpLiteral(host)');
    expect(iosPlugin).toContain('https://is.gd/create.php?format=json&url=');
    expect(iosPlugin).toContain('https://tinyurl.com/api-create.php?url=');
    expect(iosPlugin).toContain('https://freeimage.host/api/1/upload');
    expect(iosPlugin).toContain('https://catbox.moe/user/api.php');
    expect(iosPlugin).toContain('maxImageUploadBytes = 10 * 1024 * 1024');
    expect(iosPlugin).toContain('"image/jpeg": "jpg"');
    expect(iosPlugin).toContain('"image/png": "png"');
    expect(iosPlugin).toContain('"image/webp": "webp"');
    expect(iosPlugin).toContain('"image/gif": "gif"');
    // httpGet remains strictly locked to www.ptt.cc
    const iosHttpGet = iosPlugin.slice(
      iosPlugin.indexOf('@objc public func httpGet('),
      iosPlugin.indexOf('@objc public func fetchLinkPreview('),
    );
    expect(iosHttpGet).toContain('isAllowedHttpUrl(url)');

    const androidPlugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    expect(androidPlugin).toContain('public void shortenUrl(PluginCall call)');
    expect(androidPlugin).toContain('public void uploadImage(PluginCall call)');
    expect(androidPlugin).toContain('MEDIA_SHORTEN_CLIENT');
    expect(androidPlugin).toContain('MEDIA_UPLOAD_CLIENT');
    expect(androidPlugin).toContain('MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024');
    expect(androidPlugin).toContain('https://is.gd/create.php');
    expect(androidPlugin).toContain('https://tinyurl.com/api-create.php');
    expect(androidPlugin).toContain('https://freeimage.host/api/1/upload');
    expect(androidPlugin).toContain('https://catbox.moe/user/api.php');
    expect(androidPlugin).toContain('MultipartBody.Builder()');
    expect(androidPlugin).toContain('isAllowedLinkPreviewUrl(parsedTarget)');
    expect(androidPlugin).toContain('return isAllowedLinkPreviewUrl(parsed);');
    // httpGet remains strictly locked to www.ptt.cc
    const androidHttpGet = androidPlugin.slice(
      androidPlugin.indexOf('public void httpGet('),
      androidPlugin.indexOf('public void fetchLinkPreview('),
    );
    expect(androidHttpGet).toContain('isAllowedHttpUrl(url)');

    const serverIndex = readFileSync(join(root, 'server/index.ts'), 'utf8');
    expect(serverIndex).toContain("allowMethods: ['GET', 'POST', 'OPTIONS']");
    expect(serverIndex).toContain("'/api/tools/shorten-url'");
    expect(serverIndex).toContain("'/api/tools/upload-image'");
    expect(serverIndex).toContain('bodyLimit(');

    // Native upload cancellation & timeout alignment contracts (API-4)
    expect(iosPlugin).toContain('name: "cancelUpload"');
    expect(iosPlugin).toContain('@objc public func cancelUpload(');
    expect(iosPlugin).toContain('cfg.timeoutIntervalForResource = 20');
    expect(iosPlugin).toContain('UPLOAD_CANCELLED');
    expect(androidPlugin).toContain('public void cancelUpload(PluginCall call)');
    expect(androidPlugin).toContain('UPLOAD_CANCELLED');
    expect(androidPlugin).toContain('cancelAllActiveUploads()');

    // Native clipboard write contract (RDR-2; avoids legacy editing commands forbidden above)
    expect(iosPlugin).toContain('name: "copyToClipboard"');
    expect(iosPlugin).toContain('@objc public func copyToClipboard(');
    expect(iosPlugin).toContain('UIPasteboard.general.string');
    expect(androidPlugin).toContain('public void copyToClipboard(PluginCall call)');
    expect(androidPlugin).toContain('ClipboardManager');

    // iOS Info.plist camera usage description contract (NAT-1)
    const infoPlist = readFileSync(join(root, 'ios/App/App/Info.plist'), 'utf8');
    expect(infoPlist).toContain('<key>NSCameraUsageDescription</key>');
    expect(infoPlist).toContain('允許 MinPtt 使用相機拍攝照片，以便插入文章或推文。');
    expect(infoPlist).toContain('<key>NSPhotoLibraryUsageDescription</key>');
    expect(infoPlist).toContain('<key>ITSAppUsesNonExemptEncryption</key>');
    expect(infoPlist).toContain('<false/>');
    expect(infoPlist).toContain('<key>CFBundleLocalizations</key>');
    expect(infoPlist).toContain('<string>zh-Hant</string>');

    // iOS App Store PrivacyInfo.xcprivacy, ExportOptions & Xcode project contracts
    const privacyManifestPath = join(root, 'ios/App/App/PrivacyInfo.xcprivacy');
    expect(existsSync(privacyManifestPath)).toBe(true);
    const privacyManifest = readFileSync(privacyManifestPath, 'utf8');
    expect(privacyManifest).toContain('<key>NSPrivacyTracking</key>');
    expect(privacyManifest).toContain('<false/>');
    expect(privacyManifest).toContain('<key>NSPrivacyCollectedDataTypes</key>');
    expect(privacyManifest).toContain('<key>NSPrivacyAccessedAPITypes</key>');

    const pbxproj = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    expect(pbxproj).toContain('PrivacyInfo.xcprivacy in Resources');
    expect(pbxproj).toContain('TARGETED_DEVICE_FAMILY = 1;');
    expect(pbxproj).not.toContain('CODE_SIGN_IDENTITY = "iPhone Developer";');
    expect(pbxproj).toContain('"zh-Hant"');

    const exportOptionsPath = join(root, 'ios/App/ExportOptions.AppStore.plist');
    expect(existsSync(exportOptionsPath)).toBe(true);
    const exportOptions = readFileSync(exportOptionsPath, 'utf8');
    expect(exportOptions).toContain('<string>app-store-connect</string>');
    expect(exportOptions).toContain('<key>uploadSymbols</key>');

    // Bilingual App Store legal & support web pages
    for (const rel of ['site/privacy.html', 'site/terms.html', 'site/support.html', 'docs/ios-appstore.md']) {
      expect(existsSync(join(root, rel)), `missing ${rel}`).toBe(true);
    }

    // Demo snapshot partial-failure guard & verification contract (NAT-2)
    const demoGen = readFileSync(join(root, 'scripts/generate-demo-snapshot.mjs'), 'utf8');
    expect(demoGen).toContain('if (!isValidSnapshotData({ hotBoards, hotArticles, boards, articles }))');
  });

  it('enforces WebSocket relay Origin validation, maxPayload limit, session cap, and non-wildcard CORS', () => {
    const wsRelay = readFileSync(join(root, 'server/wsRelay.ts'), 'utf8');
    expect(wsRelay).toContain('isAllowedWsOrigin');
    expect(wsRelay).toContain('ALLOWED_ORIGINS');
    expect(wsRelay).toMatch(/maxPayload:\s*(?:MAX_WS_PAYLOAD|256 \* 1024)/);
    expect(wsRelay).toContain('256 * 1024');
    expect(wsRelay).toContain('MAX_CONCURRENT_SESSIONS = 20');
    expect(wsRelay).toContain('404');
    expect(wsRelay).toContain('socket.destroy()');

    const serverIndex = readFileSync(join(root, 'server/index.ts'), 'utf8');
    expect(serverIndex).not.toMatch(/origin:\s*['"]\*['"]/);
    expect(serverIndex).toContain('CORS_ORIGIN');
    expect(serverIndex).toContain('cachedIndexHtml');
  });

  it('contains zero hardcoded pixel font sizes (text-[Npx]) in UI source files', () => {
    const uiFiles = [...walkFiles(join(root, 'src')), join(root, 'index.html')];
    const pixelFontRe = /text-\[\d+(?:\.\d+)?px\]/;
    const offenders = [];
    for (const file of uiFiles) {
      const content = readFileSync(file, 'utf8');
      if (pixelFontRe.test(content)) {
        offenders.push(file.slice(root.length + 1));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('contains zero mentions of competing PTT clients across code, docs, and site', () => {
    const forbiddenRe = new RegExp(
      '\\b(?:' + ['j', 'be', 'mo', 'pi'].map((p) => `${p}ptt`).join('|') + ')\\b',
      'i',
    );
    const scanFiles = [
      ...walkFiles(join(root, 'src')),
      ...walkFiles(join(root, 'server')),
      ...walkFiles(join(root, 'shared')),
      ...walkFiles(join(root, 'site')),
      ...walkFiles(join(root, 'docs')),
      ...walkFiles(join(root, 'scripts')),
      join(root, 'index.html'),
    ];
    for (const entry of readdirSync(root)) {
      if (/^README/i.test(entry) && entry.endsWith('.md')) {
        scanFiles.push(join(root, entry));
      }
    }
    const demoSnapshotPath = join(root, 'site', 'demo-snapshot.json');
    const offenders = [];
    for (const file of scanFiles) {
      if (!existsSync(file) || file === demoSnapshotPath) continue;
      const content = readFileSync(file, 'utf8');
      if (forbiddenRe.test(content)) {
        offenders.push(file.slice(root.length + 1));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('rejects hollow/partial demo snapshots in both isValidSnapshotData and verifyDemoAssets (NAT-2)', () => {
    const full = {
      hotBoards: [{ name: 'NBA' }],
      hotArticles: { articles: [] },
      boards: { nba: { board: 'NBA', articles: [] } },
      articles: { 'nba:M.1.A.1': { id: 'M.1.A.1' } },
    };
    expect(isValidSnapshotData(full)).toBe(true);
    expect(isValidSnapshotData({ ...full, hotBoards: [] })).toBe(false);
    expect(isValidSnapshotData({ ...full, boards: {} })).toBe(false);
    expect(isValidSnapshotData({ ...full, articles: {} })).toBe(false);

    const tmpDir = mkdtempSync(join(tmpdir(), 'minptt-demo-verify-'));
    try {
      writeFileSync(join(tmpDir, 'index.html'), '<script src="/minptt/demo/app.js"></script>', 'utf8');
      writeFileSync(join(tmpDir, 'app.js'), 'console.log(1);', 'utf8');

      for (const hollow of [
        { hotBoards: [], boards: {}, articles: {} },
        { hotBoards: [{ name: 'NBA' }], boards: {}, articles: {} },
        { hotBoards: [{ name: 'NBA' }], boards: { nba: {} }, articles: {} },
      ]) {
        writeFileSync(join(tmpDir, 'demo-snapshot.json'), JSON.stringify(hollow), 'utf8');
        expect(() => verifyDemoAssets(tmpDir, '/minptt/demo/', 'Test demo', true)).toThrow(
          'failed schema validation',
        );
      }

      writeFileSync(join(tmpDir, 'demo-snapshot.json'), JSON.stringify(full), 'utf8');
      expect(() => verifyDemoAssets(tmpDir, '/minptt/demo/', 'Test demo', true)).not.toThrow();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
