import type { ArticleLine } from '../../shared/types';

export const ORIGIN_META_PREFIXES: readonly string[] = [
  '※ 發信站:',
  '※ 文章網址:',
  '※ 編輯:',
  '※ 轉錄者:',
];

export function getArticleLinePlainText(line: ArticleLine): string {
  return line.segments
    .map((seg) => {
      if (seg.type === 'text') return seg.text;
      if (seg.type === 'floorRef') return seg.raw;
      if (seg.type === 'link') return seg.label;
      if (seg.type === 'image') return seg.originalUrl || seg.url;
      return seg.url;
    })
    .join('');
}

export function findOriginFooterStartIndex(plainLines: readonly string[]): number {
  let idx = plainLines.length - 1;
  while (idx >= 0 && plainLines[idx].trim() === '') {
    idx--;
  }
  let footerStart = -1;
  while (idx >= 0) {
    const trimmed = plainLines[idx].trim();
    if (ORIGIN_META_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
      footerStart = idx;
      idx--;
      continue;
    }
    break;
  }
  if (footerStart < 0) return -1;
  if (footerStart > 0 && plainLines[footerStart - 1].trim() === '--') {
    footerStart--;
  }
  return footerStart;
}

/**
 * Extracts editable body text from parsed `ArticleLine[]`, stripping only PTT's
 * trailing origin footer (`--` + `※ 發信站:` / `※ 文章網址:` / `※ 編輯:` / `※ 轉錄者:`)
 * so editing preserves existing origin metadata and pushes cleanly without duplicating them.
 */
export function extractEditableBody(lines: ArticleLine[]): string {
  const plainLines = lines.map(getArticleLinePlainText);
  const footerStart = findOriginFooterStartIndex(plainLines);
  if (footerStart < 0) {
    return plainLines.join('\n');
  }
  const bodyLines = plainLines.slice(0, footerStart);
  while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === '') {
    bodyLines.pop();
  }
  return bodyLines.join('\n');
}
