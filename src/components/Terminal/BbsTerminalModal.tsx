import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Plug,
  PowerOff,
  Send,
  Terminal,
  X,
} from 'lucide-react';
import { pttBbsSession } from '../../bbs/session';
import { useBbsSession } from '../../hooks/useBbsSession';
import type { ScreenCell } from '../../bbs/screen';

const FG_NORMAL = ['#1e293b', '#dc2626', '#16a34a', '#ca8a04', '#2563eb', '#c026d3', '#0891b2', '#d4d4d8'];
const FG_BRIGHT = ['#64748b', '#f87171', '#4ade80', '#fde047', '#60a5fa', '#f0abfc', '#22d3ee', '#ffffff'];
const BG_COLORS = ['#05070a', '#7f1d1d', '#14532d', '#713f12', '#1e3a8a', '#701a75', '#164e63', '#e4e4e7'];

function cellStyle(cell: ScreenCell, isCursor: boolean): React.CSSProperties {
  const fgIdx = cell.reverse ? cell.bg : cell.fg;
  const bgIdx = cell.reverse ? cell.fg : cell.bg;
  const fg = cell.bold && !cell.reverse ? FG_BRIGHT[fgIdx] : FG_NORMAL[fgIdx];
  const bg = BG_COLORS[bgIdx];

  if (isCursor) {
    return {
      color: '#05070a',
      backgroundColor: '#34d399',
    };
  }
  return {
    color: fg,
    backgroundColor: bgIdx === 0 && !cell.reverse ? 'transparent' : bg,
  };
}

interface BbsTerminalModalProps {
  open: boolean;
  onClose: () => void;
}

