import { describe, expect, it } from 'vitest';
import {
  classifyUrl,
  getImageFallbackCandidates,
  upgradeKnownHttpsImageUrl,
} from './pttParserCore';

describe('upgradeKnownHttpsImageUrl', () => {
  it('upgrades http:// to https:// for known HTTPS-capable image hosts', () => {
    const hosts = [
      'i.imgur.com',
      'imgur.com',
      'www.imgur.com',
      'm.imgur.com',
      'i.meee.com.tw',
      'meee.com.tw',
      'www.meee.com.tw',
      'pbs.twimg.com',
      'iili.io',
      'files.catbox.moe',
      'i.redd.it',
      'preview.redd.it',
      'i.ibb.co',
      'i.postimg.cc',
      'upload.cc',
      'i.ytimg.com',
      'cdn.discordapp.com',
      'media.discordapp.net',
      'duk.tw',
      'www.duk.tw',
    ];
    for (const host of hosts) {
      expect(upgradeKnownHttpsImageUrl(`http://${host}/abc.jpg`)).toBe(
        `https://${host}/abc.jpg`,
      );
    }
    expect(upgradeKnownHttpsImageUrl('HTTP://I.IMGUR.COM/TN8U8Dq.jpg')).toBe(
      'https://i.imgur.com/TN8U8Dq.jpg',
    );
  });

  it('leaves unknown hosts, already-https URLs, custom ports, and invalid strings untouched', () => {
    expect(upgradeKnownHttpsImageUrl('http://example.com/pic.jpg')).toBe(
      'http://example.com/pic.jpg',
    );
    expect(upgradeKnownHttpsImageUrl('https://i.imgur.com/TN8U8Dq.jpg')).toBe(
      'https://i.imgur.com/TN8U8Dq.jpg',
    );
    expect(upgradeKnownHttpsImageUrl('http://i.imgur.com:8080/TN8U8Dq.jpg')).toBe(
      'http://i.imgur.com:8080/TN8U8Dq.jpg',
    );
    expect(upgradeKnownHttpsImageUrl('not-a-url')).toBe('not-a-url');
  });
});

describe('classifyUrl image normalization & Taiwan PTT hosts', () => {
  it('upgrades http://i.imgur.com direct links to https while preserving originalUrl', () => {
    expect(classifyUrl('http://i.imgur.com/TN8U8Dq.jpg')).toEqual({
      type: 'image',
      url: 'https://i.imgur.com/TN8U8Dq.jpg',
      originalUrl: 'http://i.imgur.com/TN8U8Dq.jpg',
    });
    expect(classifyUrl('http://i.meee.com.tw/IMHwvIP.jpg')).toEqual({
      type: 'image',
      url: 'https://i.meee.com.tw/IMHwvIP.jpg',
      originalUrl: 'http://i.meee.com.tw/IMHwvIP.jpg',
    });
    expect(classifyUrl('http://duk.tw/k9wan9.jpg')).toEqual({
      type: 'image',
      url: 'https://duk.tw/k9wan9.jpg',
      originalUrl: 'http://duk.tw/k9wan9.jpg',
    });
  });

  it('normalizes apex imgur direct links and .gifv links to i.imgur.com', () => {
    expect(classifyUrl('https://imgur.com/TN8U8Dq.png')).toEqual({
      type: 'image',
      url: 'https://i.imgur.com/TN8U8Dq.png',
      originalUrl: 'https://imgur.com/TN8U8Dq.png',
    });
    expect(classifyUrl('http://m.imgur.com/TN8U8Dq.JPEG')).toEqual({
      type: 'image',
      url: 'https://i.imgur.com/TN8U8Dq.jpeg',
      originalUrl: 'http://m.imgur.com/TN8U8Dq.JPEG',
    });
    expect(classifyUrl('https://i.imgur.com/abc.gifv')).toEqual({
      type: 'image',
      url: 'https://i.imgur.com/abc.gif',
      originalUrl: 'https://i.imgur.com/abc.gifv',
    });
    expect(classifyUrl('http://i.imgur.com/abc123.gifv')).toEqual({
      type: 'image',
      url: 'https://i.imgur.com/abc123.gif',
      originalUrl: 'http://i.imgur.com/abc123.gifv',
    });
  });

  it('recognizes meee.com.tw/<id>, meee.com.tw/<id>.ext, and duk.tw/<id> while excluding reserved site paths', () => {
    expect(classifyUrl('https://meee.com.tw/IMHwvIP')).toEqual({
      type: 'image',
      url: 'https://i.meee.com.tw/IMHwvIP.jpg',
      originalUrl: 'https://meee.com.tw/IMHwvIP',
    });
    expect(classifyUrl('https://www.meee.com.tw/IMHwvIP/')).toEqual({
      type: 'image',
      url: 'https://i.meee.com.tw/IMHwvIP.jpg',
      originalUrl: 'https://www.meee.com.tw/IMHwvIP/',
    });
    expect(classifyUrl('http://meee.com.tw/IMHwvIP.png')).toEqual({
      type: 'image',
      url: 'https://i.meee.com.tw/IMHwvIP.png',
      originalUrl: 'http://meee.com.tw/IMHwvIP.png',
    });
    expect(classifyUrl('https://duk.tw/k9wan9')).toEqual({
      type: 'image',
      url: 'https://duk.tw/k9wan9.jpg',
      originalUrl: 'https://duk.tw/k9wan9',
    });
    expect(classifyUrl('http://www.duk.tw/ab12/')).toEqual({
      type: 'image',
      url: 'https://duk.tw/ab12.jpg',
      originalUrl: 'http://www.duk.tw/ab12/',
    });

    const reserved = [
      'about',
      'terms',
      'privacy',
      'upload',
      'login',
      'register',
      'signin',
      'albums',
      'gallery',
      'api',
      'static',
      'assets',
      'search',
      'explore',
      'faq',
      'contact',
      'report',
    ];
    for (const path of reserved) {
      expect(classifyUrl(`https://meee.com.tw/${path}`), `meee /${path}`).toEqual({
        type: 'link',
        url: `https://meee.com.tw/${path}`,
        label: `https://meee.com.tw/${path}`,
      });
      expect(classifyUrl(`https://duk.tw/${path}`), `duk /${path}`).toEqual({
        type: 'link',
        url: `https://duk.tw/${path}`,
        label: `https://duk.tw/${path}`,
      });
      expect(classifyUrl(`https://imgur.com/${path}`), `imgur /${path}`).toEqual({
        type: 'link',
        url: `https://imgur.com/${path}`,
        label: `https://imgur.com/${path}`,
      });
    }
  });
});

