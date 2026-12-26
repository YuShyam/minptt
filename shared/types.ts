export interface BoardInfo {
  name: string;
  nuser: number;
  nuserRaw: string;
  className: string;
  title: string;
}

export interface ArticleSummary {
  id: string;
  board: string;
  title: string;
  category: string | null;
  cleanTitle: string;
  isReply: boolean;
  author: string;
  date: string;
  pushRaw: string;
  pushScore: number;
  url: string;
  aid: string | null;
  isPinned: boolean;
  isDeleted: boolean;
}

export interface BoardPageResponse {
  board: string;
  page: number | null;
  prevPage: number | null;
  nextPage: number | null;
  query: string | null;
  articles: ArticleSummary[];
  pinnedArticles: ArticleSummary[];
  requiresOver18?: boolean;
}

export type RichSegment =
  | { type: 'text'; text: string; colorClass?: string }
  | { type: 'link'; url: string; label: string }
  | { type: 'image'; url: string; originalUrl: string }
  | { type: 'youtube'; videoId: string; url: string };

export interface ArticleLine {
  segments: RichSegment[];
  isQuote?: boolean;
  isSignature?: boolean;
  isMeta?: boolean;
}

export interface MediaItem {
  id: string;
  url: string;
  originalUrl: string;
  source: 'body' | 'push';
  floor?: number;
  author?: string;
}

export type PushTag = '推' | '噓' | '→';

export interface PushItem {
  floor: number;
  tag: PushTag;
  userId: string;
  content: string;
  segments: RichSegment[];
  ipDatetime: string;
  isOp: boolean;
  media: MediaItem[];
}

export interface ArticleDetail {
  id: string;
  board: string;
  aid: string | null;
  author: string;
  authorId: string;
  title: string;
  category: string | null;
  cleanTitle: string;
  date: string;
  url: string;
  lines: ArticleLine[];
  pushes: PushItem[];
  media: MediaItem[];
  stats: {
    total: number;
    push: number;
    boo: number;
    arrow: number;
    score: number;
  };
  truncatedWarning?: string;
  requiresOver18?: boolean;
}

export type BbsAuthStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected_guest'
  | 'logging_in'
  | 'needs_kick_confirm'
  | 'needs_2fa'
  | 'logged_in'
  | 'busy'
  | 'error';

export type PushType = 'push' | 'boo' | 'arrow';
