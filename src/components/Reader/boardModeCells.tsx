import React from 'react';

export type BoardCharKind = 'ascii' | 'svg' | 'wide' | 'zero';

/**
 * Stroke / geometry constants inside the normalized `0..20 × 0..20` SVG viewBox.
 * Every SVG renders with `width: 2ch; height: 1.25em; preserveAspectRatio="none"`
 * so edges at `0` and `20` connect across adjacent columns and stacked rows with
 * zero horizontal or vertical seams.
 */
const CENTER = 10;
const LIGHT_W = 1.8;
const LIGHT_HALF = LIGHT_W / 2; // 0.9 -> 9.1..10.9
const HEAVY_W = 3.6;
const HEAVY_HALF = HEAVY_W / 2; // 1.8 -> 8.2..11.8
const DOUBLE_W = 1.35;
const DOUBLE_HALF = DOUBLE_W / 2; // 0.675
const DOUBLE_C1 = 7.4; // 6.725..8.075
const DOUBLE_C2 = 12.6; // 11.925..13.275

const LIGHT_LO = CENTER - LIGHT_HALF;
const LIGHT_HI = CENTER + LIGHT_HALF;
const DBL1_LO = DOUBLE_C1 - DOUBLE_HALF;
const DBL1_HI = DOUBLE_C1 + DOUBLE_HALF;
const DBL2_LO = DOUBLE_C2 - DOUBLE_HALF;
const DBL2_HI = DOUBLE_C2 + DOUBLE_HALF;

/**
 * Orthogonal box-drawing arms encoded as `[up, right, down, left]`:
 *   0 = none, 1 = light, 2 = heavy, 3 = double
 */
const BOX_ARMS: Readonly<Record<number, string>> = {
  // Basic lines U+2500..U+2503
  0x2500: '0101', // ─
  0x2501: '0202', // ━
  0x2502: '1010', // │
  0x2503: '2020', // ┃

  // Corners U+250C..U+251B
  0x250c: '0110', // ┌
  0x250d: '0210', // ┍
  0x250e: '0120', // ┎
  0x250f: '0220', // ┏
  0x2510: '0011', // ┐
  0x2511: '0012', // ┑
  0x2512: '0021', // ┒
  0x2513: '0022', // ┓
  0x2514: '1100', // └
  0x2515: '1200', // ┕
  0x2516: '2100', // ┖
  0x2517: '2200', // ┗
  0x2518: '1001', // ┘
  0x2519: '1002', // ┙
  0x251a: '2001', // ┚
  0x251b: '2002', // ┛

  // Vertical-and-right T-junctions U+251C..U+2523
  0x251c: '1110', // ├
  0x251d: '1210', // ┝
  0x251e: '2110', // ┞
  0x251f: '1120', // ┟
  0x2520: '2120', // ┠
  0x2521: '2210', // ┡
  0x2522: '1220', // ┢
  0x2523: '2220', // ┣

  // Vertical-and-left T-junctions U+2524..U+252B
  0x2524: '1011', // ┤
  0x2525: '1012', // ┥
  0x2526: '2011', // ┦
  0x2527: '1021', // ┧
  0x2528: '2021', // ┨
  0x2529: '2012', // ┩
  0x252a: '1022', // ┪
  0x252b: '2022', // ┫

  // Down-and-horizontal T-junctions U+252C..U+2533
  0x252c: '0111', // ┬
  0x252d: '0112', // ┭
  0x252e: '0211', // ┮
  0x252f: '0212', // ┯
  0x2530: '0121', // ┰
  0x2531: '0122', // ┱
  0x2532: '0221', // ┲
  0x2533: '0222', // ┳

  // Up-and-horizontal T-junctions U+2534..U+253B
  0x2534: '1101', // ┴
  0x2535: '1102', // ┵
  0x2536: '1201', // ┶
  0x2537: '1202', // ┷
  0x2538: '2101', // ┸
  0x2539: '2102', // ┹
  0x253a: '2201', // ┺
  0x253b: '2202', // ┻

  // Cross junctions U+253C..U+254B
  0x253c: '1111', // ┼
  0x253d: '1112', // ┽
  0x253e: '1211', // ┾
  0x253f: '1212', // ┿
  0x2540: '2111', // ╀
  0x2541: '1121', // ╁
  0x2542: '2121', // ╂
  0x2543: '2112', // ╃
  0x2544: '2211', // ╄
  0x2545: '1122', // ╅
  0x2546: '1221', // ╆
  0x2547: '2212', // ╇
  0x2548: '1222', // ╈
  0x2549: '2122', // ╉
  0x254a: '2221', // ╊
  0x254b: '2222', // ╋

  // Double and mixed single/double lines U+2550..U+256C
  0x2550: '0303', // ═
  0x2551: '3030', // ║
  0x2552: '0310', // ╒
  0x2553: '0130', // ╓
  0x2554: '0330', // ╔
  0x2555: '0013', // ╕
  0x2556: '0031', // ╖
  0x2557: '0033', // ╗
  0x2558: '1300', // ╘
  0x2559: '3100', // ╙
  0x255a: '3300', // ╚
  0x255b: '1003', // ╛
  0x255c: '3001', // ╜
  0x255d: '3003', // ╝
  0x255e: '1310', // ╞
  0x255f: '3130', // ╟
  0x2560: '3330', // ╠
  0x2561: '1013', // ╡
  0x2562: '3031', // ╢
  0x2563: '3033', // ╣
  0x2564: '0313', // ╤
  0x2565: '0131', // ╥
  0x2566: '0333', // ╦
  0x2567: '1303', // ╧
  0x2568: '3101', // ╨
  0x2569: '3303', // ╩
  0x256a: '1313', // ╪
  0x256b: '3131', // ╫
  0x256c: '3333', // ╬

  // Half lines & mixed single-axis lines U+2574..U+257F
  0x2574: '0001', // ╴
  0x2575: '1000', // ╵
  0x2576: '0100', // ╶
  0x2577: '0010', // ╷
  0x2578: '0002', // ╸
  0x2579: '2000', // ╹
  0x257a: '0200', // ╺
  0x257b: '0020', // ╻
  0x257c: '0201', // ╼
  0x257d: '1020', // ╽
  0x257e: '0102', // ╾
  0x257f: '2010', // ╿
};

