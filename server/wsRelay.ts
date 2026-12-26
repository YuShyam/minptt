import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';

const PTT_WSS_ENDPOINT = 'wss://ws.ptt.cc/bbs';
const PTT_REQUIRED_ORIGIN = 'https://term.ptt.cc';

/**
 * Pure zero-logging binary WebSocket relay between MinPtt PWA and wss://ws.ptt.cc/bbs.
 * Injects the required Origin header that browsers cannot set natively.
 */
export function attachPttWsRelay(server: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname !== '/api/ws/bbs') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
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
      cleanup(code === 1005 ? 1000 : code, 'PTT upstream closed');
    });

    upstream.on('error', () => {
      cleanup(1011, 'PTT upstream connection error');
    });

    clientWs.on('message', (data, isBinary) => {
      const payload = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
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