export function BbsTerminalModal({ open, onClose }: BbsTerminalModalProps) {
  const bbs = useBbsSession();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [inputLine, setInputLine] = useState('');
  const [fontSizePx, setFontSizePx] = useState(14);

  // Auto-connect when user opens Terminal Modal if disconnected
  useEffect(() => {
    if (open && bbs.status === 'disconnected') {
      pttBbsSession.connect().catch(() => {});
    }
  }, [open, bbs.status]);

  // Dynamically size font so 80 columns fit cleanly across phone, tablet, and desktop
  useEffect(() => {
    if (!open) return;
    const recalc = () => {
      const el = stageRef.current;
      if (!el) return;
      const w = el.clientWidth - 16;
      const h = el.clientHeight - 16;
      // Approximate monospace char width ~0.605 * fontSize, line-height ~1.22 * fontSize
      const byWidth = w / (80 * 0.61);
      const byHeight = h / (24 * 1.24);
      setFontSizePx(Math.max(7.2, Math.min(18, Math.min(byWidth, byHeight))));
    };
    recalc();
    window.addEventListener('resize', recalc);
    return () => window.removeEventListener('resize', recalc);
  }, [open]);

  // Desktop keyboard pass-through when input bar is not focused
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (bbs.status === 'disconnected') return;

      let seq: string | null = null;
      if (e.ctrlKey && e.key.length === 1) {
        const code = e.key.toUpperCase().charCodeAt(0) - 64;
        if (code >= 1 && code <= 26) {
          seq = String.fromCharCode(code);
        }
      } else if (e.key === 'ArrowUp') seq = '\x1b[A';
      else if (e.key === 'ArrowDown') seq = '\x1b[B';
      else if (e.key === 'ArrowRight') seq = '\x1b[C';
      else if (e.key === 'ArrowLeft') seq = '\x1b[D';
      else if (e.key === 'Enter') seq = '\r';
      else if (e.key === 'Backspace') seq = '\x7f';
      else if (e.key === 'PageUp') seq = '\x1b[5~';
      else if (e.key === 'PageDown') seq = '\x1b[6~';
      else if (e.key === 'Home') seq = '\x1b[1~';
      else if (e.key === 'End') seq = '\x1b[4~';
      else if (e.key.length === 1 && !e.metaKey && !e.altKey) {
        seq = e.key;
      }

      if (seq !== null) {
        e.preventDefault();
        pttBbsSession.sendRaw(seq);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, bbs.status, onClose]);

  if (!open) return null;

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputLine) {
      pttBbsSession.sendRaw('\r');
      return;
    }
    pttBbsSession.sendRaw(`${inputLine}\r`);
    setInputLine('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#05070a] text-slate-100"
      role="dialog"
      aria-modal="true"
    >
      {/* Top Bar */}
      <div className="pt-safe flex items-center justify-between border-b border-white/10 bg-[#0b0f17] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Terminal className="h-4 w-4 shrink-0 text-emerald-400" />
          <span className="text-xs font-bold">PTT BBS 原生終端機 (80×24)</span>
          <span
            className={`max-w-[52vw] truncate rounded-full px-2 py-0.5 text-[10px] font-semibold sm:max-w-none ${
              bbs.status === 'logged_in'
                ? 'bg-emerald-500/20 text-emerald-300'
                : bbs.status === 'connected_guest'
                  ? 'bg-sky-500/20 text-sky-300'
                  : bbs.status === 'error'
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'bg-white/10 text-slate-300'
            }`}
          >
            {bbs.statusMessage}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {bbs.status === 'disconnected' || bbs.status === 'error' ? (
            <button
              type="button"
              onClick={() => pttBbsSession.connect().catch(() => {})}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-bold text-slate-950"
            >
              <Plug className="h-3.5 w-3.5" />
              連線
            </button>
          ) : (
            <button
              type="button"
              onClick={() => pttBbsSession.disconnect()}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/30"
            >
              <PowerOff className="h-3.5 w-3.5" />
              斷線
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
            title="關閉終端機 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 80x24 ANSI Screen Stage */}
      <div
        ref={stageRef}
        className="flex flex-1 items-center justify-center overflow-hidden bg-[#05070a] p-2"
      >
        <div
          className="select-text rounded-xl border border-white/10 bg-black p-2 shadow-2xl"
          style={{
            fontFamily:
              '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, "PingFang TC", "Noto Sans Mono CJK TC", monospace',
            fontSize: `${fontSizePx}px`,
            lineHeight: 1.2,
            letterSpacing: '0px',
            whiteSpace: 'pre',
          }}
        >
          {bbs.rows.map((row, rIdx) => (
            <div key={rIdx} className="h-[1.2em]">
              {row.map((cell, cIdx) => {
                if (cell.width === 0) return null;
                const isCur = bbs.cursor.row === rIdx && bbs.cursor.col === cIdx;
                return (
                  <span key={cIdx} style={cellStyle(cell, isCur)}>
                    {cell.char}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Mobile & Tablet Touch-Friendly Virtual BBS Controls */}
      <div className="pb-safe border-t border-white/10 bg-[#0b0f17] px-3 py-2.5">
        <div className="mx-auto max-w-3xl space-y-2">
          {/* Quick Command Keys */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto text-[11px] font-semibold sm:flex-wrap sm:justify-center">
            {[
              { id: 'up', label: '', aria: '上', seq: '\x1b[A', icon: ArrowUp },
              { id: 'down', label: '', aria: '下', seq: '\x1b[B', icon: ArrowDown },
              { id: 'left', label: '返回', aria: '左返回', seq: '\x1b[D', icon: ArrowLeft },
              { id: 'right', label: '進入', aria: '右進入', seq: '\x1b[C', icon: ArrowRight },
              { id: 'enter', label: 'Enter', aria: 'Enter', seq: '\r', icon: CornerDownLeft },
              { id: 'space', label: '翻頁 Space', aria: '翻頁', seq: ' ' },
              { id: 'end', label: 'End 末頁', aria: '末頁', seq: '\x1b[4~' },
              { id: 'board', label: 's 進板', aria: '進板', seq: 's' },
              { id: 'push', label: 'X 推文', aria: '推文', seq: 'X' },
              { id: 'post', label: 'Ctrl+P 發文', aria: '發文', seq: '\x10' },
              { id: 'save', label: 'Ctrl+X 存檔', aria: '存檔', seq: '\x18' },
              { id: 'search', label: '/ 搜尋', aria: '搜尋', seq: '/' },
              { id: 'quit', label: 'q 離開', aria: '離開', seq: 'q' },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                aria-label={btn.aria}
                onClick={() => pttBbsSession.sendRaw(btn.seq)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/8 px-2.5 py-1.5 text-slate-200 transition hover:bg-white/15 active:scale-95 active:bg-emerald-500/30"
              >
                {btn.icon && <btn.icon className="h-3.5 w-3.5" />}
                {btn.label && <span>{btn.label}</span>}
              </button>
            ))}
          </div>

          {/* Text / Chinese Input Bar for Mobile */}
          <form onSubmit={handleSendText} className="flex items-center gap-2">
            <input
              type="text"
              value={inputLine}
              onChange={(e) => setInputLine(e.target.value)}
              placeholder="輸入中文、帳號、看板或指令後按送出（會自動附帶 Enter）..."
              className="flex-1 rounded-xl border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950"
            >
              <Send className="h-3.5 w-3.5" />
              送出
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
