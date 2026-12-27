import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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

  it('iOS AppBridgeViewController registers PttNativePlugin, locks zoom, and syncs Dynamic Type', () => {
    const vc = readFileSync(join(root, 'ios/App/App/AppBridgeViewController.swift'), 'utf8');
    expect(vc).toContain('capacitorDidLoad()');
    expect(vc).toContain('registerPluginInstance(PttNativePlugin())');
    expect(vc).toContain('bouncesZoom = false');
    expect(vc).toContain('maximumZoomScale = 1.0');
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
      'saveCredentials',
      'loadCredentials',
      'clearCredentials',
      'openBrowser',
      'share',
      'getDeviceInfo',
      'wsConnect',
      'wsSend',
      'wsClose',
    ]) {
      expect(plugin).toContain(`name: "${method}"`);
    }
    expect(plugin).toContain('SFSafariViewController');
    expect(plugin).toContain('kSecClassGenericPassword');
    expect(plugin).toContain('uname(&systemInfo)');
    expect(plugin).toContain('SIMULATOR_MODEL_IDENTIFIER');
    expect(plugin).toContain('"iPhone18,2": "iPhone 17 Pro Max"');
    expect(plugin).toContain('"iPhone18,1": "iPhone 17 Pro"');
    expect(plugin).toContain('"iPhone18,3": "iPhone 17"');
    expect(plugin).toContain('"iPhone18,4": "iPhone Air"');
  });

  it('Android PttNativePlugin implements full native method parity with Keystore & Custom Tabs', () => {
    const plugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    for (const method of [
      'public void httpGet',
      'public void saveCredentials',
      'public void loadCredentials',
      'public void clearCredentials',
      'public void openBrowser',
      'public void share',
      'public void getDeviceInfo',
      'public void wsConnect',
    ]) {
      expect(plugin).toContain(method);
    }
    expect(plugin).toContain('AndroidKeyStore');
    expect(plugin).toContain('CustomTabsIntent');
    expect(plugin).toContain('Build.MANUFACTURER');
    expect(plugin).toContain('Build.MODEL');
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

  it('App.tsx handles Android backButton on a stable mount listener and never exits the app', () => {
    const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
    expect(app).toContain("CapApp.addListener('backButton'");
    expect(app).not.toContain('exitApp(');
  });

  it('enforces native redirect host allowlist, backup hardening, and safe WS/VC handling', () => {
    const androidPlugin = readFileSync(
      join(root, 'android/app/src/main/java/dev/cmwang/minptt/PttNativePlugin.java'),
      'utf8',
    );
    expect(androidPlugin).toContain('.followRedirects(false)');
    expect(androidPlugin).toContain('.followSslRedirects(false)');
    expect(androidPlugin).toContain('isAllowedHttpUrl(nextUrl.toString())');
    expect(androidPlugin).toContain('KeyPermanentlyInvalidatedException');
    expect(androidPlugin).toContain('AEADBadTagException');
    expect(androidPlugin).toContain('httpCall.cancel();');
    expect(androidPlugin).toContain('boolean sent = socket.send(');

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

    const iosVc = readFileSync(join(root, 'ios/App/App/AppBridgeViewController.swift'), 'utf8');
    expect(iosVc).toContain('if (!document.documentElement)');
    expect(iosVc).toContain('installDynamicTypeUserScript()');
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
});