/** Dashed box-drawing descriptors: [axis, count, heavy] */
const DASHED_BOX: Readonly<Record<number, readonly ['h' | 'v', 2 | 3 | 4, boolean]>> = {
  0x2504: ['h', 3, false], // ┄
  0x2505: ['h', 3, true], // ┅
  0x2506: ['v', 3, false], // ┆
  0x2507: ['v', 3, true], // ┇
  0x2508: ['h', 4, false], // ┈
  0x2509: ['h', 4, true], // ┉
  0x250a: ['v', 4, false], // ┊
  0x250b: ['v', 4, true], // ┋
  0x254c: ['h', 2, false], // ╌
  0x254d: ['h', 2, true], // ╍
  0x254e: ['v', 2, false], // ╎
  0x254f: ['v', 2, true], // ╏
};

/** Quadrant bitmasks for U+2596..U+259F: bit 0=TL, 1=TR, 2=BL, 3=BR */
const QUADRANT_MASK: Readonly<Record<number, number>> = {
  0x2596: 0b0100, // ▖
  0x2597: 0b1000, // ▗
  0x2598: 0b0001, // ▘
  0x2599: 0b1101, // ▙
  0x259a: 0b1001, // ▚
  0x259b: 0b0111, // ▛
  0x259c: 0b1011, // ▜
  0x259d: 0b0010, // ▝
  0x259e: 0b0110, // ▞
  0x259f: 0b1110, // ▟
};

interface SvgRectDef {
  x: number;
  y: number;
  w: number;
  h: number;
  opacity?: number;
}

/**
 * True for characters rendered as exact `2ch × line-height` vector SVG cells:
 * - Unicode Box Drawing (`U+2500..U+257F`)
 * - Unicode Block Elements (`U+2580..U+259F`)
 * - Geometric corner triangles used heavily in PTT ANSI art (`◢◣◤◥`, `U+25E2..U+25E5`)
 */
export function isBoardSvgCodePoint(cp: number): boolean {
  return (
    (cp >= 0x2500 && cp <= 0x259f) ||
    (cp >= 0x25e2 && cp <= 0x25e5)
  );
}

