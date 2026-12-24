// The surface app: serves the page, streams each surface's state to it, and passes its submits on.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME_RE } from './src/blocks.js';
import { createCcLink } from './src/ccLink.js';
import { createStore } from './src/store.js';
import { createSurfaces } from './src/surfaces.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml' };
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg']);
const VENDOR = { 'preact.js': 'htm/preact/standalone.module.js', 'marked.js': 'marked/lib/marked.esm.js' };
const STATUS = { STALE: 409, INVALID: 400, UNKNOWN: 404, SESSION: 409, UNSURE: 504, OFFLINE: 503, REFUSED: 502 };
const KEEPALIVE_MS = 25000;

const inside = (root, rel) => { const p = path.resolve(root, rel); return p.startsWith(root + path.sep) ? p : null; };

export async function startServer({ port, host = '127.0.0.1', ccUrl, projectsRoot, dataDir, ...options }) {
  const root = path.join(projectsRoot, '.conduct', 'surfaces');
  const store = createStore({ root, dataDir, projectsRoot });
  const surfaces = createSurfaces({ store, link: createCcLink({ url: ccUrl }), ccUrl, ...options });
  const clients = new Map(); // response → {surface, last}

  const push = (res, c) => {
    const data = JSON.stringify(surfaces.view(c.surface));
    if (data === c.last) return;
    c.last = data;
    res.write(`event: state\ndata: ${data}\n\n`);
  };
  const pushAll = (s) => { for (const [res, c] of clients) if (!s || c.surface === s) push(res, c); };
  surfaces.bus.on('change', pushAll);
  surfaces.bus.on('poll', () => pushAll());

  const sendFile = (res, file, cache = 'no-cache') => {
    fs.readFile(file ?? '', (e, body) => {
      if (e || !file) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': cache });
      return res.end(body);
    });
  };
  const json = (res, status, v) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };

  async function body(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw Object.assign(new Error('send JSON'), { code: 'INVALID' });
    let s = '';
    for await (const c of req.setEncoding('utf8')) { s += c; if (s.length > 2e6) throw Object.assign(new Error('too large'), { code: 'INVALID' }); }
    try { return JSON.parse(s); } catch { throw Object.assign(new Error('bad JSON'), { code: 'INVALID' }); }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const p = decodeURIComponent(url.pathname.slice(1));
      if (req.method === 'POST') {
        const b = await body(req);
        const s = String(b.surface ?? '');
        if (p === 'api/open') await surfaces.open(s, typeof b.session === 'string' ? b.session : null);
        else if (p === 'api/close') await surfaces.setClosed(s, true);
        else if (p === 'api/reopen') await surfaces.setClosed(s, false);
        else if (p === 'api/submit') { if (!store.exists(s)) throw Object.assign(new Error('no such surface'), { code: 'UNKNOWN' }); return json(res, 200, await surfaces.submit(s, b)); }
        else return json(res, 404, { error: 'not found' });
        return json(res, 200, { ok: true });
      }
      if (p === 'events') {
        const s = url.searchParams.get('s') ?? '';
        if (!store.exists(s)) return json(res, 404, { error: 'no such surface' });
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
        const c = { surface: s, last: null };
        clients.set(res, c);
        push(res, c);
        const ping = setInterval(() => res.write(': ping\n\n'), KEEPALIVE_MS);
        res.on('close', () => { clearInterval(ping); clients.delete(res); });
        return undefined;
      }
      if (p === 'api/surfaces') return json(res, 200, store.list().map((s) => ({ name: s, title: store.read(s).title })));
      if (p === 'file') {
        const s = url.searchParams.get('s') ?? ''; const f = url.searchParams.get('path') ?? '';
        const ok = NAME_RE.test(s) && IMAGE.has(path.extname(f).toLowerCase());
        return sendFile(res, ok ? path.resolve(store.dirOf(s), f) : null, 'no-store');
      }
      if (p.startsWith('custom/')) return sendFile(res, NAME_RE.test(p.slice(7).replace(/\.js$/, '')) ? path.join(root, '_components', p.slice(7)) : null);
      if (p.startsWith('vendor/mermaid/')) return sendFile(res, inside(path.join(HERE, 'node_modules/mermaid/dist'), p.slice(15)), 'max-age=86400');
      if (VENDOR[p.slice(7)] && p.startsWith('vendor/')) return sendFile(res, path.join(HERE, 'node_modules', VENDOR[p.slice(7)]));
      return sendFile(res, inside(path.join(HERE, 'public'), p || 'index.html'));
    } catch (e) {
      if (!STATUS[e.code]) console.error(e);
      if (res.headersSent) return res.end();
      return json(res, STATUS[e.code] ?? 500, { code: e.code ?? 'ERROR', error: e.message });
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  surfaces.start();
  return {
    port: server.address().port, surfaces, store,
    close: () => { surfaces.stop(); for (const r of clients.keys()) r.destroy(); server.closeAllConnections(); return new Promise((r) => server.close(r)); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PORT, CONDUCTOR_URL, PROJECTS_ROOT, DATA_DIR } = process.env;
  const missing = Object.entries({ PORT, CONDUCTOR_URL, PROJECTS_ROOT, DATA_DIR }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) { console.error(`surface: missing from the environment: ${missing.join(', ')}. Run it as a code-artifact app.`); process.exit(1); }
  const s = await startServer({ port: Number(PORT), ccUrl: CONDUCTOR_URL.replace(/\/+$/, ''), projectsRoot: PROJECTS_ROOT, dataDir: DATA_DIR });
  console.log(`surface: listening on ${s.port}`);
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { s.close().finally(() => process.exit(0)); });
}
