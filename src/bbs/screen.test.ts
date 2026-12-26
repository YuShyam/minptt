import { describe, expect, it } from 'vitest';
import { AnsiScreen } from './screen.js';

describe('AnsiScreen 24x80 emulator', () => {
  it('handles cursor positioning, SGR colors, and full-width CJK alignment', () => {
    const screen = new AnsiScreen();
    screen.feed('\x1b[2J\x1b[1;1H\x1b[1;33m【主功能表】\x1b[0m');
    expect(screen.getLineText(0)).toBe('【主功能表】');

    const rows = screen.getRows();
    expect(rows[0][0].char).toBe('【');
    expect(rows[0][0].width).toBe(2);
    expect(rows[0][0].fg).toBe(3);
    expect(rows[0][0].bold).toBe(true);
    expect(rows[0][1].width).toBe(0);
    // 6 wide chars = 12 columns
    expect(screen.getCursor()).toEqual({ row: 0, col: 12 });
  });

  it('handles erase line (CSI K) and scrolling cleanly', () => {
    const screen = new AnsiScreen();
    screen.feed('ABCDEFGH\x1b[1;4H\x1b[K');
    expect(screen.getLineText(0)).toBe('ABC');

    screen.reset();
    for (let i = 1; i <= 26; i++) {
      screen.feed(`Line ${i}${i < 26 ? '\r\n' : ''}`);
    }
    expect(screen.getLineText(0)).toBe('Line 3');
    expect(screen.getLineText(23)).toBe('Line 26');
  });
});