/**
 * True for zero-width combining marks, joiners, and variation selectors so they
 * never consume a `2ch` box.
 */
export function isZeroWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

/**
 * True for non-SVG characters that occupy 2 ASCII columns (`2ch`) in PTT Big5:
 * - CJK ideographs, radicals, symbols, Hiragana, Katakana, Bopomofo, Hangul
 * - Fullwidth ASCII & punctuation (`U+FF00..U+FF60`, `U+FFE0..U+FFE6`)
 * - Big5 East Asian Ambiguous symbols & punctuation (`★☆●○◎◆◇■□▲△▼▽→←↑↓※—–…·±×÷°§①②ⅠⅡαβ` etc.)
 * - Emoji pictographs (`U+1F300..U+1FAFF`, `U+2600..U+27BF`)
 *
 * Plain ASCII (`0x20..0x7E`), halfwidth Katakana (`U+FF61..U+FFDC`), and accented
 * Latin letters (`é`, `ö`, `ć`) return false and stay `1ch`.
 */
export function isBoardWideCodePoint(cp: number): boolean {
  if (cp <= 0x7f || isBoardSvgCodePoint(cp) || isZeroWidthCodePoint(cp)) {
    return false;
  }

  // Big5 Latin-1 punctuation/math symbols (excluding NBSP U+00A0 & accented Latin letters)
  if (
    cp === 0x00a7 || // §
    cp === 0x00a8 || // ¨
    cp === 0x00a9 || // ©
    cp === 0x00ae || // ®
    cp === 0x00af || // ¯
    cp === 0x00b0 || // °
    cp === 0x00b1 || // ±
    cp === 0x00b4 || // ´
    cp === 0x00b6 || // ¶
    cp === 0x00b7 || // ·
    cp === 0x00d7 || // ×
    cp === 0x00f7 // ÷
  ) {
    return true;
  }

  // Bopomofo spacing tone marks in Big5 (ˇˉˊˋ˙)
  if (
    cp === 0x02c7 ||
    cp === 0x02c9 ||
    cp === 0x02ca ||
    cp === 0x02cb ||
    cp === 0x02d9
  ) {
    return true;
  }

  // Greek & Cyrillic (2-byte in Big5 / Big5-UAO)
  if ((cp >= 0x0391 && cp <= 0x03c9) || (cp >= 0x0400 && cp <= 0x045f)) {
    return true;
  }

  // Hangul Jamo
  if (cp >= 0x1100 && cp <= 0x115f) return true;

  // Big5 General Punctuation: dashes, curly quotes, ellipsis, reference mark ※, bullets
  if (cp >= 0x2010 && cp <= 0x203f) return true;

  // Letterlike symbols (℃ ℉ № ™), Roman numerals, Arrows, Math Operators, Misc Technical
  if (cp >= 0x2100 && cp <= 0x23ff) return true;

  // Enclosed alphanumerics ①②③ (U+2460..U+24FF)
  if (cp >= 0x2460 && cp <= 0x24ff) return true;

  // Geometric shapes (■□▲△▼▽◆◇○●◎), Misc Symbols (★☆♠♥♦♣), Dingbats
  if (cp >= 0x25a0 && cp <= 0x27bf) return true;

  // CJK Radicals, Ideographic Description, CJK Symbols & Punctuation (incl. U+3000),
  // Hiragana, Katakana, Bopomofo, Enclosed CJK, CJK Unified Ideographs Ext A & Main
  if (cp >= 0x2e80 && cp <= 0xa4cf) return true;

  // Hangul Syllables
  if (cp >= 0xac00 && cp <= 0xd7a3) return true;

  // CJK Compatibility Ideographs
  if (cp >= 0xf900 && cp <= 0xfaff) return true;

  // Vertical forms & CJK Compatibility / Small Form Variants
  if ((cp >= 0xfe10 && cp <= 0xfe19) || (cp >= 0xfe30 && cp <= 0xfe6f)) {
    return true;
  }

  // Fullwidth ASCII & punctuation, Fullwidth currency/symbols
  if ((cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)) {
    return true;
  }

  // Emoji & Supplemental Symbols, CJK Extensions B..H
  if (
    (cp >= 0x1f000 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3ffff)
  ) {
    return true;
  }

  return false;
}

