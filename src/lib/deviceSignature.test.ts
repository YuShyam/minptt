import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockNative = vi.hoisted(() => ({
  getNativeDeviceInfo: vi.fn(),
  isNativeApp: vi.fn(),
  getNativePlatform: vi.fn(),
}));

vi.mock('../native/pttNative', () => ({
  getNativeDeviceInfo: mockNative.getNativeDeviceInfo,
  isNativeApp: mockNative.isNativeApp,
  getNativePlatform: mockNative.getNativePlatform,
}));

import {
  DEFAULT_SIGNATURE_PREFIX,
  SIGNATURE_SEPARATOR,
  appendPostSignature,
  getCachedDeviceSignatureLine,
  resolveDeviceSignatureLine,
  resetDeviceSignatureCacheForTests,
} from './deviceSignature';

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function mockNavigator(props: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean };
}) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: props.userAgent ?? '',
      platform: props.platform ?? '',
      maxTouchPoints: props.maxTouchPoints ?? 0,
      ...(props.userAgentData ? { userAgentData: props.userAgentData } : {}),
    },
  });
}

describe('deviceSignature', () => {
  beforeEach(() => {
    resetDeviceSignatureCacheForTests();
    mockNative.getNativeDeviceInfo.mockReset();
    mockNative.isNativeApp.mockReset();
    mockNative.getNativePlatform.mockReset();
    mockNative.isNativeApp.mockReturnValue(false);
    mockNative.getNativePlatform.mockReturnValue('web');
    mockNative.getNativeDeviceInfo.mockResolvedValue(null);
  });

  afterEach(() => {
    resetDeviceSignatureCacheForTests();
    if (originalNavigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  });

  it('exports the expected classic PTT prefix and 5-dash separator', () => {
    expect(DEFAULT_SIGNATURE_PREFIX).toBe('Sent from MinPtt on my');
    expect(SIGNATURE_SEPARATOR).toBe('-----');
  });

  it('resolves exact native iOS model (iPhone 17 Pro Max) and caches the result', async () => {
    mockNative.isNativeApp.mockReturnValue(true);
    mockNative.getNativePlatform.mockReturnValue('ios');
    mockNative.getNativeDeviceInfo.mockResolvedValue({
      platform: 'ios',
      model: 'iPhone 17 Pro Max',
      machineId: 'iPhone18,2',
    });

    // Synchronous fallback before native bridge resolves
    expect(getCachedDeviceSignatureLine()).toBe('Sent from MinPtt on my iPhone');

    const [first, second] = await Promise.all([
      resolveDeviceSignatureLine(),
      resolveDeviceSignatureLine(),
    ]);
    expect(first).toBe('Sent from MinPtt on my iPhone 17 Pro Max');
    expect(second).toBe('Sent from MinPtt on my iPhone 17 Pro Max');
    expect(mockNative.getNativeDeviceInfo).toHaveBeenCalledTimes(1);

    // Subsequent sync and async calls hit the in-memory cache
    expect(getCachedDeviceSignatureLine()).toBe('Sent from MinPtt on my iPhone 17 Pro Max');
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on my iPhone 17 Pro Max');
    expect(mockNative.getNativeDeviceInfo).toHaveBeenCalledTimes(1);
  });

  it('resolves exact native Android model (Google Pixel 9 Pro XL)', async () => {
    mockNative.isNativeApp.mockReturnValue(true);
    mockNative.getNativePlatform.mockReturnValue('android');
    mockNative.getNativeDeviceInfo.mockResolvedValue({
      platform: 'android',
      model: 'Google Pixel 9 Pro XL',
      manufacturer: 'Google',
    });

    expect(getCachedDeviceSignatureLine()).toBe('Sent from MinPtt on my Android');
    const resolved = await resolveDeviceSignatureLine();
    expect(resolved).toBe('Sent from MinPtt on my Google Pixel 9 Pro XL');
    expect(getCachedDeviceSignatureLine()).toBe('Sent from MinPtt on my Google Pixel 9 Pro XL');
  });

  it('falls back cleanly when native getDeviceInfo fails or returns null', async () => {
    mockNative.isNativeApp.mockReturnValue(true);
    mockNative.getNativePlatform.mockReturnValue('ios');
    mockNative.getNativeDeviceInfo.mockRejectedValue(new Error('bridge unavailable'));
    mockNavigator({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' });

    const resolved = await resolveDeviceSignatureLine();
    expect(resolved).toBe('Sent from MinPtt on my iPad');
  });

  it('formats clean Web/PWA fallbacks across macOS, Windows, iPhone, iPad, Android, ChromeOS, Linux, and unknown', async () => {
    mockNavigator({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      userAgentData: { platform: 'macOS' },
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on macOS');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      userAgentData: { platform: 'Windows' },
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on Windows');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15',
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on iPhone');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on iPad');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro XL)',
      userAgentData: { platform: 'Android', mobile: true },
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on Android');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)',
      userAgentData: { platform: 'Chrome OS' },
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on ChromeOS');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: 'Linux x86_64',
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on Linux');

    resetDeviceSignatureCacheForTests();
    mockNavigator({
      userAgent: 'CustomBrowser/1.0',
    });
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt on Web');

    resetDeviceSignatureCacheForTests();
    mockNavigator({});
    expect(await resolveDeviceSignatureLine()).toBe('Sent from MinPtt');
  });

  describe('appendPostSignature', () => {
    const sampleSig = 'Sent from MinPtt on my iPhone 17 Pro Max';

    it('returns body untouched when disabled', () => {
      const body = '大家好，來分享一個開源 PTT App！\n';
      expect(appendPostSignature(body, { enabled: false, signatureLine: sampleSig })).toBe(body);
    });

    it('appends 5-dash separator and signature line cleanly, trimming trailing blank lines', () => {
      const body = '大家好，這是我用 MinPtt 發的第一篇文章！\n\n   \n';
      expect(appendPostSignature(body, { enabled: true, signatureLine: sampleSig })).toBe(
        `大家好，這是我用 MinPtt 發的第一篇文章！\n\n-----\n${sampleSig}`,
      );
    });

    it('uses cached device signature line when options.signatureLine is omitted', async () => {
      mockNative.isNativeApp.mockReturnValue(true);
      mockNative.getNativePlatform.mockReturnValue('ios');
      mockNative.getNativeDeviceInfo.mockResolvedValue({
        platform: 'ios',
        model: 'iPhone 17 Pro Max',
        machineId: 'iPhone18,2',
      });
      await resolveDeviceSignatureLine();

      expect(appendPostSignature('測試發文', { enabled: true })).toBe(
        '測試發文\n\n-----\nSent from MinPtt on my iPhone 17 Pro Max',
      );
    });

    it('is idempotent and does not append a duplicate signature line', () => {
      const once = appendPostSignature('發文內容', { enabled: true, signatureLine: sampleSig });
      const twice = appendPostSignature(once, { enabled: true, signatureLine: sampleSig });
      expect(twice).toBe(once);

      const manualExisting = '發文內容\n\n-----\nSent from MinPtt on macOS\n';
      expect(appendPostSignature(manualExisting, { enabled: true, signatureLine: sampleSig })).toBe(
        manualExisting,
      );
    });

    it('still appends when body only mentions MinPtt mid-sentence or quotes another user signature', () => {
      const promoBody = '這次改版新增了 Sent from MinPtt 裝置簽名檔功能，設定裡面可關！';
      expect(appendPostSignature(promoBody, { enabled: true, signatureLine: sampleSig })).toBe(
        `${promoBody}\n\n-----\n${sampleSig}`,
      );

      const replyBody = '※ 引述《tester》之銘言：\n: -----\n: Sent from MinPtt on my iPhone 16 Pro\n\n推一個，真的好用！';
      expect(appendPostSignature(replyBody, { enabled: true, signatureLine: sampleSig })).toBe(
        `${replyBody}\n\n-----\n${sampleSig}`,
      );
    });

    it('handles empty and whitespace-only bodies safely without fabricating a signature-only post', () => {
      expect(appendPostSignature('', { enabled: true, signatureLine: sampleSig })).toBe('');
      expect(appendPostSignature('   \n\t\n ', { enabled: true, signatureLine: sampleSig })).toBe(
        '   \n\t\n ',
      );
    });
  });
});
