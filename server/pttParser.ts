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

function filterAnsiClass(rawClass?: string): string | undefined {
  if (!rawClass) return undefined;
  const kept = rawClass
    .split(/\s+/)
    .filter((token) => ALLOWED_ANSI_CLASSES.has(token));
  return kept.length > 0 ? kept.join(' ') : undefined;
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

  const authorId = author.split(/\s+/)[0] || '';
  const { category, cleanTitle } = extractTitleParts(title);

  const media: MediaItem[] = [];
  const seenMediaUrls = new Set<string>();
  const addMedia = (
    itemUrl: string,
    originalUrl: string,
    source: 'body' | 'push',
    floor?: number,
    itemAuthor?: string,
  ): MediaItem | null => {
    const item: MediaItem = {
      id: `${source}-${media.length}`,
      url: itemUrl,
      originalUrl,
      source,
      ...(floor !== undefined ? { floor } : {}),
      ...(itemAuthor ? { author: itemAuthor } : {}),
    };
    if (!seenMediaUrls.has(itemUrl)) {
      seenMediaUrls.add(itemUrl);
      media.push(item);
    }
    return item;
  };

  const warningText = $main.find('.richcontent .warning-box, .warning-box').first().text().trim() || undefined;

  // Clone main content first so body media appears before push media in album order
  const $bodyClone = $main.clone();
  $bodyClone.find('.article-metaline, .article-metaline-right, .push, .richcontent, script, style').remove();

  // Walk child nodes recursively to build flat styled tokens, then split into lines
  const lines: ArticleLine[] = [{ segments: [] }];

  const appendTextToken = (text: string, colorClass?: string) => {
    const normalized = text.replace(/\r/g, '');
    const parts = normalized.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) {
        lines.push({ segments: [] });
      }
      if (part.length > 0) {
        const segs = tokenizeTextWithUrls(part, colorClass);
        for (const seg of segs) {
          if (seg.type === 'image') {
            addMedia(seg.url, seg.originalUrl, 'body', undefined, authorId);
          }
          lines[lines.length - 1].segments.push(seg);
        }
      }
    });
  };

  const walk = (node: AnyNode, inheritedColor?: string) => {
    if (node.type === 'text') {
      appendTextToken((node as { data?: string }).data || '', inheritedColor);
      return;
    }
    if (node.type === 'tag') {
      const $el = $(node);
      const tagName = node.name.toLowerCase();
      if (tagName === 'br') {
        lines.push({ segments: [] });
        return;
      }
      if (tagName === 'a') {
        const href = ($el.attr('href') || '').trim();
        const label = $el.text().trim() || href;
        if (href && /^https?:\/\//i.test(href)) {
          const seg = classifyUrl(href);
          if (seg.type === 'image') {
            addMedia(seg.url, seg.originalUrl, 'body', undefined, authorId);
            lines[lines.length - 1].segments.push(seg);
          } else if (seg.type === 'youtube') {
            lines[lines.length - 1].segments.push(seg);
          } else {
            lines[lines.length - 1].segments.push({ type: 'link', url: href, label });
          }
          return;
        }
      }
      const nextColor = filterAnsiClass($el.attr('class')) || inheritedColor;
      $el.contents().each((_, child) => walk(child, nextColor));
    }
  };

  $bodyClone.contents().each((_, child) => walk(child));

  // Extract pushes after body so push images append cleanly after body images
  const pushes: PushItem[] = [];
  let pushCount = 0;
  let booCount = 0;
  let arrowCount = 0;

  $main.find('.push').each((_, el) => {
    const $p = $(el);
    const rawTag = $p.find('.push-tag').text().trim();
    const userId = $p.find('.push-userid').text().trim();
    if (!userId) return;

    const tag: PushTag = rawTag === '推' ? '推' : rawTag === '噓' ? '噓' : '→';
    if (tag === '推') pushCount++;
    else if (tag === '噓') booCount++;
    else arrowCount++;

    const rawContent = $p.find('.push-content').text();
    const content = rawContent.replace(/^:\s?/, '');
    const ipDatetime = $p.find('.push-ipdatetime').text().trim();
    const floor = pushes.length + 1;
    const segments = tokenizeTextWithUrls(content);
    const pushMedia: MediaItem[] = [];

    for (const seg of segments) {
      if (seg.type === 'image') {
        const m = addMedia(seg.url, seg.originalUrl, 'push', floor, userId);
        if (m) pushMedia.push(m);
      }
    }

    pushes.push({
      floor,
      tag,
      userId,
      content,
      segments,
      ipDatetime,
      isOp: Boolean(authorId && userId === authorId),
      media: pushMedia,
    });
  });

  // Trim leading and trailing empty lines
  while (lines.length > 0 && lines[0].segments.length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].segments.length === 0) lines.pop();

  // Annotate quotes, signature block, and PTT footer metadata
  let inSignature = false;
  for (const line of lines) {
    const plain = line.segments
      .map((s) => (s.type === 'text' ? s.text : s.type === 'link' ? s.label : s.url))
      .join('');

    if (plain.trim() === '--') {
      inSignature = true;
      line.isSignature = true;
      continue;
    }
    if (
      plain.startsWith('※ 發信站:') ||
      plain.startsWith('※ 文章網址:') ||
      plain.startsWith('※ 編輯:') ||
      plain.startsWith('※ 轉錄者:')
    ) {
      line.isMeta = true;
      continue;
    }
    if (inSignature) {
      line.isSignature = true;
    } else if (plain.startsWith('※ 引述') || plain.startsWith(': ') || plain.startsWith('> ')) {
      line.isQuote = true;
    }
  }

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
    ...(warningText ? { truncatedWarning: warningText } : {}),
  };
}