function isRegionalIndicatorCodePoint(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isSkinToneModifierCodePoint(cp: number): boolean {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

const graphemeSegmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function segmentGraphemesFallback(text: string): string[] {
  const clusters: string[] = [];
  let prevRegionalRun = 0;

  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (clusters.length === 0) {
      clusters.push(ch);
      prevRegionalRun = isRegionalIndicatorCodePoint(cp) ? 1 : 0;
      continue;
    }

    const prev = clusters[clusters.length - 1];
    if (
      prev.endsWith('\u200d') ||
      cp === 0x200d ||
      cp === 0x20e3 ||
      isZeroWidthCodePoint(cp) ||
      isSkinToneModifierCodePoint(cp)
    ) {
      clusters[clusters.length - 1] = prev + ch;
      continue;
    }

    if (isRegionalIndicatorCodePoint(cp)) {
      if (prevRegionalRun % 2 === 1) {
        clusters[clusters.length - 1] = prev + ch;
        prevRegionalRun += 1;
      } else {
        clusters.push(ch);
        prevRegionalRun = 1;
      }
      continue;
    }

    clusters.push(ch);
    prevRegionalRun = 0;
  }

  return clusters;
}

/**
 * Segment text into user-perceived grapheme clusters using `Intl.Segmenter`
 * with a safe combining/VS/ZWJ/skin-tone/flag fallback so emoji and combining
 * marks are never detached across Board Mode cell spans.
 */
export function segmentBoardGraphemes(text: string): string[] {
  if (!text) return [];
  if (graphemeSegmenter) {
    const out: string[] = [];
    for (const seg of graphemeSegmenter.segment(text)) {
      out.push(seg.segment);
    }
    return out;
  }
  return segmentGraphemesFallback(text);
}

/**
 * Classify a single Unicode character or grapheme cluster for PTT 80-column Board Mode rendering.
 */
export function classifyBoardChar(ch: string): BoardCharKind {
  const cp = ch.codePointAt(0) ?? 0;
  const firstLen = cp > 0xffff ? 2 : 1;
  if (ch.length === firstLen) {
    if (isZeroWidthCodePoint(cp)) return 'zero';
    if (isBoardSvgCodePoint(cp)) return 'svg';
    if (isBoardWideCodePoint(cp)) return 'wide';
    return 'ascii';
  }

  // Multi-codepoint grapheme cluster (ZWJ emoji, flags, skin-tone modifiers, VS16/keycap, or combining marks)
  let hasEmojiClusterSignal = false;
  for (const part of ch) {
    const pcp = part.codePointAt(0) ?? 0;
    if (
      pcp === 0x200d ||
      pcp === 0xfe0f ||
      pcp === 0x20e3 ||
      isSkinToneModifierCodePoint(pcp) ||
      isRegionalIndicatorCodePoint(pcp)
    ) {
      hasEmojiClusterSignal = true;
      break;
    }
  }
  if (hasEmojiClusterSignal) return 'wide';
  if (isZeroWidthCodePoint(cp)) return 'zero';
  if (isBoardSvgCodePoint(cp)) return 'svg';
  if (isBoardWideCodePoint(cp)) return 'wide';
  return 'ascii';
}

/**
 * Compute exact Big5 column width (1 per ASCII/halfwidth, 2 per SVG/wide, 0 per zero-width).
 */
export function measureBoardModeColumns(text: string): number {
  let cols = 0;
  for (const grapheme of segmentBoardGraphemes(text)) {
    const kind = classifyBoardChar(grapheme);
    if (kind === 'svg' || kind === 'wide') cols += 2;
    else if (kind === 'ascii') cols += 1;
  }
  return cols;
}

function buildLightHeavyRects(
  u: number,
  r: number,
  d: number,
  l: number,
): SvgRectDef[] {
  const rects: SvgRectDef[] = [];
  const half = (s: number) => (s === 2 ? HEAVY_HALF : s === 1 ? LIGHT_HALF : 0);
  const w = (s: number) => (s === 2 ? HEAVY_W : s === 1 ? LIGHT_W : 0);

  const maxH = Math.max(half(l), half(r));
  const maxV = Math.max(half(u), half(d));

  // Coalesce full straight lines cleanly into single rects when both opposite arms share weight
  if (l > 0 && l === r) {
    rects.push({ x: 0, y: CENTER - half(l), w: 20, h: w(l) });
  } else {
    if (l > 0) {
      const end = CENTER + Math.max(half(l), maxV);
      rects.push({ x: 0, y: CENTER - half(l), w: end, h: w(l) });
    }
    if (r > 0) {
      const start = CENTER - Math.max(half(r), maxV);
      rects.push({ x: start, y: CENTER - half(r), w: 20 - start, h: w(r) });
    }
  }

  if (u > 0 && u === d) {
    rects.push({ x: CENTER - half(u), y: 0, w: w(u), h: 20 });
  } else {
    if (u > 0) {
      const end = CENTER + Math.max(half(u), maxH);
      rects.push({ x: CENTER - half(u), y: 0, w: w(u), h: end });
    }
    if (d > 0) {
      const start = CENTER - Math.max(half(d), maxH);
      rects.push({ x: CENTER - half(d), y: start, w: w(d), h: 20 - start });
    }
  }

  return rects;
}

function buildDoubleRects(
  u: number,
  r: number,
  d: number,
  l: number,
): SvgRectDef[] {
  const rects: SvgRectDef[] = [];
  const hasDoubleH = l === 3 || r === 3;
  const hasDoubleV = u === 3 || d === 3;

  // Case 1: Horizontal double + vertical single (╒╕╘╛╞╡╤╧╪)
  if (hasDoubleH && !hasDoubleV) {
    const x1 = l === 3 ? 0 : LIGHT_LO;
    const x2 = r === 3 ? 20 : LIGHT_HI;
    rects.push({ x: x1, y: DBL1_LO, w: x2 - x1, h: DOUBLE_W });
    rects.push({ x: x1, y: DBL2_LO, w: x2 - x1, h: DOUBLE_W });

    if (u === 1 && d === 1) {
      rects.push({ x: LIGHT_LO, y: 0, w: LIGHT_W, h: 20 });
    } else if (u === 1) {
      const yEnd = l === 3 && r === 3 ? DBL1_HI : DBL2_HI;
      rects.push({ x: LIGHT_LO, y: 0, w: LIGHT_W, h: yEnd });
    } else if (d === 1) {
      const yStart = l === 3 && r === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: LIGHT_LO, y: yStart, w: LIGHT_W, h: 20 - yStart });
    }
    return rects;
  }

  // Case 2: Vertical double + horizontal single (╓╖╙╜╟╢╥╨╫)
  if (hasDoubleV && !hasDoubleH) {
    const y1 = u === 3 ? 0 : LIGHT_LO;
    const y2 = d === 3 ? 20 : LIGHT_HI;
    rects.push({ x: DBL1_LO, y: y1, w: DOUBLE_W, h: y2 - y1 });
    rects.push({ x: DBL2_LO, y: y1, w: DOUBLE_W, h: y2 - y1 });

    if (l === 1 && r === 1) {
      rects.push({ x: 0, y: LIGHT_LO, w: 20, h: LIGHT_W });
    } else if (l === 1) {
      const xEnd = u === 3 && d === 3 ? DBL1_HI : DBL2_HI;
      rects.push({ x: 0, y: LIGHT_LO, w: xEnd, h: LIGHT_W });
    } else if (r === 1) {
      const xStart = u === 3 && d === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: xStart, y: LIGHT_LO, w: 20 - xStart, h: LIGHT_W });
    }
    return rects;
  }

  // Case 3: Pure double lines & junctions (═║╔╗╚╝╠╣╦╩╬)
  if (u === 3) {
    const leftEnd = l === 3 ? DBL1_HI : d === 3 ? 20 : DBL2_HI;
    const rightEnd = r === 3 ? DBL1_HI : d === 3 ? 20 : DBL2_HI;
    rects.push({ x: DBL1_LO, y: 0, w: DOUBLE_W, h: leftEnd });
    rects.push({ x: DBL2_LO, y: 0, w: DOUBLE_W, h: rightEnd });
  }
  if (d === 3) {
    if (!(u === 3 && l === 0)) {
      const leftStart = l === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: DBL1_LO, y: leftStart, w: DOUBLE_W, h: 20 - leftStart });
    }
    if (!(u === 3 && r === 0)) {
      const rightStart = r === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: DBL2_LO, y: rightStart, w: DOUBLE_W, h: 20 - rightStart });
    }
  }
  if (l === 3) {
    const topEnd = u === 3 ? DBL1_HI : r === 3 ? 20 : DBL2_HI;
    const botEnd = d === 3 ? DBL1_HI : r === 3 ? 20 : DBL2_HI;
    rects.push({ x: 0, y: DBL1_LO, w: topEnd, h: DOUBLE_W });
    rects.push({ x: 0, y: DBL2_LO, w: botEnd, h: DOUBLE_W });
  }
  if (r === 3) {
    if (!(l === 3 && u === 0)) {
      const topStart = u === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: topStart, y: DBL1_LO, w: 20 - topStart, h: DOUBLE_W });
    }
    if (!(l === 3 && d === 0)) {
      const botStart = d === 3 ? DBL2_LO : DBL1_LO;
      rects.push({ x: botStart, y: DBL2_LO, w: 20 - botStart, h: DOUBLE_W });
    }
  }

  return rects;
}

