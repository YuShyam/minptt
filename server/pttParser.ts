import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type {
  ArticleDetail,
  ArticleLine,
  ArticleSummary,
  BoardInfo,
  BoardPageResponse,
  MediaItem,
  PushItem,
  PushTag,
  RichSegment,
} from '../shared/types.js';
import { articleIdToAid, extractTitleParts } from '../shared/aid.js';

const URL_REGEX = /(https?:\/\/[^\s<>"'()[\]{}]+)/gi;
const DIRECT_IMAGE_REGEX =
  /(?:\.(?:jpe?g|png|gif|webp)(?:\?.*)?$|^https?:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9_-]+(?:\?.*)?$)/i;
const IMGUR_SINGLE_REGEX = /^https?:\/\/(?:www\.|m\.)?imgur\.com\/([A-Za-z0-9]{5,10})(?:\/)?(?:\?.*)?$/i;
const IMGUR_DIRECT_REGEX = /^https?:\/\/i\.imgur\.com\/([A-Za-z0-9]+)\.(?:jpe?g|png|gif|webp)(?:\?.*)?$/i;
const YOUTUBE_REGEX =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;

const ALLOWED_ANSI_CLASSES = new Set([
  'f0',
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'b0',
  'b1',
  'b2',
  'b3',
  'b4',
  'b5',
  'b6',
  'b7',
  'hl',
]);

const SKIP_BODY_TAGS = new Set(['script', 'style']);
const SKIP_BODY_CLASSES = new Set([
  'article-metaline',
  'article-metaline-right',
  'push',
  'richcontent',
]);

const PTT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const PTT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ANSI_BLOCK_ART_REGEX = /[█▉▊▋▌▍▎▏▄▀▆▇▅▃▂▁▓▒░◢◣◤◥]/g;
const ANSI_BOX_STRUCTURE_REGEX = /[╭╮╰╯┌┐└┘├┤┬┴┼│║╔╗╚╝╠╣╦╩╬╞╟╡╢╤╥╧╨╪╫]/g;
const ANSI_ALL_ART_REGEX = /[█▉▊▋▌▍▎▏▄▀▆▇▅▃▂▁▓▒░◢◣◤◥╭╮╰╯┌┐└┘├┤┬┴┼│─═║╔╗╚╝╠╣╦╩╬╞╟╡╢╤╥╧╨╪╫]/g;
const ANSI_BG_COLOR_REGEX = /\bb[1-7]\b/;
const CROSSPOST_META_REGEX = /^※\s*[A-Za-z0-9_]+:轉錄至看板\s/;

function filterAnsiClass(rawClass?: string): string | undefined {
  if (!rawClass) return undefined;
  const kept = rawClass
    .split(/\s+/)
    .filter((token) => ALLOWED_ANSI_CLASSES.has(token));
  return kept.length > 0 ? kept.join(' ') : undefined;
}

function mergeAnsiClass(inherited?: string, own?: string): string | undefined {
  if (!own) return inherited;
  if (!inherited) return own;
  let fg: string | undefined;
  let bg: string | undefined;
  let hl = false;
  for (const token of inherited.split(/\s+/)) {
    if (token.startsWith('f')) fg = token;
    else if (token.startsWith('b')) bg = token;
    else if (token === 'hl') hl = true;
  }
  for (const token of own.split(/\s+/)) {
    if (token.startsWith('f')) fg = token;
    else if (token.startsWith('b')) bg = token;
    else if (token === 'hl') hl = true;
  }
  const merged = [fg, bg, hl ? 'hl' : undefined].filter(Boolean);
  return merged.length > 0 ? merged.join(' ') : undefined;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanFallbackTitle(raw: string | undefined | null, board: string): string {
  if (!raw) return '';
  let cleaned = raw.trim();
  // Strip trailing PTT site & board suffixes
  cleaned = cleaned.replace(/\s*-\s*看板\s+[^\s-]+\s*-\s*批踢踢實業坊\s*$/i, '').trim();
  cleaned = cleaned.replace(/\s*-\s*批踢踢實業坊\s*$/i, '').trim();
  // Strip leading PTT site / board prefixes (never stripping article categories like [BOX ] or [問卦])
  cleaned = cleaned.replace(/^批踢踢實業坊\s*[-–—:|]\s*/i, '').trim();
  cleaned = cleaned.replace(/^看板\s+[A-Za-z0-9_.-]+\s*[-–—:|]\s*/i, '').trim();
  if (board) {
    const boardPrefixRe = new RegExp(`^${escapeRegExp(board)}\\s*看板\\s*[-–—:|]\\s*`, 'i');
    cleaned = cleaned.replace(boardPrefixRe, '').trim();
  }
  // Reject PTT's generic placeholders for metaline-stripped articles
  if (
    !cleaned ||
    cleaned === '閱讀文章' ||
    cleaned === '批踢踢實業坊' ||
    cleaned === '看板' ||
    cleaned === '(無標題)' ||
    cleaned === '無標題' ||
    (board && cleaned.toLowerCase() === `看板 ${board.toLowerCase()}`)
  ) {
    return '';
  }
  return cleaned;
}

function formatPttTimestamp(articleId: string): string {
  const m = /^[MG]\.(\d+)\.A(?:\.[0-9A-Fa-f]{1,3})?$/.exec(articleId);
  if (!m) return '';
  const ts = parseInt(m[1], 10);
  if (!Number.isFinite(ts) || ts < 946684800 || ts > 4102444800) return '';
  // PTT operates in Asia/Taipei (fixed UTC+8, no DST)
  const d = new Date((ts + 8 * 3600) * 1000);
  const dow = PTT_DAYS[d.getUTCDay()];
  const mon = PTT_MONTHS[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${dow} ${mon} ${day} ${hh}:${mm}:${ss} ${d.getUTCFullYear()}`;
}

function getLinePlainText(line: ArticleLine): string {
  return line.segments
    .map((s) => (s.type === 'text' ? s.text : s.type === 'link' ? s.label : s.url))
    .join('');
}

function getDisplayColumns(text: string): number {
  let cols = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    cols += cp <= 0x7f ? 1 : 2;
  }
  return cols;
}

function detectHasAnsiArt(lines: ArticleLine[]): boolean {
  let blockChars = 0;
  let blockLines = 0;
  let boxStructureChars = 0;
  let boxStructureLines = 0;
  let totalArtChars = 0;
  let artLines = 0;
  let bgColorLines = 0;
  let wideTableLines = 0;

  for (const line of lines) {
    if (line.isMeta || line.isSignature) continue;
    const plain = getLinePlainText(line);
    const trimmed = plain.trim();
    if (!trimmed) continue;

    if (
      line.segments.some(
        (seg) => seg.type === 'text' && seg.colorClass && ANSI_BG_COLOR_REGEX.test(seg.colorClass),
      )
    ) {
      bgColorLines++;
      if (bgColorLines >= 3) return true;
    }

    const blockCount = plain.match(ANSI_BLOCK_ART_REGEX)?.length ?? 0;
    if (blockCount > 0) {
      blockChars += blockCount;
      blockLines++;
      if (blockChars >= 8 || blockLines >= 2) return true;
    }

    const boxCount = plain.match(ANSI_BOX_STRUCTURE_REGEX)?.length ?? 0;
    if (boxCount > 0) {
      boxStructureChars += boxCount;
      boxStructureLines++;
      if (boxStructureChars >= 6 || boxStructureLines >= 3) return true;
    }

    const allArtCount = plain.match(ANSI_ALL_ART_REGEX)?.length ?? 0;
    if (allArtCount >= 2) {
      totalArtChars += allArtCount;
      artLines++;
      if (totalArtChars >= 10 && artLines >= 3) return true;
    }

    // Wide aligned table / boxscore lines (>= 45 display cols with >= 3 aligned columns)
    if (!line.isQuote && !/^https?:\/\//i.test(trimmed)) {
      const cols = getDisplayColumns(plain.trimEnd());
      if (cols >= 45) {
        const columns = trimmed.split(/ {2,}|\t+/).filter(Boolean);
        if (columns.length >= 3) {
          wideTableLines++;
          if (wideTableLines >= 4) return true;
        }
      }
    }
  }

  return false;
}

function isFooterMetaLine(trimmed: string): boolean {
  return (
    trimmed.startsWith('※ 發信站:') ||
    trimmed.startsWith('※ 文章網址:') ||
    trimmed.startsWith('※ 編輯:') ||
    trimmed.startsWith('※ 轉錄者:') ||
    CROSSPOST_META_REGEX.test(trimmed)
  );
}

function isLineBlank(line: ArticleLine): boolean {
  if (line.segments.length === 0) return true;
  return line.segments.every(
    (seg) =>
      seg.type === 'text' &&
      seg.text.trim().length === 0 &&
      !(seg.colorClass && ANSI_BG_COLOR_REGEX.test(seg.colorClass)),
  );
}

function shouldSkipBodyNode($el: cheerio.Cheerio<AnyNode>, tagName: string): boolean {
  if (SKIP_BODY_TAGS.has(tagName)) return true;
  if ($el.attr('id') === 'article-polling') return true;
  const rawClass = $el.attr('class');
  if (!rawClass) return false;
  return rawClass.split(/\s+/).some((cls) => SKIP_BODY_CLASSES.has(cls));
}

export function parsePushScore(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  if (s === '爆') return 100;
  if (s === 'XX') return -100;
  if (s.startsWith('X')) {
    const n = parseInt(s.slice(1), 10);
    return Number.isFinite(n) ? -n * 10 : -10;
  }
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : 0;
}

export function classifyUrl(rawUrl: string): RichSegment {
  const url = rawUrl.replace(/[.,;:!?)]+$/, '');
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { type: 'text', text: rawUrl };
    }
  } catch {
    return { type: 'text', text: rawUrl };
  }

  const ytMatch = YOUTUBE_REGEX.exec(url);
  if (ytMatch) {
    return { type: 'youtube', videoId: ytMatch[1], url };
  }

  if (IMGUR_DIRECT_REGEX.test(url) || DIRECT_IMAGE_REGEX.test(url)) {
    return { type: 'image', url, originalUrl: url };
  }

  const imgurSingle = IMGUR_SINGLE_REGEX.exec(url);
  if (imgurSingle) {
    const id = imgurSingle[1];
    // Exclude imgur reserved paths
    if (!['gallery', 'albums', 'upload', 'signin', 'register'].includes(id.toLowerCase())) {
      return {
        type: 'image',
        url: `https://i.imgur.com/${id}.jpg`,
        originalUrl: url,
      };
    }
  }

  return { type: 'link', url, label: url };
}

