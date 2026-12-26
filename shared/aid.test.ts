import { describe, expect, it } from 'vitest';
import {
  aidToArticleId,
  articleIdToAid,
  extractTitleParts,
  getBig5ByteLength,
  isValidArticleId,
  isValidBoardName,
  parseArticleJumpTarget,
  splitPushText,
} from './aid.js';

describe('PTT AID conversion', () => {
  it('round-trips standard M. article IDs accurately', () => {
    const id = 'M.1419434423.A.DF0';
    const aid = articleIdToAid(id);
    expect(aid).toBe('#1Kcjcttm');
    expect(aidToArticleId(aid!)).toBe(id);
  });

  it('round-trips recent timestamps and G. prefix', () => {
    const mId = 'M.1798289718.A.B98';
    const mAid = articleIdToAid(mId);
    expect(mAid).toMatch(/^#[0-9A-Za-z\-_]{8}$/);
    expect(aidToArticleId(mAid!)).toBe(mId);

    const gId = 'G.1700000000.A.00F';
    const gAid = articleIdToAid(gId);
    expect(gAid).toMatch(/^#[0-9A-Za-z\-_]{8}$/);
    expect(aidToArticleId(gAid!)).toBe(gId);
  });

  it('handles .html suffix and returns null for invalid IDs', () => {
    expect(articleIdToAid('M.1419434423.A.DF0.html')).toBe('#1Kcjcttm');
    expect(articleIdToAid('invalid')).toBeNull();
    expect(aidToArticleId('#short')).toBeNull();
  });
});

describe('Big5 push byte calculation and splitting', () => {
  it('counts ASCII as 1 byte and CJK as 2 bytes', () => {
    expect(getBig5ByteLength('abc 123')).toBe(7);
    expect(getBig5ByteLength('推一個')).toBe(6);
    expect(getBig5ByteLength('推PTT讚')).toBe(7);
  });

  it('splits long push comments without cutting characters', () => {
    const chunks = splitPushText('這是一段很長很長很長很長很長很長很長的測試推文內容喔喔喔', 20);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(getBig5ByteLength(c)).toBeLessThanOrEqual(20);
    }
    expect(chunks.join('')).toBe('這是一段很長很長很長很長很長很長很長的測試推文內容喔喔喔');
  });
});

describe('Title extraction & validators', () => {
  it('parses category, reply flag, and clean thread title', () => {
    expect(extractTitleParts('Re: [問卦] 有沒有 MinPtt 的八卦？')).toEqual({
      category: '問卦',
      cleanTitle: '[問卦] 有沒有 MinPtt 的八卦？',
      isReply: true,
    });
    expect(extractTitleParts('[情報] 免費好康')).toEqual({
      category: '情報',
      cleanTitle: '[情報] 免費好康',
      isReply: false,
    });
  });

  it('validates board names and article IDs strictly', () => {
    expect(isValidBoardName('Gossiping')).toBe(true);
    expect(isValidBoardName('C_Chat')).toBe(true);
    expect(isValidBoardName('../etc/passwd')).toBe(false);
    expect(isValidArticleId('M.1798289718.A.B98')).toBe(true);
    expect(isValidArticleId('M.1234.A.XYZ')).toBe(false);
  });
});

describe('Direct #AID and PTT URL jump parser', () => {
  it('parses full PTT web URLs', () => {
    expect(
      parseArticleJumpTarget('https://www.ptt.cc/bbs/Gossiping/M.1419434423.A.DF0.html'),
    ).toEqual({
      board: 'Gossiping',
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
  });

  it('parses #AID (Board), #AID Board, and Board #AID formats', () => {
    expect(parseArticleJumpTarget('#1Kcjcttm (Baseball)')).toEqual({
      board: 'Baseball',
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
    expect(parseArticleJumpTarget('#1Kcjcttm Stock')).toEqual({
      board: 'Stock',
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
    expect(parseArticleJumpTarget('C_Chat/#1Kcjcttm')).toEqual({
      board: 'C_Chat',
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
  });

  it('uses fallbackBoard for bare #AID and ignores __HOT__', () => {
    expect(parseArticleJumpTarget('#1Kcjcttm', 'Tech_Job')).toEqual({
      board: 'Tech_Job',
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
    expect(parseArticleJumpTarget('#1Kcjcttm', '__HOT__')).toEqual({
      board: null,
      articleId: 'M.1419434423.A.DF0',
      aid: '#1Kcjcttm',
    });
  });

  it('returns null for normal board names or search queries', () => {
    expect(parseArticleJumpTarget('Gossiping')).toBeNull();
    expect(parseArticleJumpTarget('recommend:50')).toBeNull();
  });
});
