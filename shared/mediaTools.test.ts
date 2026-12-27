import { describe, expect, it } from 'vitest';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  DEFAULT_SHORTEN_MIN_LENGTH,
  extractShortenableUrls,
  inferImageMimeFromFilename,
  isSafeHttpsUrl,
  isShortenableUrl,
  isValidShortenTargetUrl,
  MAX_IMAGE_UPLOAD_BYTES,
  replaceUrlsInText,
  sanitizeUploadFilename,
} from './mediaTools.js';

describe('shared/mediaTools', () => {
  it('exports expected constants', () => {
    expect(ALLOWED_IMAGE_MIME_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
    ]);
    expect(MAX_IMAGE_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(DEFAULT_SHORTEN_MIN_LENGTH).toBe(28);
  });

  describe('isValidShortenTargetUrl & isShortenableUrl', () => {
    it('accepts long public http and https URLs', () => {
      const longHttps = 'https://www.example.com/articles/2026/very-long-slug?ref=ptt';
      const longHttp = 'http://news.example.org/2026/05/story-details-12345';
      expect(isValidShortenTargetUrl(longHttps)).toBe(true);
      expect(isValidShortenTargetUrl(longHttp)).toBe(true);
      expect(isShortenableUrl(longHttps)).toBe(true);
      expect(isShortenableUrl(longHttp)).toBe(true);
    });

    it('rejects non-http(s), credentials, control chars, localhost, .local, .internal, and private IPs', () => {
      const blocked = [
        '',
        '   ',
        'javascript:alert(1)',
        'data:text/html,<h1>hi</h1>',
        'ftp://files.example.com/a/very/long/path/archive.zip',
        'https://user:pass@example.com/very/long/secret/path/here',
        'https://example.com/bad\nline/very/long/path/12345',
        'http://localhost:3000/api/very/long/path/secret',
        'http://sub.localhost/very/long/path/secret/12345',
        'http://printer.local/status/very/long/path/12345',
        'http://api.internal/v1/very/long/path/12345',
        'http://intranet/very/long/path/1234567890',
        'http://127.0.0.1/very/long/path/1234567890',
        'http://10.0.0.1/very/long/path/1234567890',
        'http://172.16.0.5/very/long/path/1234567890',
        'http://192.168.1.10/very/long/path/1234567890',
        'http://169.254.169.254/latest/meta-data/iam/credentials',
        'http://100.64.0.1/very/long/path/1234567890',
        'http://[::1]/very/long/path/123456789012345',
        'http://[fc00::1]/very/long/path/123456789012345',
        'http://[fe80::1]/very/long/path/123456789012345',
        'http://[::ffff:127.0.0.1]/very/long/path/1234567890',
      ];
      for (const u of blocked) {
        expect(isValidShortenTargetUrl(u), u).toBe(false);
        expect(isShortenableUrl(u), u).toBe(false);
      }
    });

    it('skips already-short hosts and URLs at or below minLength', () => {
      const alreadyShort = [
        'https://is.gd/AbCdEfGhIjKlMnOpQrStUv',
        'https://v.gd/AbCdEfGhIjKlMnOpQrStUv',
        'https://tinyurl.com/very-long-custom-alias-name',
        'https://www.tinyurl.com/very-long-custom-alias-name',
        'https://bit.ly/very-long-custom-alias-name',
        'https://reurl.cc/very-long-custom-alias-name',
        'https://pse.is/very-long-custom-alias-name',
        'https://youtu.be/dQw4w9WgXcQ?si=very-long-tracking',
        'https://t.co/abcdefghijklmno1234567890',
        'https://ppt.cc/fAbCdExxxxxxxxxxxxxxxxxxxxx',
        'https://iili.io/3aBcDeF123456789012345.jpg',
      ];
      for (const u of alreadyShort) {
        expect(isValidShortenTargetUrl(u), u).toBe(true);
        expect(isShortenableUrl(u), u).toBe(false);
      }

      // Exactly 28 chars -> skipped at default minLength=28
      const len28 = 'https://example.com/12345678';
      expect(len28.length).toBe(28);
      expect(isShortenableUrl(len28)).toBe(false);
      expect(isShortenableUrl(len28, 20)).toBe(true);

      // 29 chars -> shortenable
      const len29 = 'https://example.com/123456789';
      expect(len29.length).toBe(29);
      expect(isShortenableUrl(len29)).toBe(true);
    });
  });

  describe('extractShortenableUrls', () => {
    it('extracts unique shortenable URLs, strips trailing punctuation, and preserves balanced parens', () => {
      const text = [
        '請看這篇 (https://www.example.com/news/2026/long-article?a=1&b=2).',
        '重複的 https://www.example.com/news/2026/long-article?a=1&b=2!!!',
        '維基 https://en.wikipedia.org/wiki/PTT_(bulletin_board_system)，很詳細！',
        '已經短的 https://is.gd/abc1234567890123456789 和 https://iili.io/abcdef123456789012345.jpg',
        '本機 http://127.0.0.1:8080/internal/very/long/path/ignored',
        '括號包著 [https://docs.example.org/guide/getting-started/install];',
        '太短 https://a.co/123',
      ].join('\n');

      expect(extractShortenableUrls(text)).toEqual([
        'https://www.example.com/news/2026/long-article?a=1&b=2',
        'https://en.wikipedia.org/wiki/PTT_(bulletin_board_system)',
        'https://docs.example.org/guide/getting-started/install',
      ]);
    });

    it('handles empty or URL-less text safely', () => {
      expect(extractShortenableUrls('')).toEqual([]);
      expect(extractShortenableUrls('純文字沒有網址')).toEqual([]);
    });
  });

  describe('replaceUrlsInText', () => {
    it('replaces exact URL matches without corrupting overlapping prefixes or neighboring punctuation', () => {
      const base = 'https://example.com/very/long/path';
      const extended = 'https://example.com/very/long/path/extra?x=1';
      const text = `先看 ${extended}，再看 (${base}). 還有重複 ${base}!`;

      const map = new Map<string, string>([[base, 'https://is.gd/aaa111']]);
      const result = replaceUrlsInText(text, map);

      expect(result).toBe(
        `先看 ${extended}，再看 (https://is.gd/aaa111). 還有重複 https://is.gd/aaa111!`,
      );
    });

    it('handles replacement strings containing $ characters safely', () => {
      const longUrl = 'https://example.com/items/123456789012345';
      const result = replaceUrlsInText(
        `link: ${longUrl}`,
        new Map([[longUrl, 'https://is.gd/a$&b']]),
      );
      expect(result).toBe('link: https://is.gd/a$&b');
    });
  });

  describe('isSafeHttpsUrl', () => {
    it('accepts public https:// URLs and rejects http, credentials, localhost, and private hosts', () => {
      expect(isSafeHttpsUrl('https://is.gd/AbCd12')).toBe(true);
      expect(isSafeHttpsUrl('https://iili.io/3aBcDeF.jpg')).toBe(true);
      expect(isSafeHttpsUrl('https://files.catbox.moe/sample.png')).toBe(true);

      const rejected = [
        '',
        'http://is.gd/AbCd12',
        'HTTPS://is.gd/AbCd12',
        'https://user:pass@is.gd/AbCd12',
        'https://user@is.gd/AbCd12',
        'https://localhost/abc',
        'https://sub.localhost/abc',
        'https://printer.local/abc',
        'https://metadata.internal/abc',
        'https://intranet/abc',
        'https://127.0.0.1/abc',
        'https://127.1/abc',
        'https://169.254.169.254/latest/meta-data/',
        'https://10.0.0.1/abc',
        'https://192.168.1.1/abc',
        'https://[::1]/abc',
        'https://is.gd/has space',
        'https://is.gd/bad\nline',
      ];
      for (const u of rejected) {
        expect(isSafeHttpsUrl(u), u).toBe(false);
      }
    });
  });

  describe('filename & MIME helpers', () => {
    it('sanitizes filenames and enforces matching extensions', () => {
      expect(sanitizeUploadFilename('../../secret/my photo (1).HEIC', 'image/jpeg')).toBe(
        'my_photo_1.jpg',
      );
      expect(sanitizeUploadFilename('中文照片.png', 'image/png')).toBe('upload.png');
      expect(sanitizeUploadFilename(undefined, 'image/webp')).toBe('upload.webp');
      expect(sanitizeUploadFilename('cat.gif', 'image/gif')).toBe('cat.gif');
    });

    it('infers MIME types from filename extensions', () => {
      expect(inferImageMimeFromFilename('IMG_001.JPG')).toBe('image/jpeg');
      expect(inferImageMimeFromFilename('a.jpeg')).toBe('image/jpeg');
      expect(inferImageMimeFromFilename('shot.png')).toBe('image/png');
      expect(inferImageMimeFromFilename('pic.webp')).toBe('image/webp');
      expect(inferImageMimeFromFilename('anim.gif')).toBe('image/gif');
      expect(inferImageMimeFromFilename('doc.pdf')).toBeNull();
    });
  });
});