export function tokenizeTextWithUrls(text: string, colorClass?: string): RichSegment[] {
  if (!text) return [];
  const segments: RichSegment[] = [];
  let lastIdx = 0;

  URL_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_REGEX.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        type: 'text',
        text: text.slice(lastIdx, match.index),
        ...(colorClass ? { colorClass } : {}),
      });
    }
    const rawUrl = match[1];
    const cleanUrl = rawUrl.replace(/[.,;:!?)]+$/, '');
    const trailing = rawUrl.slice(cleanUrl.length);
    segments.push(classifyUrl(cleanUrl));
    if (trailing) {
      segments.push({
        type: 'text',
        text: trailing,
        ...(colorClass ? { colorClass } : {}),
      });
    }
    lastIdx = match.index + rawUrl.length;
  }

  if (lastIdx < text.length) {
    segments.push({
      type: 'text',
      text: text.slice(lastIdx),
      ...(colorClass ? { colorClass } : {}),
    });
  }
  return segments;
}

export function isOver18Page(html: string): boolean {
  return (
    html.includes('class="over18-notice"') ||
    html.includes('name="yes" value="yes"') ||
    html.includes('/ask/over18')
  );
}

export function parseHotBoards(html: string): BoardInfo[] {
  const $ = cheerio.load(html);
  const boards: BoardInfo[] = [];

  $('.b-ent').each((_, el) => {
    const $el = $(el);
    const name = $el.find('.board-name').text().trim();
    if (!name) return;
    const nuserRaw = $el.find('.board-nuser').text().trim();
    const className = $el.find('.board-class').text().trim();
    const title = $el.find('.board-title').text().trim();

    let nuser = parseInt(nuserRaw, 10);
    if (!Number.isFinite(nuser)) {
      if (nuserRaw === 'HOT') nuser = 100;
      else if (nuserRaw === '爆') nuser = 1000;
      else nuser = 0;
    }

    boards.push({ name, nuser, nuserRaw, className, title });
  });

  return boards;
}