function buildDashedRects(
  axis: 'h' | 'v',
  count: 2 | 3 | 4,
  heavy: boolean,
): SvgRectDef[] {
  const thickness = heavy ? HEAVY_W : LIGHT_W;
  const offset = CENTER - thickness / 2;
  const step = 20 / count;
  const segLen = step * 0.62;
  const pad = (step - segLen) / 2;
  const rects: SvgRectDef[] = [];
  for (let i = 0; i < count; i++) {
    const pos = i * step + pad;
    if (axis === 'h') {
      rects.push({ x: pos, y: offset, w: segLen, h: thickness });
    } else {
      rects.push({ x: offset, y: pos, w: thickness, h: segLen });
    }
  }
  return rects;
}

function buildBlockRects(cp: number): SvgRectDef[] | null {
  // Upper half block ▀
  if (cp === 0x2580) return [{ x: 0, y: 0, w: 20, h: 10 }];

  // Lower fractional blocks ▁..▇ (1/8..7/8) & Full block █ (8/8)
  if (cp >= 0x2581 && cp <= 0x2588) {
    const eighths = cp - 0x2580; // 1..8
    const h = eighths * 2.5;
    return [{ x: 0, y: 20 - h, w: 20, h }];
  }

  // Left fractional blocks ▉..▏ (7/8..1/8)
  if (cp >= 0x2589 && cp <= 0x258f) {
    const eighths = 0x2590 - cp; // 7..1
    return [{ x: 0, y: 0, w: eighths * 2.5, h: 20 }];
  }

  // Right half block ▐
  if (cp === 0x2590) return [{ x: 10, y: 0, w: 10, h: 20 }];

  // Shade blocks ░ ▒ ▓
  if (cp === 0x2591) return [{ x: 0, y: 0, w: 20, h: 20, opacity: 0.25 }];
  if (cp === 0x2592) return [{ x: 0, y: 0, w: 20, h: 20, opacity: 0.5 }];
  if (cp === 0x2593) return [{ x: 0, y: 0, w: 20, h: 20, opacity: 0.75 }];

  // Upper 1/8 ▔ & Right 1/8 ▕
  if (cp === 0x2594) return [{ x: 0, y: 0, w: 20, h: 2.5 }];
  if (cp === 0x2595) return [{ x: 17.5, y: 0, w: 2.5, h: 20 }];

  // Quadrant blocks ▖..▟
  const mask = QUADRANT_MASK[cp];
  if (mask !== undefined) {
    const rects: SvgRectDef[] = [];
    if (mask & 0b0001) rects.push({ x: 0, y: 0, w: 10, h: 10 });
    if (mask & 0b0010) rects.push({ x: 10, y: 0, w: 10, h: 10 });
    if (mask & 0b0100) rects.push({ x: 0, y: 10, w: 10, h: 10 });
    if (mask & 0b1000) rects.push({ x: 10, y: 10, w: 10, h: 10 });
    return rects;
  }

  return null;
}

