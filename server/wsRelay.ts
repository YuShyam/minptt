import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';

const PTT_WSS_ENDPOINT = 'wss://ws.ptt.cc/bbs';
const PTT_REQUIRED_ORIGIN = 'https://term.ptt.cc';
const MAX_WS_PAYLOAD = 256 * 1024;
const MAX_CONCURRENT_SESSIONS = 20;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function getConfiguredAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean),
  );
}

export function isAllowedWsOrigin(request: IncomingMessage): boolean {
  const originHeader = request.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }

  const allowedOrigins = getConfiguredAllowedOrigins();
  if (allowedOrigins.has('*') || allowedOrigins.has(originUrl.origin.toLowerCase())) {
    return true;
  }

  const hostHeader = request.headers.host;
  if (!hostHeader) {
    return false;
  }

  if (originUrl.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  // Allow Vite dev proxy (e.g. http://localhost:5173 -> 127.0.0.1:3001) outside production
  if (process.env.NODE_ENV !== 'production') {
    const reqHostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
    const originHostname = originUrl.hostname.toLowerCase();
    if (
      originHostname === reqHostname ||
      (LOOPBACK_HOSTS.has(originHostname) && LOOPBACK_HOSTS.has(reqHostname))
    ) {
      return true;
    }
  }

  return false;
}

export function normalizeClientPayload(data: RawData): Buffer {
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  if (Buffer.isBuffer(data)) {
    return data;
  }
  return Buffer.from(data);
}

export function sanitizeUpstreamCloseCode(code: number): number {
  if (code === 1000 || (code >= 3000 && code <= 4999)) {
    return code;
  }
  return 1000;
}

function rejectUpgrade(socket: Duplex, statusCode: number, statusText: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore write errors on closing sockets
  }
  socket.destroy();
}

/**
 * Pure zero-logging binary WebSocket relay between MinPtt PWA and wss://ws.ptt.cc/bbs.
 * Injects the required Origin header that browsers cannot set natively.
 */
export function attachPttWsRelay(server: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });
  let activeSessions = 0;

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL;
    try {
      url = new URL(request.url || '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== '/api/ws/bbs') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    if (!isAllowedWsOrigin(request)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    if (activeSessions >= MAX_CONCURRENT_SESSIONS) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    if (activeSessions >= MAX_CONCURRENT_SESSIONS) {
      clientWs.close(1013, 'Too many concurrent sessions');
      return;
    }
    activeSessions++;

    const pendingFromClient: Array<{ data: Buffer | string; isBinary: boolean }> = [];
    let closed = false;

    const upstream = new WebSocket(PTT_WSS_ENDPOINT, {
      headers: {
        Origin: PTT_REQUIRED_ORIGIN,
        'User-Agent': 'Mozilla/5.0 (MinPtt Relay)',
      },
      handshakeTimeout: 10_000,
    });

    const cleanup = (code = 1000, reason = '') => {
      if (closed) return;
      closed = true;
      activeSessions = Math.max(0, activeSessions - 1);
      clearInterval(keepAlive);
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
        try {
          upstream.close();
        } catch {
          upstream.terminate();
        }
      }
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close(code, reason);
        } catch {
          clientWs.terminate();
        }
      }
    };

    const keepAlive = setInterval(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.ping();
      }
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.ping();
      }
    }, 25_000);

    upstream.on('open', () => {
      for (const msg of pendingFromClient) {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(msg.data, { binary: msg.isBinary });
        }
      }
      pendingFromClient.length = 0;
    });

    upstream.on('message', (data, isBinary) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data, { binary: isBinary });
      }
    });

    upstream.on('close', (code) => {
      cleanup(sanitizeUpstreamCloseCode(code), 'PTT upstream closed');
    });

    upstream.on('error', () => {
      cleanup(1011, 'PTT upstream connection error');
    });

    clientWs.on('message', (data, isBinary) => {
      const payload = normalizeClientPayload(data);
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(payload, { binary: isBinary });
      } else if (upstream.readyState === WebSocket.CONNECTING && pendingFromClient.length < 32) {
        pendingFromClient.push({ data: payload, isBinary });
      }
    });

    clientWs.on('close', () => cleanup(1000, 'Client closed'));
    clientWs.on('error', () => cleanup(1011, 'Client error'));
  });
}