function extractPageNumberFromHref(href: string | undefined, isSearch: boolean): number | null {
  if (!href) return null;
  if (isSearch) {
    const m = /[?&]page=(\d+)/.exec(href);
    return m ? parseInt(m[1], 10) : null;
  }
  const m = /index(\d+)\.html/.exec(href);
  return m ? parseInt(m[1], 10) : null;
}

export function parseBoardPage(
  html: string,
  board: string,
  query: string | null = null,
  currentPage: number | null = null,
  over18Confirmed = true,
): BoardPageResponse {
  const hardOver18 =
    html.includes('class="over18-notice"') || html.includes('name="yes" value="yes"');
  if (hardOver18 || (!over18Confirmed && isOver18Page(html))) {
    return {
      board,
      page: currentPage,
      prevPage: null,
      nextPage: null,
      query,
      articles: [],
      pinnedArticles: [],
      requiresOver18: true,
    };
  }

  const $ = cheerio.load(html);
  const isSearch = Boolean(query && query.trim().length > 0);

  let prevPage: number | null = null;
  let nextPage: number | null = null;

  $('.btn-group-paging a').each((_, el) => {
    const $a = $(el);
    const text = $a.text().trim();
    const href = $a.attr('href');
    if (text.includes('上頁')) {
      prevPage = extractPageNumberFromHref(href, isSearch);
    } else if (text.includes('下頁')) {
      nextPage = extractPageNumberFromHref(href, isSearch);
    }
  });

  const articles: ArticleSummary[] = [];
  const pinnedArticles: ArticleSummary[] = [];
  let inPinnedSection = false;

  const container = $('.r-list-container');
  container.children().each((_, child) => {
    const $child = $(child);
    if ($child.hasClass('r-list-sep')) {
      inPinnedSection = true;
      return;
    }
    if (!$child.hasClass('r-ent')) return;

    const pushRaw = $child.find('.nrec').text().trim();
    const $titleLink = $child.find('.title a');
    const titleText = ($titleLink.length ? $titleLink.text() : $child.find('.title').text()).trim();
    const href = $titleLink.attr('href') || '';
    const author = $child.find('.meta .author').text().trim();
    const date = $child.find('.meta .date').text().trim();

    const idMatch = /\/bbs\/[^/]+\/([^/]+)\.html/.exec(href);
    const id = idMatch ? idMatch[1] : `deleted-${articles.length}-${pinnedArticles.length}`;
    const isDeleted = !idMatch || author === '-';
    const aid = isDeleted ? null : articleIdToAid(id);
    const { category, cleanTitle, isReply } = extractTitleParts(titleText);

    const summary: ArticleSummary = {
      id,
      board,
      title: titleText,
      category,
      cleanTitle,
      isReply,
      author,
      date,
      pushRaw,
      pushScore: parsePushScore(pushRaw),
      url: href ? `https://www.ptt.cc${href}` : '',
      aid,
      isPinned: inPinnedSection,
      isDeleted,
    };

    if (inPinnedSection) {
      pinnedArticles.push(summary);
    } else {
      articles.push(summary);
    }
  });

  // Reverse regular articles so newest appear first (unless search already sorted newest-first)
  if (!isSearch) {
    articles.reverse();
  }

  return {
    board,
    page: currentPage ?? (prevPage !== null ? prevPage + 1 : null),
    prevPage,
    nextPage,
    query,
    articles,
    pinnedArticles,
  };
}

