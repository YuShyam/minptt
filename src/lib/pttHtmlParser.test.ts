// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { parseArticleDom, parseBoardPageDom, parseHotBoardsDom } from './pttHtmlParser';

describe('pttHtmlParser (zero-server browser/Capacitor DOMParser)', () => {
  it('parses hotboards cleanly without Node/cheerio', () => {
    const html = `
      <div class="b-ent">
        <a class="board" href="/bbs/Stock/index.html">
          <div class="board-name">Stock</div>
          <div class="board-nuser"><span class="hl f1">2500</span></div>
          <div class="board-class">學術</div>
          <div class="board-title">◎[股票] 股板</div>
        </a>
      </div>
    `;
    const boards = parseHotBoardsDom(html);
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ name: 'Stock', nuser: 2500, className: '學術' });
  });

  it('detects over18 inline script gate when over18Confirmed is false', () => {
    const gated = `<head><script>if(document.cookie.indexOf('over18=1')===-1){location='https://www.ptt.cc/ask/over18?from=/bbs/Gossiping/index.html'}</script></head><div class="r-list-container"></div>`;
    expect(parseBoardPageDom(gated, 'Gossiping', null, null, false).requiresOver18).toBe(true);
    expect(parseBoardPageDom(gated, 'Gossiping', null, null, true).requiresOver18).toBeUndefined();
  });

  it('parses article body, strips script tags and empty author parens, extracts media and OP pushes', () => {
    const html = `
      <div id="main-content">
        <div class="article-metaline"><span class="article-meta-tag">作者</span><span class="article-meta-value">demoUser ()</span></div>
        <div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[心得] 原生直連測試</span></div>
        <div class="article-metaline"><span class="article-meta-tag">時間</span><span class="article-meta-value">Sat Dec 26 22:00:00 2026</span></div>
        <script>window.__xss = 1</script>
        第一行內文 <a href="https://imgur.com/AbCdEf1">https://imgur.com/AbCdEf1</a>
        --
        <span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc)</span>
        <div class="push"><span class="hl push-tag">推 </span><span class="push-userid">demoUser</span><span class="push-content">: 自己推 https://i.imgur.com/XyZ1234.png</span><span class="push-ipdatetime"> 12/26 22:01</span></div>
      </div>
    `;
    const art = parseArticleDom(html, 'Stock', 'M.1798289718.A.B98', true);
    expect(art.author).toBe('demoUser');
    expect(art.media).toHaveLength(2);
    expect(art.media[0].source).toBe('body');
    expect(art.media[1].source).toBe('push');
    expect(art.pushes).toHaveLength(1);
    expect(art.pushes[0].isOp).toBe(true);
  });
});