/**
 * Exposed purely for unit testing exact box/block geometry without DOM layout.
 */
export function getBoardSvgRects(ch: string): SvgRectDef[] | null {
  const cp = ch.codePointAt(0) ?? 0;

  const arms = BOX_ARMS[cp];
  if (arms) {
    const u = Number(arms[0]);
    const r = Number(arms[1]);
    const d = Number(arms[2]);
    const l = Number(arms[3]);
    return u === 3 || r === 3 || d === 3 || l === 3
      ? buildDoubleRects(u, r, d, l)
      : buildLightHeavyRects(u, r, d, l);
  }

  const dashed = DASHED_BOX[cp];
  if (dashed) {
    return buildDashedRects(dashed[0], dashed[1], dashed[2]);
  }

  return buildBlockRects(cp);
}

const ROUNDED_PATHS: Readonly<Record<number, string>> = {
  0x256d: 'M 10 20 L 10 16 A 6 6 0 0 1 16 10 L 20 10', // ╭
  0x256e: 'M 0 10 L 4 10 A 6 6 0 0 1 10 16 L 10 20', // ╮
  0x256f: 'M 0 10 L 4 10 A 6 6 0 0 0 10 4 L 10 0', // ╯
  0x2570: 'M 10 0 L 10 4 A 6 6 0 0 0 16 10 L 20 10', // ╰
};