export function parseArticle(
  html: string,
  board: string,
  articleId: string,
  over18Confirmed = true,
): ArticleDetail {
  const cleanId = articleId.replace(/\.html$/i, '');
  const aid = articleIdToAid(cleanId);
  const url = `https://www.ptt.cc/bbs/${board}/${cleanId}.html`;

  const hardOver18 =
    html.includes('class="over18-notice"') || html.includes('name="yes" value="yes"');
  if (hardOver18 || (!over18Confirmed && isOver18Page(html))) {
    return {
      id: cleanId,
      board,
      aid,
      author: '',
      authorId: '',
      title: '',
      category: null,
      cleanTitle: '',
      date: '',
      url,
      lines: [],
      pushes: [],
      media: [],
      stats: { total: 0, push: 0, boo: 0, arrow: 0, score: 0 },
      requiresOver18: true,
    };
  }

  const $ = cheerio.load(html);
  const $main = $('#main-content');

  let author = '';
  let title = '';
  let date = '';
  let parsedBoard = board;

  $main.find('.article-metaline').each((_, el) => {
    const tag = $(el).find('.article-meta-tag').text().trim();
    const val = $(el).find('.article-meta-value').text().trim();
    if (tag === '作者') author = val.replace(/\s*\(\s*\)$/, '').trim();
    else if (tag === '標題') title = val;
    else if (tag === '時間') date = val;
  });

  $main.find('.article-metaline-right').each((_, el) => {
    const tag = $(el).find('.article-meta-tag').text().trim();
    const val = $(el).find('.article-meta-value').text().trim();
    if (tag === '看板' && val) parsedBoard = val;
  });

  if (!parsedBoard) {
    const topbarBoard = $('#topbar a.board')
      .first()
      .text()
      .replace(/^\s*看板\s*/, '')
      .trim();
    if (topbarBoard) parsedBoard = topbarBoard;
  }

  let authorId = author.split(/\s+/)[0] || '';

  const media: MediaItem[] = [];
  const mediaByUrl = new Map<string, MediaItem>();
  const addMedia = (
    itemUrl: string,
    originalUrl: string,
    source: 'body' | 'push',
    floor?: number,
    itemAuthor?: string,
  ): MediaItem => {
    const existing = mediaByUrl.get(itemUrl);
    if (existing) {
      return existing;
    }
    const item: MediaItem = {
      id: `${source}-${media.length}`,
      url: itemUrl,
      originalUrl,
      source,
      ...(floor !== undefined ? { floor } : {}),
      ...(itemAuthor ? { author: itemAuthor } : {}),
    };
    mediaByUrl.set(itemUrl, item);
    media.push(item);
    return item;
  };

  const warningText = $main.find('.richcontent .warning-box, .warning-box').first().text().trim() || undefined;

  // Single structural pass over #main-content in exact DOM order:
  // - Before first .push -> article body lines (lines[])
  // - On each .push -> push entry
  // - After a .push -> either PTT footer meta lines (isMeta -> lines[]) or inline OP replies (attached to previous push)
  const lines: ArticleLine[] = [{ segments: [] }];
  const postPushMetaLines: ArticleLine[] = [];

  interface RawPush {
    tag: PushTag;
    userId: string;
    content: string;
    segments: RichSegment[];
    ipDatetime: string;
    inlineReplies?: ArticleLine[];
  }

  const rawPushes: RawPush[] = [];
  let hasSeenPush = false;
  let postPushBuffer: ArticleLine[] = [{ segments: [] }];

  const flushPostPushBuffer = () => {
    if (rawPushes.length === 0) {
      postPushBuffer = [{ segments: [] }];
      return;
    }
    const replyLines: ArticleLine[] = [];
    for (const line of postPushBuffer) {
      const trimmed = getLinePlainText(line).trim();
      if (trimmed && isFooterMetaLine(trimmed)) {
        line.isMeta = true;
        postPushMetaLines.push(line);
      } else {
        replyLines.push(line);
      }
    }
    while (replyLines.length > 0 && isLineBlank(replyLines[0])) replyLines.shift();
    while (replyLines.length > 0 && isLineBlank(replyLines[replyLines.length - 1])) replyLines.pop();
    if (replyLines.length > 0) {
      const targetPush = rawPushes[rawPushes.length - 1];
      targetPush.inlineReplies = targetPush.inlineReplies
        ? [...targetPush.inlineReplies, ...replyLines]
        : replyLines;
    }
    postPushBuffer = [{ segments: [] }];
  };

  const appendTextToken = (
    targetLines: ArticleLine[],
    collectBodyMedia: boolean,
    text: string,
    colorClass?: string,
  ) => {
    const normalized = text.replace(/\r/g, '');
    const parts = normalized.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) {
        targetLines.push({ segments: [] });
      }
      if (part.length > 0) {
        const segs = tokenizeTextWithUrls(part, colorClass);
        for (const seg of segs) {
          if (collectBodyMedia && seg.type === 'image') {
            addMedia(seg.url, seg.originalUrl, 'body', undefined, authorId);
          }
          targetLines[targetLines.length - 1].segments.push(seg);
        }
      }
    });
  };

  const walk = (node: AnyNode, inheritedColor?: string) => {
    const targetLines = hasSeenPush ? postPushBuffer : lines;
    const collectBodyMedia = !hasSeenPush;

    if (node.type === 'text') {
      appendTextToken(targetLines, collectBodyMedia, (node as { data?: string }).data || '', inheritedColor);
      return;
    }
    if (node.type === 'tag') {
      const $el = $(node);
      const tagName = node.name.toLowerCase();
      if ($el.hasClass('push')) {
        const rawTag = $el.find('.push-tag').text().trim();
        const userId = $el.find('.push-userid').text().trim();
        if (!userId) return;
        if (hasSeenPush) {
          flushPostPushBuffer();
        } else {
          hasSeenPush = true;
          postPushBuffer = [{ segments: [] }];
        }
        const pushTag: PushTag = rawTag === '推' ? '推' : rawTag === '噓' ? '噓' : '→';
        const rawContent = $el.find('.push-content').text();
        const content = rawContent.replace(/^:\s?/, '');
        const ipDatetime = $el.find('.push-ipdatetime').text().trim();
        rawPushes.push({
          tag: pushTag,
          userId,
          content,
          segments: tokenizeTextWithUrls(content),
          ipDatetime,
        });
        return;
      }
      if (shouldSkipBodyNode($el, tagName)) return;
      if (tagName === 'br') {
        targetLines.push({ segments: [] });
        return;
      }
      if (tagName === 'a') {
        const href = ($el.attr('href') || '').trim();
        const label = $el.text().trim() || href;
        if (href && /^https?:\/\//i.test(href)) {
          const seg = classifyUrl(href);
          if (seg.type === 'image') {
            if (collectBodyMedia) {
              addMedia(seg.url, seg.originalUrl, 'body', undefined, authorId);
            }
            targetLines[targetLines.length - 1].segments.push(seg);
          } else if (seg.type === 'youtube') {
            targetLines[targetLines.length - 1].segments.push(seg);
          } else if (seg.type === 'link') {
            targetLines[targetLines.length - 1].segments.push({ type: 'link', url: seg.url, label });
          } else {
            targetLines[targetLines.length - 1].segments.push({
              type: 'text',
              text: label,
              ...(inheritedColor ? { colorClass: inheritedColor } : {}),
            });
          }
          return;
        }
      }
      const nextColor = mergeAnsiClass(inheritedColor, filterAnsiClass($el.attr('class')));
      $el.contents().each((_, child) => walk(child, nextColor));
    }
  };

  $main.contents().each((_, child) => walk(child));
  if (hasSeenPush) {
    flushPostPushBuffer();
  }

  // Trim leading and trailing empty lines
  while (lines.length > 0 && lines[0].segments.length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].segments.length === 0) lines.pop();

  // Annotate quotes, signature block, and PTT footer metadata
  let inSignature = false;
  const plainLines: string[] = [];
  for (const line of lines) {
    const plain = getLinePlainText(line);
    plainLines.push(plain);

    const trimmed = plain.trim();
    if (trimmed === '--') {
      inSignature = true;
      line.isSignature = true;
      continue;
    }
    if (isFooterMetaLine(trimmed)) {
      line.isMeta = true;
      continue;
    }
    if (inSignature) {
      line.isSignature = true;
    } else if (plain.startsWith('※ 引述') || plain.startsWith(': ') || plain.startsWith('> ')) {
      line.isQuote = true;
    }
  }

  // Append post-push PTT footer metadata lines (e.g. `※ 編輯:`, crosspost notices) so footer recovery & display still include them
  for (const metaLine of postPushMetaLines) {
    lines.push(metaLine);
    plainLines.push(getLinePlainText(metaLine));
  }

  // Fallback metadata recovery for metaline-stripped PTT posts
  if (!title) {
    const ogTitle = $('meta[property="og:title"]').attr('content');
    title = cleanFallbackTitle(ogTitle, parsedBoard);
  }
  if (!title) {
    const docTitle = $('title').first().text();
    title = cleanFallbackTitle(docTitle, parsedBoard);
  }

  // Inspect leading plain-text header fallback lines (first 6 non-empty body lines before signature/meta)
  if (!title || !author || !date) {
    let checked = 0;
    for (let i = 0; i < lines.length && checked < 6; i++) {
      if (lines[i].isSignature || lines[i].isMeta || lines[i].isQuote) break;
      const t = plainLines[i].trim();
      if (!t) continue;
      checked++;
      if (!author) {
        const m = /^作者\s*[:：]\s*([A-Za-z][A-Za-z0-9_]{1,15}(?:\s*\([^)]*\))?)(?:\s+看板\s*[:：]\s*([A-Za-z0-9_.-]+))?\s*$/.exec(
          t,
        );
        if (m) {
          author = m[1].replace(/\s*\(\s*\)$/, '').trim();
          if (!parsedBoard && m[2]) parsedBoard = m[2];
          continue;
        }
      }
      if (!title) {
        const m = /^標題\s*[:：]\s*(.+)$/.exec(t);
        if (m) {
          title = cleanFallbackTitle(m[1], parsedBoard);
          continue;
        }
      }
      if (!date) {
        const m = /^時間\s*[:：]\s*(.+)$/.exec(t);
        if (m) {
          date = m[1].trim();
          continue;
        }
      }
    }
  }

  // Footer recovery for author (`※ 編輯:` -> `※ 發信站:... 作者:` -> `※ 轉錄者:`) and fallback footer timestamp
  let footerTimestamp = '';
  let forwardAuthor = '';
  let stationAuthor = '';
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].isMeta) continue;
    const t = plainLines[i].trim();
    if (!author) {
      const editMatch = /^※\s*編輯\s*[:：]\s*([A-Za-z][A-Za-z0-9_]{1,15})\b/.exec(t);
      if (editMatch) {
        author = editMatch[1];
      } else if (!stationAuthor) {
        const stMatch = /^※\s*發信站:.*作者\s*[:：]\s*([A-Za-z][A-Za-z0-9_]{1,15})\b/.exec(t);
        if (stMatch) stationAuthor = stMatch[1];
      }
      if (!author && !forwardAuthor) {
        const fwdMatch = /^※\s*轉錄者\s*[:：]\s*([A-Za-z][A-Za-z0-9_]{1,15})\b/.exec(t);
        if (fwdMatch) forwardAuthor = fwdMatch[1];
      }
    }
    if (!footerTimestamp) {
      const tsMatch =
        /^※\s*(?:編輯|轉錄者)\s*[:：].*?,\s*(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2})\b/.exec(t) ||
        /^※\s*(?:編輯|轉錄者)\s*[:：].*?\((\d{2}\/\d{2}(?:\/\d{4})?\s+\d{2}:\d{2}(?::\d{2})?)\)/.exec(t);
      if (tsMatch) footerTimestamp = tsMatch[1].trim();
    }
  }
  if (!author) {
    author = stationAuthor || forwardAuthor || '';
  }
  if (!date) {
    date = formatPttTimestamp(cleanId) || footerTimestamp;
  }

  authorId = author.split(/\s+/)[0] || '';
  if (authorId) {
    for (const item of media) {
      if (item.source === 'body' && !item.author) {
        item.author = authorId;
      }
    }
  }
  const { category, cleanTitle } = extractTitleParts(title);

  // Finalize pushes & inline-reply media after body & authorId recovery so push images follow body images and OP badge works
  const pushes: PushItem[] = [];
  let pushCount = 0;
  let booCount = 0;
  let arrowCount = 0;

  for (const rawPush of rawPushes) {
    if (rawPush.tag === '推') pushCount++;
    else if (rawPush.tag === '噓') booCount++;
    else arrowCount++;

    const floor = pushes.length + 1;
    const pushMedia: MediaItem[] = [];

    for (const seg of rawPush.segments) {
      if (seg.type === 'image') {
        const m = addMedia(seg.url, seg.originalUrl, 'push', floor, rawPush.userId);
        if (!pushMedia.some((existing) => existing.url === m.url)) {
          pushMedia.push(m);
        }
      }
    }

    if (rawPush.inlineReplies) {
      for (const replyLine of rawPush.inlineReplies) {
        for (const seg of replyLine.segments) {
          if (seg.type === 'image') {
            const m = addMedia(seg.url, seg.originalUrl, 'push', floor, authorId || undefined);
            if (!pushMedia.some((existing) => existing.url === m.url)) {
              pushMedia.push(m);
            }
          }
        }
      }
    }

    pushes.push({
      floor,
      tag: rawPush.tag,
      userId: rawPush.userId,
      content: rawPush.content,
      segments: rawPush.segments,
      ipDatetime: rawPush.ipDatetime,
      isOp: Boolean(authorId && rawPush.userId === authorId),
      media: pushMedia,
      ...(rawPush.inlineReplies && rawPush.inlineReplies.length > 0
        ? { inlineReplies: rawPush.inlineReplies }
        : {}),
    });
  }

  const hasAnsiArt = detectHasAnsiArt(lines);

  return {
    id: cleanId,
    board: parsedBoard,
    aid,
    author,
    authorId,
    title,
    category,
    cleanTitle,
    date,
    url,
    lines,
    pushes,
    media,
    stats: {
      total: pushes.length,
      push: pushCount,
      boo: booCount,
      arrow: arrowCount,
      score: pushCount - booCount,
    },
    hasAnsiArt,
    ...(warningText ? { truncatedWarning: warningText } : {}),
  };
}

