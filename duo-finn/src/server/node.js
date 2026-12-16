// Servidor HTTP para rodar localmente (Raspberry Pi, PC, Docker): arquivos estáticos + API + tempo real (SSE)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createHandler, VERSION } from './app.js';
import { createHub } from './hub.js';
import { openDb } from './db/index.js';
import { backupSqlite } from './backup.js';

// carrega .env simples (sem dependências)
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest)|image\/svg)/;

function buildCSP() {
  return ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "font-src 'self'", "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"].join('; ');
}
const CSP = buildCSP();
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };

const fileCache = new Map();
function loadFile(abs) {
  const stat = fs.statSync(abs);
  const key = abs;
  const hit = fileCache.get(key);
  if (hit && hit.mtime === stat.mtimeMs && hit.size === stat.size) return hit;
  const body = fs.readFileSync(abs);
  const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const entry = {
    mtime: stat.mtimeMs, size: stat.size, body, type,
    etag: `"${crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20)}"`,
    gz: COMPRESSIBLE.test(type) && body.length > 1024 ? zlib.gzipSync(body, { level: 6 }) : null,
  };
  fileCache.set(key, entry);
  return entry;
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400, SEC); return res.end('Bad request'); }
  if (rel.endsWith('/')) rel += 'index.html';
  let abs = path.resolve(ROOT, `.${path.posix.normalize(rel)}`);
  if (!abs.startsWith(ROOT)) { res.writeHead(403, SEC); return res.end('Forbidden'); }
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
    if (path.extname(abs)) { res.writeHead(404, { ...SEC, 'content-type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
    abs = path.join(ROOT, 'index.html');
  }
  const f = loadFile(abs);
  const isHtml = f.type.startsWith('text/html');
  const longCache = /\/assets\//.test(abs);
  const headers = {
    ...SEC, 'content-type': f.type, etag: f.etag, vary: 'Accept-Encoding',
    'cache-control': longCache ? 'public, max-age=604800' : 'no-cache',
  };
  if (isHtml) headers['content-security-policy'] = CSP;
  if (abs.endsWith('sw.js')) headers['service-worker-allowed'] = '/';
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); return res.end(); }
  const gzip = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gzip) headers['content-encoding'] = 'gzip';
  const body = gzip ? f.gz : f.body;
  headers['content-length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function toRequest(req) {
  const proto = req.socket.encrypted ? 'https' : 'http';
  const url = `${proto}://${req.headers.host || `localhost:${PORT}`}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v == null || k.startsWith(':')) continue;
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x)); else headers.set(k, v);
  }
  if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress || 'local');
  const init = { method: req.method, headers };
  if (!['GET', 'HEAD'].includes(req.method)) { init.body = Readable.toWeb(req); init.duplex = 'half'; }
  return new Request(url, init);
}

async function sendResponse(req, res, response) {
  const headers = { ...SEC };
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body || req.method === 'HEAD') return res.end();
  const sse = (headers['content-type'] || '').startsWith('text/event-stream');
  if (sse) { res.flushHeaders(); req.socket.setNoDelay(true); }
  const reader = response.body.getReader();
  let closed = false;
  res.on('close', () => { closed = true; reader.cancel().catch(() => {}); });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || closed) break;
      res.write(value);
    }
  } catch { /* cliente saiu */ }
  if (!closed) res.end();
}

async function main() {
  const db = await openDb(process.env);
  // REALTIME=poll desliga o SSE (simula a Vercel, útil para testes)
  const hub = process.env.REALTIME === 'poll' ? null : createHub();
  const handle = createHandler({ env: process.env, hub });

  const server = http.createServer(async (req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    try {
      // API + descoberta OAuth dos agentes de IA (/.well-known/oauth-*)
      if (pathname.startsWith('/api/') || pathname.startsWith('/.well-known/')) return await sendResponse(req, res, await handle(toRequest(req)));
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SEC); return res.end(); }
      return serveStatic(req, res, pathname);
    } catch (e) {
      console.error('[server]', e);
      if (!res.headersSent) res.writeHead(500, { ...SEC, 'content-type': 'text/plain; charset=utf-8' });
      res.end('Erro interno');
    }
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.listen(PORT, HOST, () => {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
    console.log(`\n  Duo Finn ${VERSION} rodando (banco: ${db.kind}${db.file ? ` em ${db.file}` : ''})`);
    console.log(`  → http://localhost:${PORT}`);
    for (const ip of ips) console.log(`  → http://${ip}:${PORT}  (rede local)`);
    console.log('');
  });

  const prune = () => db.prune().catch((e) => console.error('prune', e.message));
  setTimeout(prune, 10_000).unref();
  setInterval(prune, 6 * 3600 * 1000).unref();

  // backup automático diário do SQLite (data/backups, guarda os últimos BACKUP_KEEP; 0 desliga)
  const keep = Number(process.env.BACKUP_KEEP ?? 14);
  if (db.kind === 'sqlite' && keep > 0) {
    const daily = () => backupSqlite(db, process.env.DATA_DIR || './data', keep, 'auto')
      .then((f) => console.log(`  backup diário: ${path.basename(f)}`))
      .catch((e) => console.error('backup', e.message));
    setTimeout(daily, 60_000).unref();
    setInterval(daily, 24 * 3600 * 1000).unref();
  }

  const shutdown = () => {
    server.close();
    setTimeout(() => process.exit(0), 1500).unref();
    try { db.close(); } catch { /* ignora */ }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error('\nNão foi possível iniciar o Duo Finn:', e.message, '\n');
  process.exit(1);
});
