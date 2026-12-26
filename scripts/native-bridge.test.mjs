import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('Native Capacitor bridge plugin registration contracts', () => {
  it('iOS SceneDelegate mounts AppBridgeViewController (not bare CAPBridgeViewController)', () => {
    const scene = readFileSync(join(root, 'ios/App/App/SceneDelegate.swift'), 'utf8');
    expect(scene).toContain('AppBridgeViewController()');
    expect(scene).not.toMatch(/rootViewController\s*=\s*CAPBridgeViewController\(\)/);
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
      'wsConnect',
      'wsSend',
      'wsClose',
    ]) {
      expect(plugin).toContain(`name: "${method}"`);
    }
    expect(plugin).toContain('SFSafariViewController');
    expect(plugin).toContain('kSecClassGenericPassword');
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
      'public void wsConnect',
    ]) {
      expect(plugin).toContain(method);
    }
    expect(plugin).toContain('AndroidKeyStore');
    expect(plugin).toContain('CustomTabsIntent');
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
});