/**
 * Parses an incremental `contentHtml` snippet returned by PTT's `/poll/...` endpoint
 * into `PushItem[]` and `MediaItem[]` without re-parsing the full article body.
 */
export function parsePushDelta(
  contentHtml: string,
  authorId: string,
  startFloor: number,
  existingMediaUrls?: ReadonlySet<string>,
  existingMediaCount = 0,
): { pushes: PushItem[]; media: MediaItem[] } {
  if (!contentHtml.trim()) return { pushes: [], media: [] };
  const $ = cheerio.load(`<div id="delta-root">${contentHtml}</div>`);
  const $root = $('#delta-root');

  const pushes: PushItem[] = [];
  const media: MediaItem[] = [];
  const seenUrls = new Set<string>(existingMediaUrls ?? []);
  const mediaByUrl = new Map<string, MediaItem>();

  const registerDeltaMedia = (
    itemUrl: string,
    originalUrl: string,
    floor: number,
    itemAuthor: string,
    targetPushMedia: MediaItem[],
  ) => {
    const existing = mediaByUrl.get(itemUrl);
    if (existing) {
      if (!targetPushMedia.some((m) => m.url === itemUrl)) {
        targetPushMedia.push(existing);
      }
      return;
    }
    const item: MediaItem = {
      id: `push-${existingMediaCount + media.length}`,
      url: itemUrl,
      originalUrl,
      source: 'push',
      floor,
      ...(itemAuthor ? { author: itemAuthor } : {}),
    };
    mediaByUrl.set(itemUrl, item);
    if (!seenUrls.has(itemUrl)) {
      seenUrls.add(itemUrl);
      media.push(item);
    }
    if (!targetPushMedia.some((m) => m.url === itemUrl)) {
      targetPushMedia.push(item);
    }
  };

  let hasSeenPush = false;
  let postPushBuffer: ArticleLine[] = [{ segments: [] }];

  const flushDeltaPostPushBuffer = () => {
    if (pushes.length === 0) {
      postPushBuffer = [{ segments: [] }];
      return;
    }
    const replyLines: ArticleLine[] = [];
    for (const line of postPushBuffer) {
      const trimmed = getLinePlainText(line).trim();
      if (trimmed && isFooterMetaLine(trimmed)) continue;
      replyLines.push(line);
    }
    while (replyLines.length > 0 && isLineBlank(replyLines[0])) replyLines.shift();
    while (replyLines.length > 0 && isLineBlank(replyLines[replyLines.length - 1])) replyLines.pop();
    if (replyLines.length > 0) {
      const targetPush = pushes[pushes.length - 1];
      targetPush.inlineReplies = targetPush.inlineReplies
        ? [...targetPush.inlineReplies, ...replyLines]
        : replyLines;
      for (const replyLine of replyLines) {
        for (const seg of replyLine.segments) {
          if (seg.type === 'image') {
            registerDeltaMedia(seg.url, seg.originalUrl, targetPush.floor, authorId, targetPush.media);
          }
        }
      }
    }
    postPushBuffer = [{ segments: [] }];
  };

  const appendDeltaText = (text: string, colorClass?: string) => {
    const normalized = text.replace(/\r/g, '');
    const parts = normalized.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) postPushBuffer.push({ segments: [] });
      if (part.length > 0) {
        const segs = tokenizeTextWithUrls(part, colorClass);
        for (const seg of segs) {
          postPushBuffer[postPushBuffer.length - 1].segments.push(seg);
        }
      }
    });
  };

  const walkDelta = (node: AnyNode, inheritedColor?: string) => {
    if (node.type === 'text') {
      if (!hasSeenPush) return;
      appendDeltaText((node as { data?: string }).data || '', inheritedColor);
      return;
    }
    if (node.type === 'tag') {
      const $el = $(node);
      const tagName = node.name.toLowerCase();
      if ($el.hasClass('push')) {
        const rawTag = $el.find('.push-tag').text().trim();
        const userId = $el.find('.push-userid').text().trim();
        if (!userId) return;
        if (hasSeenPush) {
          flushDeltaPostPushBuffer();
        } else {
          hasSeenPush = true;
          postPushBuffer = [{ segments: [] }];
        }

        const pushTag: PushTag = rawTag === '推' ? '推' : rawTag === '噓' ? '噓' : '→';
        const rawContent = $el.find('.push-content').text();
        const content = rawContent.replace(/^:\s?/, '');
        const ipDatetime = $el.find('.push-ipdatetime').text().trim();
        const floor = startFloor + pushes.length + 1;
        const segments = tokenizeTextWithUrls(content);
        const pushMedia: MediaItem[] = [];

        for (const seg of segments) {
          if (seg.type === 'image') {
            registerDeltaMedia(seg.url, seg.originalUrl, floor, userId, pushMedia);
          }
        }

        pushes.push({
          floor,
          tag: pushTag,
          userId,
          content,
          segments,
          ipDatetime,
          isOp: Boolean(authorId && userId === authorId),
          media: pushMedia,
        });
        return;
      }
      if (!hasSeenPush) return;
      if (shouldSkipBodyNode($el, tagName)) return;
      if (tagName === 'br') {
        postPushBuffer.push({ segments: [] });
        return;
      }
      if (tagName === 'a') {
        const href = ($el.attr('href') || '').trim();
        const label = $el.text().trim() || href;
        if (href && /^https?:\/\//i.test(href)) {
          const seg = classifyUrl(href);
          if (seg.type === 'image' || seg.type === 'youtube') {
            postPushBuffer[postPushBuffer.length - 1].segments.push(seg);
          } else if (seg.type === 'link') {
            postPushBuffer[postPushBuffer.length - 1].segments.push({ type: 'link', url: seg.url, label });
          } else {
            postPushBuffer[postPushBuffer.length - 1].segments.push({
              type: 'text',
              text: label,
              ...(inheritedColor ? { colorClass: inheritedColor } : {}),
            });
          }
          return;
        }
      }
      const nextColor = mergeAnsiClass(inheritedColor, filterAnsiClass($el.attr('class')));
      $el.contents().each((_, child) => walkDelta(child, nextColor));
    }
  };

  $root.contents().each((_, child) => walkDelta(child));
  if (hasSeenPush) {
    flushDeltaPostPushBuffer();
  }

  return { pushes, media };
}
