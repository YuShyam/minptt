// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { parseArticleDom, parseBoardPageDom, parseHotBoardsDom } from './pttHtmlParser';
import { parseArticle } from '../../server/pttParser';

const NBA_BOXSCORE_FIXTURE = `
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
<script>window.__xss = 2</script>
--
<span class="f2">※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 220.132.32.225 (臺灣)
</span><span class="f2">※ 文章網址: <a href="https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html">https://www.ptt.cc/bbs/NBA/M.1798265140.A.C62.html</a>
</span><span class="f2">※ 編輯: jason911152 (220.132.32.225 臺灣), 12/26/2026 14:05:55
</span><div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">blackheart33</span><span class="f3 push-content">: 失守附加賽了</span><span class="push-ipdatetime"> 12/26 14:05</span></div><span class="f2">※ </span><span class="f2 hl">steven183</span><span class="f2">:轉錄至看板 G-S-WARRIORS</span>                               12/26 14:06
<div class="push"><span class="hl push-tag">推 </span><span class="f3 hl push-userid">jason911152 </span><span class="f3 push-content">: 感謝大家收看 Box</span><span class="push-ipdatetime"> 12/26 14:07</span></div></div>
  </body>
</html>
`;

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
    expect(art.hasAnsiArt).toBe(false);
    expect(art.media).toHaveLength(2);
    expect(art.media[0].source).toBe('body');
    expect(art.media[1].source).toBe('push');
    expect(art.pushes).toHaveLength(1);
    expect(art.pushes[0].isOp).toBe(true);
  });

  it('recovers metadata, preserves b0..b7 ANSI classes, sets hasAnsiArt, and matches server parser parity on metaline-stripped NBA boxscore', () => {
    const domArt = parseArticleDom(NBA_BOXSCORE_FIXTURE, 'NBA', 'M.1798265140.A.C62', true);
    const serverArt = parseArticle(NBA_BOXSCORE_FIXTURE, 'NBA', 'M.1798265140.A.C62', true);

    expect(domArt.aid).toBe('#1hBraqnY');
    expect(domArt.title).toBe('');
    expect(domArt.author).toBe('jason911152');
    expect(domArt.authorId).toBe('jason911152');
    expect(domArt.date).toBe('Sat Dec 26 14:05:40 2026');
    expect(domArt.hasAnsiArt).toBe(true);

    // Script skipped without cloning pushes; pushes still extracted with OP tag
    const bodyText = domArt.lines
      .flatMap((l) => l.segments)
      .filter((s) => s.type === 'text')
      .map((s) => s.text)
      .join('');
    expect(bodyText).not.toContain('__xss');
    expect(bodyText).not.toContain('失守附加賽了');
    expect(domArt.pushes).toHaveLength(2);
    expect(domArt.pushes[1].isOp).toBe(true);

    // b0..b7 classes preserved
    const colorClasses = new Set(
      domArt.lines
        .flatMap((l) => l.segments)
        .filter((s) => s.type === 'text' && s.colorClass)
        .map((s) => (s.type === 'text' ? s.colorClass : '')),
    );
    expect(colorClasses.has('f0 b4')).toBe(true);
    expect(colorClasses.has('f4 b4 hl')).toBe(true);
    expect(colorClasses.has('b1 hl')).toBe(true);
    expect(colorClasses.has('b2 hl')).toBe(true);
    expect(colorClasses.has('b5 hl')).toBe(true);
    expect(colorClasses.has('f0 b7')).toBe(true);
    expect(colorClasses.has('b0 f6 hl')).toBe(true);
    expect(colorClasses.has('b6 f0')).toBe(true);

    // Exact parity between browser DOMParser and server Cheerio parser
    expect(domArt).toEqual(serverArt);
  });

  it('recovers title from og:title, <title>, and plain-text headers, and detects wide tables without false positives', () => {
    const ogHtml = `
      <html>
        <head>
          <meta property="og:title" content="[BOX ] Nuggets 116:108 Warriors ">
          <title>[BOX ] Nuggets 116:108 Warriors - 看板 NBA - 批踢踢實業坊</title>
        </head>
        <body><div id="main-content">一般內文</div></body>
      </html>
    `;
    const ogArt = parseArticleDom(ogHtml, 'NBA', 'M.1798265140.A.C62', true);
    expect(ogArt.title).toBe('[BOX ] Nuggets 116:108 Warriors');
    expect(ogArt.category).toBe('BOX');
    expect(ogArt.author).toBe('');
    expect(ogArt.hasAnsiArt).toBe(false);

    const docTitleHtml = `
      <html>
        <head>
          <title>看板 NBA - [情報] 賽程表 - 看板 NBA - 批踢踢實業坊</title>
        </head>
        <body>
          <div id="main-content">
PLAYERS        P  MIN  FGM-A 3PM-A FTM-A +/- OR DR TR AS PTS EFF
D. Jones Jr.   F 33:23  3-11   1-3   3-5 +11  6  2  8  0  10  12
C. Johnson     F 32:26  6-11   1-5   2-2  +2  1  4  5  2  15  19
N. Jokic       C 36:21  8-13   0-3   6-9  +6  6  8 14 14  22  41
<span class="b4"><span class="f3 hl">Nested ANSI</span></span>
--
<span class="f2">※ 編輯: editorTwo (1.2.3.4 臺灣), 12/26/2026 14:05:55</span>
          </div>
        </body>
      </html>
    `;
    const docArt = parseArticleDom(docTitleHtml, 'NBA', 'custom-id', true);
    expect(docArt.title).toBe('[情報] 賽程表');
    expect(docArt.author).toBe('editorTwo');
    expect(docArt.date).toBe('12/26/2026 14:05:55');
    expect(docArt.hasAnsiArt).toBe(true);
    const nestedSeg = docArt.lines
      .flatMap((l) => l.segments)
      .find((s) => s.type === 'text' && s.text === 'Nested ANSI');
    expect(nestedSeg && nestedSeg.type === 'text' ? nestedSeg.colorClass : '').toBe('f3 b4 hl');
    expect(docArt).toEqual(parseArticle(docTitleHtml, 'NBA', 'custom-id', true));
  });

  it('matches server fallback parity when #main-content is absent, handles invalid hrefs, and avoids duplicate push media id collisions', () => {
    const noMainHtml = `
      <html>
        <head>
          <meta property="og:title" content="[閒聊] 無 main-content 頁面" />
        </head>
        <body>
          <div id="topbar"><a class="board" href="/bbs/Stock/index.html"><span class="board-label">看板 </span>Stock</a></div>
        </body>
      </html>
    `;
    const clientNoMain = parseArticleDom(noMainHtml, '', 'M.1798265140.A.C62', true);
    const serverNoMain = parseArticle(noMainHtml, '', 'M.1798265140.A.C62', true);
    expect(clientNoMain).toEqual(serverNoMain);
    expect(clientNoMain.title).toBe('[閒聊] 無 main-content 頁面');
    expect(clientNoMain.board).toBe('Stock');
    expect(clientNoMain.hasAnsiArt).toBe(false);
    expect(clientNoMain.date).toBeTruthy();

    const edgeHtml = `
      <div id="main-content">
        <a href="https://[::bad-url">壞連結文字</a>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">u1</span><span class="push-content">: https://i.imgur.com/dup111.jpg</span><span class="push-ipdatetime"> 12/27 10:00</span></div>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">u2</span><span class="push-content">: https://i.imgur.com/dup111.jpg</span><span class="push-ipdatetime"> 12/27 10:01</span></div>
        <div class="push"><span class="push-tag">推 </span><span class="push-userid">u3</span><span class="push-content">: https://i.imgur.com/uniq22.jpg</span><span class="push-ipdatetime"> 12/27 10:02</span></div>
      </div>
    `;
    const clientEdge = parseArticleDom(edgeHtml, 'Test', 'M.1798265140.A.C62', true);
    const serverEdge = parseArticle(edgeHtml, 'Test', 'M.1798265140.A.C62', true);
    expect(clientEdge).toEqual(serverEdge);

    const bodySegs = clientEdge.lines.flatMap((l) => l.segments);
    expect(bodySegs.some((s) => s.type === 'link')).toBe(false);
    expect(bodySegs.some((s) => s.type === 'text' && s.text === '壞連結文字')).toBe(true);

    // Push #2 reuses Push #1's media item (id 'push-0'), so Push #3 gets distinct 'push-1' without collision
    expect(clientEdge.media.map((m) => m.id)).toEqual(['push-0', 'push-1']);
    expect(clientEdge.pushes[0].media[0].id).toBe('push-0');
    expect(clientEdge.pushes[1].media[0].id).toBe('push-0');
    expect(clientEdge.pushes[2].media[0].id).toBe('push-1');
  });
});
