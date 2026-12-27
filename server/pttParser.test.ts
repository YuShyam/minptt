import { describe, expect, it } from 'vitest';
import { parseArticle, parseBoardPage, parseHotBoards, parsePushDelta } from './pttParser.js';

describe('pttParser', () => {
  it('parses hotboards HTML cleanly', () => {
    const html = `
      <div class="b-ent">
        <a class="board" href="/bbs/Gossiping/index.html">
          <div class="board-name">Gossiping</div>
          <div class="board-nuser"><span class="hl f6">12345</span></div>
          <div class="board-class">綜合</div>
          <div class="board-title">◎[八卦] 歡迎來到八卦板</div>
        </a>
      </div>
      <div class="b-ent">
        <a class="board" href="/bbs/C_Chat/index.html">
          <div class="board-name">C_Chat</div>
          <div class="board-nuser"><span class="hl f1">HOT</span></div>
          <div class="board-class">閒談</div>
          <div class="board-title">◎[希洽] 動漫綜合討論</div>
        </a>
      </div>
    `;
    const boards = parseHotBoards(html);
    expect(boards).toHaveLength(2);
    expect(boards[0]).toEqual({
      name: 'Gossiping',
      nuser: 12345,
      nuserRaw: '12345',
      className: '綜合',
      title: '◎[八卦] 歡迎來到八卦板',
    });
    expect(boards[1].nuser).toBe(100);
  });

  it('parses board page with pinned separator, deleted entries, and pagination', () => {
    const html = `
      <div class="btn-group btn-group-paging">
        <a class="btn wide" href="/bbs/Gossiping/index1.html">最舊</a>
        <a class="btn wide" href="/bbs/Gossiping/index39119.html">&lsaquo; 上頁</a>
        <a class="btn wide disabled">下頁 &rsaquo;</a>
        <a class="btn wide" href="/bbs/Gossiping/index.html">最新</a>
      </div>
      <div class="r-list-container action-bar-margin bbs-screen">
        <div class="r-ent">
          <div class="nrec"><span class="hl f1">爆</span></div>
          <div class="title"><a href="/bbs/Gossiping/M.1798289700.A.123.html">[問卦] 舊一篇</a></div>
          <div class="meta"><div class="author">alice</div><div class="date">12/26</div></div>
        </div>
        <div class="r-ent">
          <div class="nrec"><span class="hl f0">X2</span></div>
          <div class="title"><a href="/bbs/Gossiping/M.1798289718.A.B98.html">Re: [新聞] 最新一篇</a></div>
          <div class="meta"><div class="author">bob</div><div class="date">12/26</div></div>
        </div>
        <div class="r-ent">
          <div class="nrec"></div>
          <div class="title">(本文已被刪除) [charlie]</div>
          <div class="meta"><div class="author">-</div><div class="date">12/26</div></div>
        </div>
        <div class="r-list-sep"></div>
        <div class="r-ent">
          <div class="nrec"></div>
          <div class="title"><a href="/bbs/Gossiping/M.1700000001.A.001.html">[公告] 板規</a></div>
          <div class="meta"><div class="author">mod</div><div class="date"> 1/01</div></div>
        </div>
      </div>
    `;
    const res = parseBoardPage(html, 'Gossiping');
    expect(res.prevPage).toBe(39119);
    expect(res.nextPage).toBeNull();
    expect(res.pinnedArticles).toHaveLength(1);
    expect(res.pinnedArticles[0].isPinned).toBe(true);
    expect(res.articles).toHaveLength(3);
    // Reversed so newest regular article comes first
    expect(res.articles[0].isDeleted).toBe(true);
    expect(res.articles[1].title).toBe('Re: [新聞] 最新一篇');
    expect(res.articles[1].isReply).toBe(true);
    expect(res.articles[1].pushScore).toBe(-20);
    expect(res.articles[2].pushScore).toBe(100);
    expect(res.articles[2].category).toBe('問卦');
  });

  it('parses article body safely without XSS, extracts media, and annotates OP pushes', () => {
    const html = `
      <div id="main-content" class="bbs-screen bbs-content">
        <div class="article-metaline"><span class="article-meta-tag">作者</span><span class="article-meta-value">alice (小艾)</span></div>
        <div class="article-metaline-right"><span class="article-meta-tag">看板</span><span class="article-meta-value">Gossiping</span></div>
        <div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[問卦] 測試圖片與影片</span></div>
        <div class="article-metaline"><span class="article-meta-tag">時間</span><span class="article-meta-value">Sat Dec 26 21:00:00 2026</span></div>
        <script>alert('xss')</script>
        內文第一行 <span class="f3 hl">亮黃色重點</span>
        圖片在這：<a href="https://imgur.com/AbCdEf1">https://imgur.com/AbCdEf1</a>
        影片在這：<a href="https://youtu.be/dQw4w9WgXcQ">https://youtu.be/dQw4w9WgXcQ</a>
        --
        <span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 1.2.3.4</span>
        <div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">bob</span><span class="f3 push-content">: 支援圖片 https://i.imgur.com/XyZ1234.png</span><span class="push-ipdatetime"> 12/26 21:01</span></div>
        <div class="push"><span class="f1 hl push-tag">→ </span><span class="f3 hl push-userid">alice</span><span class="f3 push-content">: 感謝支援！</span><span class="push-ipdatetime"> 12/26 21:02</span></div>
        <div class="push"><span class="f1 hl push-tag">噓 </span><span class="f3 hl push-userid">troll</span><span class="f3 push-content">: 樓下怎麼看</span><span class="push-ipdatetime"> 12/26 21:03</span></div>
      </div>
    `;
    const art = parseArticle(html, 'Gossiping', 'M.1798289718.A.B98');
    expect(art.authorId).toBe('alice');
    expect(art.category).toBe('問卦');
    expect(art.aid).toMatch(/^#[0-9A-Za-z\-_]{8}$/);
    // Script tag stripped
    const allText = art.lines
      .flatMap((l) => l.segments)
      .filter((s) => s.type === 'text')
      .map((s) => s.text)
      .join('');
    expect(allText).not.toContain('alert');
    expect(allText).toContain('亮黃色重點');

    // Media extracted from both body and push
    expect(art.media).toHaveLength(2);
    expect(art.media[0].url).toBe('https://i.imgur.com/AbCdEf1.jpg');
    expect(art.media[0].source).toBe('body');
    expect(art.media[1].url).toBe('https://i.imgur.com/XyZ1234.png');
    expect(art.media[1].source).toBe('push');
    expect(art.media[1].floor).toBe(1);

    // YouTube detected
    const hasYt = art.lines.some((l) => l.segments.some((s) => s.type === 'youtube' && s.videoId === 'dQw4w9WgXcQ'));
    expect(hasYt).toBe(true);

    // Pushes parsed with OP badge and stats
    expect(art.stats).toEqual({ total: 3, push: 1, boo: 1, arrow: 1, score: 0 });
    expect(art.pushes[1].isOp).toBe(true);
    expect(art.pushes[0].isOp).toBe(false);
  });

  it('detects inline /ask/over18 gate when over18Confirmed is false and strips empty author parens', () => {
    const gatedHtml = `<head><script>if(document.cookie.indexOf('over18=1')===-1){location='https://www.ptt.cc/ask/over18?from=/bbs/Gossiping/index.html'}</script></head><div class="r-list-container"></div>`;
    expect(parseBoardPage(gatedHtml, 'Gossiping', null, null, false).requiresOver18).toBe(true);
    expect(parseBoardPage(gatedHtml, 'Gossiping', null, null, true).requiresOver18).toBeUndefined();

    const emptyNickHtml = `<div id="main-content"><div class="article-metaline"><span class="article-meta-tag">作者</span><span class="article-meta-value">srx080578 ()</span></div></div>`;
    expect(parseArticle(emptyNickHtml, 'Gossiping', 'M.1798289718.A.B98', true).author).toBe('srx080578');
  });

  it('recovers author/date, preserves b0..b7 ANSI classes, and sets hasAnsiArt on metaline-stripped NBA boxscore HTML', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>閱讀文章 - 看板 NBA - 批踢踢實業坊</title>
        </head>
        <body>
          <div id="topbar"><a class="board" href="/bbs/NBA/index.html"><span class="board-label">看板 </span>NBA</a></div>
          <div id="main-content" class="bbs-screen bbs-content">
<span class="f0 b4">◤</span><span class="f4 b4 hl">╱╱╱</span> <span class="f0 b3">◤</span><span class="f3 b3 hl">╱╱╱</span>
<span class="f4 b4 hl">█◣█  </span> <span class="f3 b3 hl">▊▊█  </span>
<span class="f4">╭──────────────┬──────────────────────╮</span>
<span class="f4">│</span><span class="f3 b4 hl">ARENA STATS                 </span><span class="f4">│</span><span class="f3 b5 hl">Nuggets                                     </span><span class="f4">│</span>
<span class="f4">│</span><span class="f2">                            </span><span class="f4">│</span><span class="f0 b7"> Warriors                                   </span><span class="f4">│</span>
<span class="f4">└──────────────┴──────────────────────┘</span>
<span class="b1 hl"> Denver Nuggets        (16-12)                                                  </span>
<span class="b2 hl">PLAYERS        P  MIN  FGM-A 3PM-A FTM-A +/- OR DR TR AS PF ST TO BS BA PTS EFF </span>
<span class="b5 hl">N. Jokic       C 36:21  8-13 </span><span class="f2 b5 hl">  0-3</span><span class="b5 hl">   6-9  +6  6  8 </span><span class="f1 b5 hl">14</span><span class="b5 hl"> </span><span class="f1 b5 hl">14</span><span class="b5 hl">  2  3  5  1  0 </span><span class="f3 b5 hl"> 22</span><span class="b5 hl"> </span><span class="f1 b5 hl"> 41</span><span class="b5 hl"> </span>
<span class="b0 f6 hl">Dark canvas cell</span><span class="b6 f0">Cyan bg cell</span>
--
<span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 220.132.32.225 (臺灣)
</span><span class="f2">※ 文章網址: <a href="https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html">https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html</a>
</span><span class="f2">※ 編輯: jason911152 (220.132.32.225 臺灣), 12/26/2026 14:05:55
</span><div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">blackheart33</span><span class="f3 push-content">: 失守附加賽了</span><span class="push-ipdatetime"> 12/26 14:05</span></div><span class="f2">※ </span><span class="f2 hl">steven183</span><span class="f2">:轉錄至看板 G-S-WARRIORS</span>                               12/26 14:06
<div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">jason911152 </span><span class="f3 push-content">: 感謝大家收看 Box</span><span class="push-ipdatetime"> 12/26 14:07</span></div></div>
        </body>
      </html>
    `;

    const art = parseArticle(html, 'NBA', 'M.1798265140.A.C62', true);
    expect(art.aid).toBe('#1hBraqnY');
    expect(art.board).toBe('NBA');
    // Generic <title>閱讀文章 - 看板 NBA - 批踢踢實業坊</title> is ignored so UI can merge board summary
    expect(art.title).toBe('');
    expect(art.cleanTitle).toBe('');
    // Author recovered from `※ 編輯:` (not confused by `※ steven183:轉錄至看板`)
    expect(art.author).toBe('jason911152');
    expect(art.authorId).toBe('jason911152');
    // Date recovered deterministically from M.1798265140.A.C62 in Asia/Taipei (UTC+8)
    expect(art.date).toBe('Sat Dec 26 14:05:40 2026');
    expect(art.hasAnsiArt).toBe(true);

    // All b0..b7 background and hl classes preserved on RichSegment
    const colorClasses = new Set(
      art.lines
        .flatMap((l) => l.segments)
        .filter((s) => s.type === 'text' && s.colorClass)
        .map((s) => (s.type === 'text' ? s.colorClass : '')),
    );
    expect(colorClasses.has('f0 b4')).toBe(true);
    expect(colorClasses.has('f4 b4 hl')).toBe(true);
    expect(colorClasses.has('f0 b3')).toBe(true);
    expect(colorClasses.has('f3 b3 hl')).toBe(true);
    expect(colorClasses.has('f3 b4 hl')).toBe(true);
    expect(colorClasses.has('f3 b5 hl')).toBe(true);
    expect(colorClasses.has('f0 b7')).toBe(true);
    expect(colorClasses.has('b1 hl')).toBe(true);
    expect(colorClasses.has('b2 hl')).toBe(true);
    expect(colorClasses.has('b5 hl')).toBe(true);
    expect(colorClasses.has('f1 b5 hl')).toBe(true);
    expect(colorClasses.has('b0 f6 hl')).toBe(true);
    expect(colorClasses.has('b6 f0')).toBe(true);

    // OP badge works after author recovery from `※ 編輯:`
    expect(art.pushes).toHaveLength(2);
    expect(art.pushes[0].isOp).toBe(false);
    expect(art.pushes[1].userId).toBe('jason911152');
    expect(art.pushes[1].isOp).toBe(true);

    // Crosspost footer line is annotated as metadata
    const crosspostLine = art.lines.find((l) =>
      l.segments.some((s) => s.type === 'text' && s.text.includes('轉錄至看板')),
    );
    expect(crosspostLine?.isMeta).toBe(true);
  });

  it('recovers title from og:title, <title>, and plain-text headers while keeping empty string when truly absent', () => {
    const ogHtml = `
      <html>
        <head>
          <meta property="og:title" content="[BOX ] Nuggets 116:108 Warriors ">
          <title>[BOX ] Nuggets 116:108 Warriors - 看板 NBA - 批踢踢實業坊</title>
        </head>
        <body><div id="main-content">簡單文字內容</div></body>
      </html>
    `;
    const ogArt = parseArticle(ogHtml, 'NBA', 'M.1798265140.A.C62', true);
    expect(ogArt.title).toBe('[BOX ] Nuggets 116:108 Warriors');
    expect(ogArt.category).toBe('BOX');
    expect(ogArt.cleanTitle).toBe('[BOX ] Nuggets 116:108 Warriors');
    expect(ogArt.author).toBe('');
    expect(ogArt.hasAnsiArt).toBe(false);

    const docTitleHtml = `
      <html>
        <head>
          <title>看板 NBA - [情報] 季後賽對戰表 - 看板 NBA - 批踢踢實業坊</title>
        </head>
        <body>
          <div id="main-content">
            內容
            --
            <span class="f2">※ 編輯: modUser (1.2.3.4 臺灣), 12/26/2026 14:05:55</span>
          </div>
        </body>
      </html>
    `;
    const docArt = parseArticle(docTitleHtml, 'NBA', 'custom-id', true);
    expect(docArt.title).toBe('[情報] 季後賽對戰表');
    expect(docArt.category).toBe('情報');
    expect(docArt.author).toBe('modUser');
    // Falls back to footer edit timestamp when articleId has no Unix timestamp
    expect(docArt.date).toBe('12/26/2026 14:05:55');

    const plainHeaderHtml = `
      <div id="main-content">
作者: plainAuthor (測試暱稱) 看板: NBA
標題: [討論] 無 metaline 純文字標頭
時間: Sat Dec 26 16:30:00 2026

內文第一行
      </div>
    `;
    const plainArt = parseArticle(plainHeaderHtml, 'NBA', 'M.1798265140.A.C62', true);
    expect(plainArt.author).toBe('plainAuthor (測試暱稱)');
    expect(plainArt.authorId).toBe('plainAuthor');
    expect(plainArt.title).toBe('[討論] 無 metaline 純文字標頭');
    expect(plainArt.date).toBe('Sat Dec 26 16:30:00 2026');
  });

  it('detects wide aligned plain-text boxscore tables, merges nested ANSI spans, and avoids false positives on prose', () => {
    const tableHtml = `
      <div id="main-content">
PLAYERS        P  MIN  FGM-A 3PM-A FTM-A +/- OR DR TR AS PTS EFF
D. Jones Jr.   F 33:23  3-11   1-3   3-5 +11  6  2  8  0  10  12
C. Johnson     F 32:26  6-11   1-5   2-2  +2  1  4  5  2  15  19
N. Jokic       C 36:21  8-13   0-3   6-9  +6  6  8 14 14  22  41
<span class="b4"><span class="f3 hl">Nested ANSI</span></span>
      </div>
    `;
    const tableArt = parseArticle(tableHtml, 'NBA', 'M.1798265140.A.C62', true);
    expect(tableArt.hasAnsiArt).toBe(true);
    const nestedSeg = tableArt.lines
      .flatMap((l) => l.segments)
      .find((s) => s.type === 'text' && s.text === 'Nested ANSI');
    expect(nestedSeg && nestedSeg.type === 'text' ? nestedSeg.colorClass : '').toBe('f3 b4 hl');

    const proseWithDividerHtml = `
      <div id="main-content">
        這是一篇普通的心得文章，沒有任何表格或 ANSI 圖形。
        ────────────────────────
        第二段普通文字內容，即使很長也不會被誤判為寬表格或 ANSI 進板圖。
        --
        ██████ 簽名檔不應該觸發正文 ANSI 模式 ██████
        <span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc)</span>
      </div>
    `;
    const proseArt = parseArticle(proseWithDividerHtml, 'Gossiping', 'M.1798289718.A.B98', true);
    expect(proseArt.hasAnsiArt).toBe(false);
  });

  it('treats invalid href URLs as text and prevents duplicate push image id collisions', () => {
    const html = `
      <div id="main-content">
        <a href="https://[::invalid">無效連結</a>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">a</span><span class="push-content">: https://i.imgur.com/same01.png</span><span class="push-ipdatetime"> 12/27 11:00</span></div>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">b</span><span class="push-content">: https://i.imgur.com/same01.png</span><span class="push-ipdatetime"> 12/27 11:01</span></div>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">c</span><span class="push-content">: https://i.imgur.com/next02.png</span><span class="push-ipdatetime"> 12/27 11:02</span></div>
      </div>
    `;
    const parsed = parseArticle(html, 'Test', 'M.1798289718.A.B98', true);
    const nonBlankSegs = parsed.lines
      .flatMap((l) => l.segments)
      .filter((s) => !(s.type === 'text' && !s.text.trim()));
    expect(nonBlankSegs).toEqual([{ type: 'text', text: '無效連結' }]);
    expect(parsed.media.map((m) => m.id)).toEqual(['push-0', 'push-1']);
    expect(parsed.pushes[1].media[0].id).toBe('push-0');
    expect(parsed.pushes[2].media[0].id).toBe('push-1');
  });

  it('parses incremental /poll contentHtml push deltas with sequential floors, OP badge, and media dedup', () => {
    const deltaHtml = `
      <div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">alice</span><span class="f3 push-content">: 補圖 https://i.imgur.com/dup01.png https://i.imgur.com/new02.png</span><span class="push-ipdatetime"> 12/27 21:05</span></div>
      <div class="push"><span class="f1 hl push-tag">→ </span><span class="f3 hl push-userid">bob</span><span class="f3 push-content">: 即時推文</span><span class="push-ipdatetime"> 12/27 21:06</span></div>
    `;
    const res = parsePushDelta(
      deltaHtml,
      'alice',
      5,
      new Set(['https://i.imgur.com/dup01.png']),
      1,
    );
    expect(res.pushes).toHaveLength(2);
    expect(res.pushes[0]).toMatchObject({
      floor: 6,
      tag: '推',
      userId: 'alice',
      isOp: true,
    });
    expect(res.pushes[1]).toMatchObject({
      floor: 7,
      tag: '→',
      userId: 'bob',
      isOp: false,
      content: '即時推文',
    });
    expect(res.media.map((m) => m.url)).toEqual(['https://i.imgur.com/new02.png']);
  });
});
