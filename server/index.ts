import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Server as HttpServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getArticleDetail, getBoardArticles, getHotArticles, getHotBoards } from './pttClient.js';
import type { HotArticlesMode } from '../shared/types.js';
import { attachPttWsRelay } from './wsRelay.js';

const app = new Hono();

app.use(
  '/api/*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'OPTIONS'],
  }),
);

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    name: 'MinPtt Relay',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/boards/hot', async (c) => {
  try {
    const refresh = c.req.query('refresh') === '1';
    const boards = await getHotBoards(refresh);
    return c.json({ boards });
  } catch (err) {
    const message = err instanceof Error ? err.message : '無法取得熱門看板';
    return c.json({ error: message }, 502);
  }
});

app.get('/api/articles/hot', async (c) => {
  try {
    const rawMode = c.req.query('mode') || 'all';
    const mode: HotArticlesMode =
      rawMode === 'favorites' || rawMode === 'burst' ? rawMode : 'all';
    const over18 = c.req.query('over18') !== '0';
    const refresh = c.req.query('refresh') === '1';
    const favParam = c.req.query('favorites') || '';
    const favorites = favParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const data = await getHotArticles({ mode, favorites, over18, refresh });
    return c.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : '無法取得熱門文章';
    return c.json({ error: message }, 502);
  }
});

app.get('/api/boards/:board/articles', async (c) => {
  try {
    const board = c.req.param('board');
    const pageParam = c.req.query('page');
    const page = pageParam ? parseInt(pageParam, 10) : null;
    const query = c.req.query('q') || null;
    const over18 = c.req.query('over18') !== '0';
    const refresh = c.req.query('refresh') === '1';

    const data = await getBoardArticles({
      board,
      page: page && Number.isFinite(page) ? page : null,
      query,
      over18,
      refresh,
    });
    return c.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : '無法取得看板文章';
    const status = message.includes('無效') ? 400 : message.includes('找不到') ? 404 : 502;
    return c.json({ error: message }, status);
  }
});

app.get('/api/boards/:board/articles/:articleId', async (c) => {
  try {
    const board = c.req.param('board');
    const articleId = c.req.param('articleId');
    const over18 = c.req.query('over18') !== '0';
    const refresh = c.req.query('refresh') === '1';

    const article = await getArticleDetail({
      board,
      articleId,
      over18,
      refresh,
    });
    return c.json(article);
  } catch (err) {
    const message = err instanceof Error ? err.message : '無法取得文章內容';
    const status = message.includes('無效') ? 400 : message.includes('不存在') ? 404 : 502;
    return c.json({ error: message }, status);
  }
});

// Serve built PWA frontend in production
const distDir = path.resolve(process.cwd(), 'dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
  app.use('/sw.js', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  });
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith('/api/') || /\.(?:js|css|png|svg|ico|webmanifest|map)$/.test(reqPath)) {
      return c.notFound();
    }
    const indexPath = path.join(distDir, 'index.html');
    const html = fs.readFileSync(indexPath, 'utf-8');
    return c.html(html);
  });
}

const PORT = parseInt(process.env.PORT || (process.env.NODE_ENV === 'production' ? '3000' : '3001'), 10);
const HOST = process.env.HOST || '0.0.0.0';

function getLanIps(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const server = serve(
  {
    fetch: app.fetch,
    port: PORT,
    hostname: HOST,
  },
  () => {
    console.log(`\n🚀 MinPtt Server running on http://localhost:${PORT}`);
    if (process.env.NODE_ENV === 'production') {
      for (const ip of getLanIps()) {
        console.log(`📱 LAN (手機/平板測試): http://${ip}:${PORT}`);
      }
    }
  },
);

attachPttWsRelay(server as unknown as HttpServer);
