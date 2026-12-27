export interface ArticlePollingMeta {
  pollUrl: string;
  longPollUrl: string;
  offset: number;
  tagStart: number;
}

export function appendCacheBuster(path: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_t=${Date.now()}`;
}

export function buildPollingDeltaPath(pollUrl: string, size: number, sig: string): string {
  const sep = pollUrl.includes('?') ? '&' : '?';
  return `${pollUrl}${sep}size=${encodeURIComponent(String(size))}&size-sig=${encodeURIComponent(sig)}`;
}

export function extractArticlePollingMeta(html: string): ArticlePollingMeta | null {
  const tagMatch = /<div\b[^>]*\bid=["']article-polling["'][^>]*>/i.exec(html);
  if (!tagMatch || tagMatch.index === undefined) return null;
  const tag = tagMatch[0];
  const pollMatch = /\bdata-pollurl=["']([^"']+)["']/i.exec(tag);
  const longPollMatch = /\bdata-longpollurl=["']([^"']+)["']/i.exec(tag);
  const offsetMatch = /\bdata-offset=["'](\d+)["']/i.exec(tag);
  if (!pollMatch || !longPollMatch || !offsetMatch) return null;
  const pollUrl = pollMatch[1].replace(/&amp;/g, '&');
  const longPollUrl = longPollMatch[1].replace(/&amp;/g, '&');
  const offset = parseInt(offsetMatch[1], 10);
  if (
    !pollUrl.startsWith('/') ||
    pollUrl.startsWith('//') ||
    !longPollUrl.startsWith('/') ||
    longPollUrl.startsWith('//') ||
    !Number.isFinite(offset)
  ) {
    return null;
  }
  return { pollUrl, longPollUrl, offset, tagStart: tagMatch.index };
}

export function splicePollingContentHtml(
  html: string,
  tagStart: number,
  contentHtml: string,
): string {
  if (!contentHtml.trim()) return html;

  const mainOpenMatch = /<div\b[^>]*\bid=["']main-content["'][^>]*>/i.exec(html);
  if (mainOpenMatch && mainOpenMatch.index !== undefined && mainOpenMatch.index < tagStart) {
    const startSearch = mainOpenMatch.index + mainOpenMatch[0].length;
    const divTagRe = /<\/?div\b[^>]*>/gi;
    divTagRe.lastIndex = startSearch;
    let depth = 1;
    let match: RegExpExecArray | null;
    while ((match = divTagRe.exec(html)) !== null) {
      if (match.index >= tagStart) {
        return `${html.slice(0, tagStart)}${contentHtml}${html.slice(tagStart)}`;
      }
      const tag = match[0];
      if (tag.startsWith('</')) {
        depth--;
        if (depth === 0) {
          return `${html.slice(0, match.index)}${contentHtml}${html.slice(match.index)}`;
        }
      } else if (!tag.endsWith('/>')) {
        depth++;
      }
    }
    return `${html.slice(0, tagStart)}${contentHtml}${html.slice(tagStart)}`;
  }

  const closeMainIdx = html.lastIndexOf('</div>', tagStart);
  if (closeMainIdx < 0) return html;
  return `${html.slice(0, closeMainIdx)}${contentHtml}${html.slice(closeMainIdx)}`;
}
