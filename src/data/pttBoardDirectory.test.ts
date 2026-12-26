import { describe, expect, it } from 'vitest';
import type { BoardInfo } from '../../shared/types';
import { isValidBoardName } from '../../shared/aid';
import {
  getDirectoryBoard,
  PTT_BOARD_DIRECTORY,
  searchAllBoards,
} from './pttBoardDirectory';

const SAMPLE_HOT: BoardInfo[] = [
  { name: 'Gossiping', nuser: 4200, nuserRaw: '4200', className: '綜合', title: '[八卦] 即時討論' },
  { name: 'Stock', nuser: 2500, nuserRaw: '2500', className: '學術', title: '[股票] 板主徵選中' },
  { name: 'C_Chat', nuser: 3100, nuserRaw: '3100', className: '閒談', title: '[希洽] 動漫綜合' },
];

describe('PTT_BOARD_DIRECTORY & searchAllBoards', () => {
  it('contains 280+ unique, valid PTT boards with case-insensitive metadata lookup', () => {
    expect(PTT_BOARD_DIRECTORY.length).toBeGreaterThanOrEqual(280);
    const seen = new Set<string>();
    for (const b of PTT_BOARD_DIRECTORY) {
      expect(isValidBoardName(b.name), `invalid board name: ${b.name}`).toBe(true);
      const lower = b.name.toLowerCase();
      expect(seen.has(lower), `duplicate board in directory: ${b.name}`).toBe(false);
      seen.add(lower);
    }
    expect(getDirectoryBoard('ntucourse')?.name).toBe('NTUcourse');
    expect(getDirectoryBoard('soft_job')?.title).toContain('軟體');
  });

  it('finds non-favorite site boards even when searching from favorites', () => {
    const res = searchAllBoards('mac', SAMPLE_HOT, ['Gossiping', 'Stock']);
    expect(res.matchedFavorites).toHaveLength(0);
    const names = res.matchedSiteBoards.map((b) => b.name);
    expect(names).toContain('MAC');
    expect(names).toContain('MacShop');
    expect(res.hasExactMatch).toBe(true);
  });

  it('finds boards by Chinese title or category and prioritizes favorites separately', () => {
    const res = searchAllBoards('測試', SAMPLE_HOT, ['Gossiping']);
    expect(res.matchedSiteBoards.some((b) => b.name === 'Test')).toBe(true);

    const stockRes = searchAllBoards('股票', SAMPLE_HOT, ['Stock']);
    expect(stockRes.matchedFavorites.map((b) => b.name)).toEqual(['Stock']);
  });

  it('prefers live hotboards popularity metadata over static directory entries', () => {
    const res = searchAllBoards('gossip', SAMPLE_HOT, []);
    expect(res.matchedSiteBoards[0]?.name).toBe('Gossiping');
    expect(res.matchedSiteBoards[0]?.nuser).toBe(4200);
  });

  it('reports hasExactMatch=false for unlisted obscure boards and includes custom favorites', () => {
    const res = searchAllBoards('ObscureBoard99', SAMPLE_HOT, ['MyCustomBoard']);
    expect(res.hasExactMatch).toBe(false);
    expect(res.matchedFavorites).toHaveLength(0);
    expect(res.matchedSiteBoards).toHaveLength(0);

    const favRes = searchAllBoards('mycustomboard', SAMPLE_HOT, ['MyCustomBoard']);
    expect(favRes.hasExactMatch).toBe(true);
    expect(favRes.matchedFavorites[0]?.name).toBe('MyCustomBoard');
  });

  it('returns empty results for blank queries', () => {
    expect(searchAllBoards('   ', SAMPLE_HOT, ['Stock'])).toEqual({
      matchedFavorites: [],
      matchedSiteBoards: [],
      hasExactMatch: false,
    });
  });
});
