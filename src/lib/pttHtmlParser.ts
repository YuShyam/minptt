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
} from '../../shared/types';
import { articleIdToAid, extractTitleParts } from '../../shared/aid';

const URL_REGEX = /(https?:\/\/[^\s<>"'()[\]{}]+)/gi;
const DIRECT_IMAGE_REGEX =
  /(?:\.(?:jpe?g|png|gif|webp)(?:\?.*)?$|^https?:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9_-]+(?:\?.*)?$)/i;
const IMGUR_SINGLE_REGEX =
  /^https?:\/\/(?:www\.|m\.)?imgur\.com\/([A-Za-z0-9]{5,10})(?:\/)?(?:\?.*)?$/i;
const IMGUR_DIRECT_REGEX =
  /^https?:\/\/i\.imgur\.com\/([A-Za-z0-9]+)\.(?:jpe?g|png|gif|webp)(?:\?.*)?$/i;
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

function filterAnsiClass(rawClass: string | null): string | undefined {
  if (!rawClass) return undefined;
  const kept = rawClass
    .split(/\s+/)
    .filter((token) => ALLOWED_ANSI_CLASSES.has(token));
  return kept.length > 0 ? kept.join(' ') : undefined;
}

function parsePushScore(raw: string): number {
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

function classifyUrl(rawUrl: string): RichSegment {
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

function tokenizeTextWithUrls(text: string, colorClass?: string): RichSegment[] {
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

function isOver18Html(html: string): boolean {
  return (
    html.includes('class="over18-notice"') ||
    html.includes('name="yes" value="yes"') ||
    html.includes('/ask/over18')
  );
}

function parseDom(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function extractPageNumberFromHref(href: string | null, isSearch: boolean): number | null {
  if (!href) return null;
  if (isSearch) {
    const m = /[?&]page=(\d+)/.exec(href);
    return m ? parseInt(m[1], 10) : null;
  }
  const m = /index(\d+)\.html/.exec(href);
  return m ? parseInt(m[1], 10) : null;
}

export function parseHotBoardsDom(html: string): BoardInfo[] {
  const doc = parseDom(html);
  const boards: BoardInfo[] = [];

  doc.querySelectorAll('.b-ent').forEach((el) => {
    const name = el.querySelector('.board-name')?.textContent?.trim() || '';
    if (!name) return;
    const nuserRaw = el.querySelector('.board-nuser')?.textContent?.trim() || '';
    const className = el.querySelector('.board-class')?.textContent?.trim() || '';
    const title = el.querySelector('.board-title')?.textContent?.trim() || '';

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

export function parseBoardPageDom(
  html: string,
  board: string,
  query: string | null = null,
  currentPage: number | null = null,
  over18Confirmed = true,
): BoardPageResponse {
  const hardOver18 =
    html.includes('class="over18-notice"') || html.includes('name="yes" value="yes"');
  if (hardOver18 || (!over18Confirmed && isOver18Html(html))) {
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

  const doc = parseDom(html);
  const isSearch = Boolean(query && query.trim().length > 0);

  let prevPage: number | null = null;
  let nextPage: number | null = null;

  doc.querySelectorAll('.btn-group-paging a').forEach((a) => {
    const text = a.textContent?.trim() || '';
    const href = a.getAttribute('href');
    if (text.includes('上頁')) {
      prevPage = extractPageNumberFromHref(href, isSearch);
    } else if (text.includes('下頁')) {
      nextPage = extractPageNumberFromHref(href, isSearch);
    }
  });

  const articles: ArticleSummary[] = [];
  const pinnedArticles: ArticleSummary[] = [];
  let inPinnedSection = false;

  const container = doc.querySelector('.r-list-container');
  if (container) {
    Array.from(container.children).forEach((child) => {
      if (child.classList.contains('r-list-sep')) {
        inPinnedSection = true;
        return;
      }
      if (!child.classList.contains('r-ent')) return;

      const pushRaw = child.querySelector('.nrec')?.textContent?.trim() || '';
      const titleLink = child.querySelector('.title a');
      const titleText = (titleLink?.textContent || child.querySelector('.title')?.textContent || '').trim();
      const href = titleLink?.getAttribute('href') || '';
      const author = child.querySelector('.meta .author')?.textContent?.trim() || '';
      const date = child.querySelector('.meta .date')?.textContent?.trim() || '';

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
  }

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

export function parseArticleDom(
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
  if (hardOver18 || (!over18Confirmed && isOver18Html(html))) {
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

  const doc = parseDom(html);
  const main = doc.querySelector('#main-content');
  if (!main) {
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
    };
  }

  let author = '';
  let title = '';
  let date = '';
  let parsedBoard = board;

  main.querySelectorAll('.article-metaline').forEach((el) => {
    const tag = el.querySelector('.article-meta-tag')?.textContent?.trim() || '';
    const val = el.querySelector('.article-meta-value')?.textContent?.trim() || '';
    if (tag === '作者') author = val.replace(/\s*\(\s*\)$/, '').trim();
    else if (tag === '標題') title = val;
    else if (tag === '時間') date = val;
  });

  main.querySelectorAll('.article-metaline-right').forEach((el) => {
    const tag = el.querySelector('.article-meta-tag')?.textContent?.trim() || '';
    const val = el.querySelector('.article-meta-value')?.textContent?.trim() || '';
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
  ): MediaItem => {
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

  const warningText =
    main.querySelector('.richcontent .warning-box, .warning-box')?.textContent?.trim() || undefined;

  // Walk body clone FIRST so body media precedes push media
  const bodyClone = main.cloneNode(true) as HTMLElement;
  bodyClone
    .querySelectorAll('.article-metaline, .article-metaline-right, .push, .richcontent, script, style')
    .forEach((n) => n.remove());

  const lines: ArticleLine[] = [{ segments: [] }];

  const appendTextToken = (text: string, colorClass?: string) => {
    const normalized = text.replace(/\r/g, '');
    const parts = normalized.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push({ segments: [] });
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

  const walk = (node: Node, inheritedColor?: string) => {
    if (node.nodeType === 3) {
      appendTextToken(node.textContent || '', inheritedColor);
      return;
    }
    if (node.nodeType === 1) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === 'br') {
        lines.push({ segments: [] });
        return;
      }
      if (tag === 'a') {
        const href = (el.getAttribute('href') || '').trim();
        const label = el.textContent?.trim() || href;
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
      const nextColor = filterAnsiClass(el.getAttribute('class')) || inheritedColor;
      el.childNodes.forEach((child) => walk(child, nextColor));
    }
  };

  bodyClone.childNodes.forEach((child) => walk(child));

  while (lines.length > 0 && lines[0].segments.length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].segments.length === 0) lines.pop();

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

  // Extract pushes after body
  const pushes: PushItem[] = [];
  let pushCount = 0;
  let booCount = 0;
  let arrowCount = 0;

  main.querySelectorAll('.push').forEach((p) => {
    const rawTag = p.querySelector('.push-tag')?.textContent?.trim() || '';
    const userId = p.querySelector('.push-userid')?.textContent?.trim() || '';
    if (!userId) return;

    const tag: PushTag = rawTag === '推' ? '推' : rawTag === '噓' ? '噓' : '→';
    if (tag === '推') pushCount++;
    else if (tag === '噓') booCount++;
    else arrowCount++;

    const rawContent = p.querySelector('.push-content')?.textContent || '';
    const content = rawContent.replace(/^:\s?/, '');
    const ipDatetime = p.querySelector('.push-ipdatetime')?.textContent?.trim() || '';
    const floor = pushes.length + 1;
    const segments = tokenizeTextWithUrls(content);
    const pushMedia: MediaItem[] = [];

    for (const seg of segments) {
      if (seg.type === 'image') {
        pushMedia.push(addMedia(seg.url, seg.originalUrl, 'push', floor, userId));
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
