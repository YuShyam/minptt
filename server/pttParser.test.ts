import { describe, expect, it } from 'vitest';
import { parseArticle, parseBoardPage, parseHotBoards } from './pttParser.js';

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
});