const TRIANGLE_POINTS: Readonly<Record<number, string>> = {
  0x25e2: '20,0 20,20 0,20', // ◢ lower-right
  0x25e3: '0,0 20,20 0,20', // ◣ lower-left
  0x25e4: '0,0 20,0 0,20', // ◤ upper-left
  0x25e5: '0,0 20,0 20,20', // ◥ upper-right
};

function renderSvgGlyphBody(cp: number, ch: string): React.ReactNode {
  const tri = TRIANGLE_POINTS[cp];
  if (tri) {
    return <polygon points={tri} fill="currentColor" />;
  }

  const arcPath = ROUNDED_PATHS[cp];
  if (arcPath) {
    return (
      <path
        d={arcPath}
        fill="none"
        stroke="currentColor"
        strokeWidth={LIGHT_W}
        strokeLinecap="butt"
      />
    );
  }

  // Diagonals ╱ ╲ ╳
  if (cp === 0x2571) {
    return (
      <line
        x1={20}
        y1={0}
        x2={0}
        y2={20}
        stroke="currentColor"
        strokeWidth={LIGHT_W}
      />
    );
  }
  if (cp === 0x2572) {
    return (
      <line
        x1={0}
        y1={0}
        x2={20}
        y2={20}
        stroke="currentColor"
        strokeWidth={LIGHT_W}
      />
    );
  }
  if (cp === 0x2573) {
    return (
      <>
        <line
          x1={20}
          y1={0}
          x2={0}
          y2={20}
          stroke="currentColor"
          strokeWidth={LIGHT_W}
        />
        <line
          x1={0}
          y1={0}
          x2={20}
          y2={20}
          stroke="currentColor"
          strokeWidth={LIGHT_W}
        />
      </>
    );
  }

  const rects = getBoardSvgRects(ch);
  if (rects) {
    return rects.map((r, i) => (
      <rect
        key={i}
        x={r.x}
        y={r.y}
        width={r.w}
        height={r.h}
        fill="currentColor"
        fillOpacity={r.opacity}
        shapeRendering="crispEdges"
      />
    ));
  }

  return null;
}

const svgGlyphBodyCache = new Map<number, React.ReactNode>();

function getCachedSvgGlyphBody(cp: number, ch: string): React.ReactNode {
  if (svgGlyphBodyCache.has(cp)) {
    return svgGlyphBodyCache.get(cp)!;
  }
  const body = renderSvgGlyphBody(cp, ch);
  svgGlyphBodyCache.set(cp, body);
  return body;
}

const BoardSvgCell = React.memo(function BoardSvgCell({ ch }: { ch: string }) {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    <svg
      className="ptt-board-svg"
      viewBox="0 0 20 20"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-char={ch}
    >
      {getCachedSvgGlyphBody(cp, ch)}
    </svg>
  );
});

