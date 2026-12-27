import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  LogIn,
  PenSquare,
  Reply,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { pttBbsSession } from '../../bbs/session';
import { aidToArticleId, articleIdToAid, getBig5ByteLength } from '../../../shared/aid';
import { useBbsSession } from '../../hooks/useBbsSession';
import { useBackHandler } from '../../lib/backButton';
import {
  DEMO_APP_DOWNLOAD_URL,
  DEMO_READONLY_NOTICE,
  isDemoMode,
} from '../../lib/demoMode';

export type PostComposerTarget =
  | { kind: 'post'; board: string }
  | { kind: 'reply'; board: string; aid: string; originalTitle: string };

export interface PublishedArticleInfo {
  board: string;
  title: string;
  author: string;
  aid?: string;
  articleId?: string;
}

interface PostComposerModalProps {
  target: PostComposerTarget | null;
  onClose: () => void;
  onOpenLogin: () => void;
  onPublished: (info: PublishedArticleInfo) => void;
}

const QUICK_CATEGORIES = ['閒聊', '討論', '問題', '心得', '情報', '新聞', '分享'];

interface DraftPayload {
  category: string;
  title: string;
  body: string;
  quoteOriginal: boolean;
}

function getDraftKey(target: PostComposerTarget): string {
  return target.kind === 'reply'
    ? `minptt_draft_reply_${target.board.toLowerCase()}_${target.aid}`
    : `minptt_draft_post_${target.board.toLowerCase()}`;
}

