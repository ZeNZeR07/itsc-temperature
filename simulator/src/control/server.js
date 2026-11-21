// The control panel's HTTP server: one static page + a small JSON API. Dev only — bound to 127.0.0.1, never reachable from other machines.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { ControlError } from './state.js';

const DIR = new URL('./', import.meta.url);
const ASSETS = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/addField.js': { file: 'addField.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
};
const MAX_BODY = 8 * 1024;
const MUTATING = new Set(['POST', 'PATCH', 'DELETE', 'PUT']);

// "Origin: null" (sandboxed iframe, file://) or garbage does not parse: treat it as a foreign origin
function originHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

class Reply extends Error {
  constructor(status, error) {
    super(error);
    this.status = status;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Reply(413, 'ข้อมูลที่ส่งมายาวเกินไป'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Reply(400, 'ข้อมูลที่ส่งมาไม่ใช่ JSON ที่ถูกต้อง'));
      }
    });
    req.on('error', reject);
  });
}

// controller: { getState(), dispatch(action) -> Promise<state>, publishNow() -> Promise<void> }  (see index.js)
export async function createControlServer({ port, controller }) {
  const hostOk = (host) => /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host ?? '');

  async function route(req, url) {
    const m = req.method;
    const path = url.pathname;
    const ok = async (action) => ({ status: 200, body: await controller.dispatch(action) });
    const macOf = (seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        throw new ControlError('ไม่พบเซนเซอร์นี้ในตัวจำลอง', 404); // e.g. "%E0%A4": no such sensor, not a server error
      }
    };

    if (path === '/api/state' && m === 'GET') return { status: 200, body: controller.getState() };
    if (path === '/api/gateway' && m === 'PATCH') return ok({ type: 'gateway', patch: await readJson(req) });
    if (path === '/api/gateway/publish-now' && m === 'POST') {
      await readJson(req);
      await controller.publishNow();
      return { status: 200, body: controller.getState() };
    }
    if (path === '/api/reset' && m === 'POST') {
      await readJson(req);
      return ok({ type: 'reset' });
    }
    if (path === '/api/sensors' && m === 'POST') {
      const body = await readJson(req);
      return ok({ type: 'addSensor', mac: body?.mac });
    }
    let r = /^\/api\/sensors\/([^/]+)$/.exec(path);
    if (r && m === 'PATCH') return ok({ type: 'sensor', mac: macOf(r[1]), patch: await readJson(req) });
    if (r && m === 'DELETE') return ok({ type: 'removeSensor', mac: macOf(r[1]) });
    r = /^\/api\/sensors\/([^/]+)\/preset$/.exec(path);
    if (r && m === 'POST') {
      const body = await readJson(req);
      return ok({ type: 'preset', mac: macOf(r[1]), preset: body?.preset });
    }
    throw new Reply(404, 'ไม่พบหน้านี้');
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
      res.end(body);
    };
    const sendJson = (status, obj) => send(status, JSON.stringify(obj), { 'content-type': 'application/json; charset=utf-8' });
    try {
      // DNS-rebinding guard: only requests addressed to our own loopback name are served
      if (!hostOk(req.headers.host)) throw new Reply(403, 'ไม่อนุญาตให้เข้าจากที่อยู่นี้');
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname.startsWith('/api/')) {
        if (MUTATING.has(req.method)) {
          // a cross-site page can post a plain form but not JSON, and cannot fake the Origin header
          const origin = req.headers.origin;
          if (origin && originHost(origin) !== req.headers.host) throw new Reply(403, 'ไม่อนุญาตให้ส่งคำสั่งข้ามเว็บไซต์');
          // (DELETE is never a "simple" cross-site request: browsers preflight it, and we answer no CORS headers)
          if (req.method !== 'DELETE' && !/^application\/json/i.test(req.headers['content-type'] ?? '')) throw new Reply(415, 'ต้องส่งข้อมูลเป็น JSON');
        }
        const out = await route(req, url);
        return sendJson(out.status, out.body);
      }

      const asset = req.method === 'GET' ? ASSETS[url.pathname] : undefined;
      if (!asset) throw new Reply(404, 'ไม่พบหน้านี้');
      const content = await readFile(new URL(asset.file, DIR));
      return send(200, content, {
        'content-type': asset.type,
        'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
      });
    } catch (err) {
      if (err instanceof Reply || err instanceof ControlError) return sendJson(err.status ?? 400, { error: err.message });
      console.error('control server error:', err);
      return sendJson(500, { error: 'เกิดข้อผิดพลาดภายในตัวจำลอง' });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve); // loopback only
  });

  return {
    address: server.address(),
    port: server.address().port,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
