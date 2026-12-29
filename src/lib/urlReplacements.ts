const URL_TOKEN_RE =
  /https?:\/\/[^\s<>"'\u3000\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]+/gi;

/**
 * Trims trailing sentence punctuation and unmatched closing `)` / `]` brackets
 * from a URL token while preserving balanced parentheses/brackets (e.g. Wikipedia links).
 */
export function stripTrailingUrlPunct(raw: string): string {
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if ('.,;:!?'.includes(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    if (last === ']') {
      const opens = (url.match(/\[/g) ?? []).length;
      const closes = (url.match(/\]/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

/**
 * Given original text and a shortened-URL version of that text, derives the exact
 * `originalUrl -> shortenedUrl` replacement map when all surrounding non-URL text
 * matches verbatim. Returns an empty map if the text diverged structurally.
 */
export function deriveUrlReplacements(
  sourceText: string,
  shortenedText: string,
): Map<string, string> {
  const replacements = new Map<string, string>();
  if (!sourceText || !shortenedText || sourceText === shortenedText) {
    return replacements;
  }
  const srcMatches: Array<{ start: number; end: number; clean: string }> = [];
  URL_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_TOKEN_RE.exec(sourceText)) !== null) {
    const clean = stripTrailingUrlPunct(m[0]);
    if (!clean) continue;
    srcMatches.push({ start: m.index, end: m.index + clean.length, clean });
  }
  if (srcMatches.length === 0) return replacements;

  let srcPos = 0;
  let resPos = 0;
  for (const item of srcMatches) {
    const gap = sourceText.slice(srcPos, item.start);
    if (!shortenedText.startsWith(gap, resPos)) {
      return new Map();
    }
    resPos += gap.length;
    URL_TOKEN_RE.lastIndex = resPos;
    const resMatch = URL_TOKEN_RE.exec(shortenedText);
    if (!resMatch || resMatch.index !== resPos) {
      return new Map();
    }
    const resClean = stripTrailingUrlPunct(resMatch[0]);
    if (!resClean) {
      return new Map();
    }
    if (resClean !== item.clean) {
      replacements.set(item.clean, resClean);
    }
    srcPos = item.end;
    resPos += resClean.length;
  }
  const tail = sourceText.slice(srcPos);
  if (shortenedText.slice(resPos) !== tail) {
    return new Map();
  }
  return replacements;
}