export function PostComposerModal({
  target,
  onClose,
  onOpenLogin,
  onPublished,
}: PostComposerModalProps) {
  const bbs = useBbsSession();
  const [category, setCategory] = useState('閒聊');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [quoteOriginal, setQuoteOriginal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultReplyTitle = useMemo(() => {
    if (!target || target.kind !== 'reply') return '';
    return /^Re:/i.test(target.originalTitle)
      ? target.originalTitle
      : `Re: ${target.originalTitle}`;
  }, [target]);

  // Restore saved draft whenever composer opens for a target
  useEffect(() => {
    if (!target) return;
    setError(null);
    setSubmitting(false);
    try {
      const raw = window.localStorage.getItem(getDraftKey(target));
      if (raw) {
        const draft = JSON.parse(raw) as Partial<DraftPayload>;
        setCategory(typeof draft.category === 'string' ? draft.category : '閒聊');
        setTitle(
          typeof draft.title === 'string'
            ? draft.title
            : target.kind === 'reply'
              ? defaultReplyTitle
              : '',
        );
        setBody(typeof draft.body === 'string' ? draft.body : '');
        setQuoteOriginal(Boolean(draft.quoteOriginal));
        return;
      }
    } catch {
      // ignore corrupted draft
    }
    setCategory('閒聊');
    setTitle(target.kind === 'reply' ? defaultReplyTitle : '');
    setBody('');
    setQuoteOriginal(false);
  }, [target, defaultReplyTitle]);

  // Persist draft automatically while typing
  useEffect(() => {
    if (!target) return;
    const key = getDraftKey(target);
    const hasContent =
      body.trim().length > 0 ||
      (target.kind === 'post' && title.trim().length > 0) ||
      (target.kind === 'reply' && title.trim() !== defaultReplyTitle.trim());

    const timer = setTimeout(() => {
      try {
        if (hasContent) {
          const payload: DraftPayload = { category, title, body, quoteOriginal };
          window.localStorage.setItem(key, JSON.stringify(payload));
        } else {
          window.localStorage.removeItem(key);
        }
      } catch {
        // ignore storage quota errors
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [target, category, title, body, quoteOriginal, defaultReplyTitle]);

  // Android Back & Escape close
  useBackHandler(Boolean(target), () => {
    if (!submitting) onClose();
  });

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, submitting, onClose]);

  if (!target) return null;

  const isReply = target.kind === 'reply';
  const lineCount = body ? body.split('\n').length : 0;
  const charCount = body.trim().length;
  const effectiveTitle =
    !isReply && category && !title.trim().startsWith('[')
      ? `[${category}] ${title.trim()}`
      : title.trim();
  const titleBytes = getBig5ByteLength(effectiveTitle);
  const titleTooLong = titleBytes > 44;
  const demoMode = isDemoMode();
  const needsLogin = !demoMode && !bbs.isAuthenticated && !bbs.hasSavedCredentials;

  const handleClearDraft = () => {
    try {
      window.localStorage.removeItem(getDraftKey(target));
    } catch {
      // ignore
    }
    setTitle(isReply ? defaultReplyTitle : '');
    setBody('');
    setQuoteOriginal(false);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (demoMode || needsLogin) {
      onOpenLogin();
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      let publishedMeta: { aid?: string; articleId?: string } | undefined;
      let finalTitle: string;
      if (isReply) {
        const cleanTitle = title.trim();
        const customTitle =
          cleanTitle && cleanTitle !== defaultReplyTitle.trim() ? cleanTitle : undefined;
        finalTitle = cleanTitle || defaultReplyTitle.trim();
        publishedMeta = await pttBbsSession.replyArticle({
          board: target.board,
          aid: target.aid,
          title: customTitle,
          body,
          quoteOriginal,
        });
      } else {
        finalTitle = effectiveTitle;
        publishedMeta = await pttBbsSession.postArticle({
          board: target.board,
          category,
          title,
          body,
        });
      }
      try {
        window.localStorage.removeItem(getDraftKey(target));
      } catch {
        // ignore
      }
      const rawAid = publishedMeta?.aid?.trim();
      const rawArticleId = publishedMeta?.articleId?.trim();
      const resolvedAid = rawAid
        ? rawAid.startsWith('#')
          ? rawAid
          : `#${rawAid}`
        : rawArticleId
          ? articleIdToAid(rawArticleId) ?? undefined
          : undefined;
      const resolvedArticleId =
        rawArticleId || (resolvedAid ? aidToArticleId(resolvedAid) ?? undefined : undefined);
      const resolvedAuthor = pttBbsSession.getSnapshot().username || bbs.username || '';
      onPublished({
        board: target.board,
        title: finalTitle,
        author: resolvedAuthor,
        ...(resolvedAid ? { aid: resolvedAid } : {}),
        ...(resolvedArticleId ? { articleId: resolvedArticleId } : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : isReply ? '回文失敗，請稍後再試' : '發文失敗，請稍後再試');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex h-full w-full flex-col bg-[var(--bg-surface)] sm:h-[85vh] sm:max-h-[720px] sm:max-w-xl sm:overflow-hidden sm:rounded-2xl sm:border sm:border-[var(--border-strong)] sm:shadow-2xl"
      >
        {/* Top Bar */}
        <div className="pt-safe flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="關閉撰文視窗"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition active:scale-95 hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <X className="h-4.5 w-4.5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {isReply ? (
                  <Reply className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" />
                ) : (
                  <PenSquare className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" />
                )}
                <h2 className="truncate text-sm font-bold text-[var(--text-primary)]">
                  {isReply ? `回覆文章 · ${target.board}` : `發表文章 · ${target.board}`}
                </h2>
              </div>
              {bbs.isAuthenticated && bbs.username && (
                <p className="truncate text-[0.6875rem] text-[var(--text-muted)]">
                  以 {bbs.username} 身份送出
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {(body.trim() || (!isReply && title.trim())) && !submitting && (
              <button
                type="button"
                onClick={handleClearDraft}
                title="清除草稿"
                aria-label="清除草稿"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] transition active:scale-95 hover:bg-rose-500/10 hover:text-rose-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              disabled={
                demoMode || submitting || (!isReply && !title.trim()) || !body.trim() || titleTooLong
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-bold text-[var(--accent-fg)] transition active:scale-95 hover:brightness-110 disabled:opacity-40"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  送出中
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  發表
                </>
              )}
            </button>
          </div>
        </div>

        {/* Body Area */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
          {demoMode && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              <span>{DEMO_READONLY_NOTICE}</span>
              <a
                href={DEMO_APP_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[0.75rem] font-bold text-[var(--accent-fg)]"
              >
                <Download className="h-3.5 w-3.5" />
                下載 App
              </a>
            </div>
          )}

          {needsLogin && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <span>發表或回覆文章需要先登入 PTT 帳號</span>
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[0.75rem] font-bold text-[var(--accent-fg)]"
              >
                <LogIn className="h-3.5 w-3.5" />
                登入
              </button>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Category Quick Chips (New Post only) */}
          {!isReply && (
            <div>
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[0.75rem]">
                {QUICK_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory((cur) => (cur === cat ? '' : cat))}
                    className={`shrink-0 rounded-full px-2.5 py-1 font-medium transition ${
                      category === cat
                        ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    [{cat}]
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Title Input */}
          <div
            className={`flex items-center gap-2 rounded-xl border bg-[var(--bg-app)] px-3 py-2 focus-within:border-[var(--accent)] ${
              titleTooLong ? 'border-rose-500/60' : 'border-[var(--border-subtle)]'
            }`}
          >
            {!isReply && category && !title.trim().startsWith('[') && (
              <span className="shrink-0 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--accent-strong)]">
                [{category}]
              </span>
            )}
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isReply ? '文章標題' : '輸入文章標題...'}
              disabled={submitting}
              className="min-w-0 flex-1 bg-transparent text-sm font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <span
              className={`font-mono-num shrink-0 text-[0.6875rem] ${
                titleTooLong ? 'font-bold text-rose-400' : 'text-[var(--text-muted)]'
              }`}
            >
              {titleBytes}/44B
            </span>
          </div>

          {/* Reply Quote Toggle */}
          {isReply && (
            <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]/70 px-3.5 py-2">
              <span className="text-xs text-[var(--text-secondary)]">
                送出時自動附加原文引文
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={quoteOriginal}
                onClick={() => setQuoteOriginal((v) => !v)}
                className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  quoteOriginal ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    quoteOriginal ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Body Textarea */}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              isReply
                ? '寫下你的回文內容（支援自動保存草稿）...'
                : '輸入文章內文（支援自動保存草稿）...'
            }
            disabled={submitting}
            className="min-h-[240px] flex-1 resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5 text-[0.9375rem] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        {/* Footer status */}
        <div className="pb-safe flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-2 text-[0.6875rem] text-[var(--text-muted)]">
          <span>草稿自動儲存於本機</span>
          <span className="font-mono-num">
            {lineCount} 行 · {charCount} 字
          </span>
        </div>
      </form>
    </div>
  );
}
