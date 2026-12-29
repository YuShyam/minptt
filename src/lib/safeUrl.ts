/**
 * Returns the normalized `href` if `raw` is a syntactically valid `http:` or
 * `https:` URL, or `undefined` otherwise (rejecting `javascript:`, `data:`, etc.).
 * Kept in a standalone leaf module so lightweight lazy chunks (e.g. `MailPanel`)
 * do not pull in `MediaWidgets` / `ImageLightbox`.
 */
export function safeHttpUrl(raw: string | null | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // invalid URL
  }
  return undefined;
}