describe('getImageFallbackCandidates', () => {
  it('tries https:// first then falls back to http:// for unknown HTTP image URLs', () => {
    expect(getImageFallbackCandidates('http://example.com/pic.jpg')).toEqual([
      'https://example.com/pic.jpg',
      'http://example.com/pic.jpg',
    ]);
  });

  it('appends .png, .webp, .gif candidates for extensionless meee.com.tw and duk.tw links (bounded to 4)', () => {
    const meee = getImageFallbackCandidates(
      'https://i.meee.com.tw/IMHwvIP.jpg',
      'https://meee.com.tw/IMHwvIP',
    );
    expect(meee).toEqual([
      'https://i.meee.com.tw/IMHwvIP.jpg',
      'https://i.meee.com.tw/IMHwvIP.png',
      'https://i.meee.com.tw/IMHwvIP.webp',
      'https://i.meee.com.tw/IMHwvIP.gif',
    ]);

    const duk = getImageFallbackCandidates(
      'https://duk.tw/k9wan9.jpg',
      'https://duk.tw/k9wan9',
    );
    expect(duk).toEqual([
      'https://duk.tw/k9wan9.jpg',
      'https://duk.tw/k9wan9.png',
      'https://duk.tw/k9wan9.webp',
      'https://duk.tw/k9wan9.gif',
    ]);

    // Explicit extension on meee.com.tw does NOT probe extra extensions
    expect(
      getImageFallbackCandidates(
        'https://i.meee.com.tw/IMHwvIP.png',
        'https://meee.com.tw/IMHwvIP.png',
      ),
    ).toEqual(['https://i.meee.com.tw/IMHwvIP.png']);
  });

  it('never produces non-http(s) schemes and returns empty array for unsafe or invalid URLs', () => {
    expect(getImageFallbackCandidates('javascript:alert(1)')).toEqual([]);
    expect(getImageFallbackCandidates('data:image/png;base64,AAAA')).toEqual([]);
    expect(getImageFallbackCandidates('file:///etc/passwd')).toEqual([]);
    expect(getImageFallbackCandidates('')).toEqual([]);
    expect(getImageFallbackCandidates('not-a-url')).toEqual([]);
  });
});