/**
 * Render a text run inside PTT 80-column Board Mode with exact Big5 cell geometry:
 * - Plain ASCII runs stay untouched raw text strings (`1ch` per char, fast & selectable).
 * - Box-drawing (`U+2500..U+257F`), block elements (`U+2580..U+259F`), and ANSI
 *   corner triangles (`◢◣◤◥`) render as exact `2ch × 1.25em` seamless vector `<svg>` cells.
 * - CJK & Big5 double-width symbols (and multi-codepoint emoji graphemes) render inside
 *   `<span className="ptt-board-wide">` locked to exact `2ch × 1.25em` regardless of OS
 *   CJK/Latin font metric mismatch.
 */
export function renderBoardModeText(text: string): React.ReactNode {
  if (!text) return null;

  // Fast path: pure ASCII string (no non-ASCII code units at all)
  let hasNonAscii = false;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) {
      hasNonAscii = true;
      break;
    }
  }
  if (!hasNonAscii) return text;

  const nodes: React.ReactNode[] = [];
  let asciiBuf = '';
  let keyIdx = 0;

  const flushAscii = () => {
    if (asciiBuf) {
      nodes.push(asciiBuf);
      asciiBuf = '';
    }
  };

  for (const grapheme of segmentBoardGraphemes(text)) {
    const kind = classifyBoardChar(grapheme);
    if (kind === 'ascii' || kind === 'zero') {
      asciiBuf += grapheme;
    } else if (kind === 'svg') {
      flushAscii();
      nodes.push(<BoardSvgCell key={`s${keyIdx++}`} ch={grapheme} />);
    } else {
      flushAscii();
      nodes.push(
        <span key={`w${keyIdx++}`} className="ptt-board-wide">
          {grapheme}
        </span>,
      );
    }
  }

  flushAscii();
  return nodes.length === 1 && typeof nodes[0] === 'string' ? nodes[0] : nodes;
}

function serializeBoardModeNode(node: Node, out: string[]): void {
  if (node.nodeType === 3) {
    out.push(node.textContent ?? '');
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const dataChar = el.getAttribute('data-char');
  if (dataChar !== null) {
    out.push(dataChar);
    return;
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'br') {
    out.push('\n');
    return;
  }
  for (let i = 0; i < el.childNodes.length; i++) {
    serializeBoardModeNode(el.childNodes[i], out);
  }
}

function serializeBoardModeFragment(root: DocumentFragment): string {
  const lineEls = Array.from(root.querySelectorAll('.ptt-board-mode-line'));
  if (lineEls.length > 0) {
    const parts: string[] = [];
    for (let i = 0; i < lineEls.length; i++) {
      const buf: string[] = [];
      serializeBoardModeNode(lineEls[i], buf);
      const lineText = buf.join('');
      parts.push(lineText === '\u00A0' ? '' : lineText);
    }
    return parts.join('\n');
  }
  const buf: string[] = [];
  for (let i = 0; i < root.childNodes.length; i++) {
    serializeBoardModeNode(root.childNodes[i], buf);
  }
  return buf.join('');
}

/**
 * Reconstructs plain text from a DOM selection inside `.ptt-board-mode` so
 * vector `<svg data-char>` box-drawing, block, and triangle glyphs are preserved
 * on copy instead of being dropped by the browser's default text serializer.
 * Returns `null` when the selection is empty, outside `container`, or contains
 * no `data-char` SVG cells (allowing default native copy to run untouched).
 */
export function extractBoardModeSelectionText(
  selection: Selection | null,
  container: HTMLElement | null,
): string | null {
  if (!selection || !container || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) {
    return null;
  }
  const fragment = range.cloneContents();
  if (!fragment.querySelector('svg[data-char]')) {
    return null;
  }
  return serializeBoardModeFragment(fragment);
}

export function handleBoardModeCopy(e: React.ClipboardEvent<HTMLElement>): void {
  if (!e.clipboardData || typeof window === 'undefined') return;
  const text = extractBoardModeSelectionText(window.getSelection(), e.currentTarget);
  if (text === null) return;
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
}
