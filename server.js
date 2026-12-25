// The plugin's backend: serves the page, streams each surface's state to it, answers the tools and passes submits on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createCc } from './src/cc.js';
import { createCcLink } from './src/ccLink.js';
import { createConfirm } from './src/confirm.js';
import { createFiles, createFollower } from './src/files.js';
import { createLibrary } from './src/library.js';
import { createTools } from './src/mcpTools.js';
import { refusal } from './src/refusals.js';
import { createStore } from './src/store.js';
import { createSurfaces } from './src/surfaces.js';
import { createUpdates } from './src/updates.js';
import { createWorkshop, WorkshopError } from './src/workshop/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'frontend', 'dist'); const NODE = path.join(HERE, 'frontend', 'dist-node');
const STATUS = { STALE: 409, INVALID: 400, NO_SURFACE: 404, HAS_SURFACE: 409, SESSION: 409, UNSURE: 504, OFFLINE: 503, REFUSED: 502 };
const KEEPALIVE_MS = 25000;
/** cc's proxy keeps a stream open after the browser has gone, so a page counts as open only while it is heard from.
 *  Longer than a browser holds back the timer of a page in the background. */
const GONE_MS = 150_000;

/** Components may load code, styles, fonts and data from any website; the page itself is framed by cc only. */
const csp = (importMap) => [
  "default-src 'none'", `script-src 'self' https: blob: 'unsafe-eval' 'wasm-unsafe-eval' ${importMap}`, "style-src 'self' 'unsafe-inline' https:", "img-src 'self' data: blob: http: https:",
  "font-src 'self' data: https:", "connect-src 'self' http: https: ws: wss: data: blob:", "worker-src 'self' blob: https:", "frame-src 'self' https: blob: data:", "media-src 'self' data: blob: http: https:",
  "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ');

export async function startServer({ port, host = '127.0.0.1', ccUrl, dataDir, graceMs, leaseMs, pollMs, goneMs = GONE_MS, now, workshop: given, linkOf = (s) => `http://cc.internal/#plugin/code-surface/?s=${s}` }) {
  const built = fs.existsSync(path.join(NODE, 'about.json')) && fs.existsSync(path.join(DIST, 'index.html'));
  const { build, abouts } = built ? JSON.parse(fs.readFileSync(path.join(NODE, 'about.json'), 'utf8')) : { build: 'none', abouts: {} };
  const cacheDir = given?.cacheDir ?? path.join(dataDir, 'cache', build);
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  if (!given) for (const old of fs.readdirSync(path.dirname(cacheDir))) if (old !== build) fs.rmSync(path.join(path.dirname(cacheDir), old), { recursive: true, force: true });

  const clients = new Map(); // response → {surface, page, visible, clean, last}
  const pages = { isOpen: (s) => [...clients.values()].some((c) => c.surface === s), isVisible: (s) => [...clients.values()].some((c) => c.surface === s && c.visible),
    isAway: (s, page) => [...clients.values()].some((c) => c.surface === s && c.page === page && !c.visible) };
  const cc = createCc(ccUrl);
  let files; // reads what the store's items name, and so needs the store
  const store = createStore({ dataDir, live: (...a) => files?.live(...a) ?? null, earlier: (...a) => files?.earlier(...a) ?? null });
  files = createFiles({ store, cc, cacheDir, now });
  const workshop = given ?? createWorkshop({ nodeDir: NODE, srcDir: path.join(HERE, 'frontend', 'src'), cacheDir });
  let library; // needs `updates`, which asks it for components
  const updates = createUpdates({ store, workshop, cacheDir, files, library: { component: (...a) => library.component(...a) } });
  const surfaces = createSurfaces({ store, updates, link: createCcLink({ url: ccUrl }), ccUrl, graceMs });
  library = createLibrary({ dataDir, builtInDir: path.join(HERE, 'library', 'templates'), abouts, store, surfaces, updates, workshop, cc });
  const confirm = createConfirm({ store, surfaces, cacheDir, pages, leaseMs });
  const follower = createFollower({ store, files, updates, workshop, surfaces, pages, pollMs, now });
  const tools = createTools({ store, surfaces, updates, confirm, library, linkOf, pages });

  const push = (res, c) => {
    const data = JSON.stringify({ build, ...surfaces.view(c.surface) });
    if (data === c.last) return;
    c.last = data;
    res.write(`event: state\ndata: ${data}\n\n`);
  };
  const preparing = new Set();
  surfaces.bus.on('change', (s) => {
    if (!store.exists(s)) return;
    for (const [res, c] of clients) if (c.surface === s) push(res, c);
    // Which component versions are in use also changes when one is confirmed or fails, or a proposal goes: that needs another stylesheet.
    if (!pages.isOpen(s) || preparing.has(s) || !updates.sheetOf(s) || updates.ready(s)) return;
    preparing.add(s);
    updates.prepare(s).then(() => { preparing.delete(s); surfaces.changed(s); }, (e) => { preparing.delete(s); console.error(`preparing ${s}:`, e.message); });
  });

  const app = express();
  app.disable('x-powered-by');
  const file = (res, dir, rel, headers = {}) => res.sendFile(rel, { root: dir, dotfiles: 'allow', headers: { 'cache-control': 'no-cache', ...headers }, cacheControl: false }, (e) => { if (e && !res.headersSent) res.status(404).type('text').send('not found'); });
  app.get('/health', (_, res) => res.json({ ok: true, built }));
  app.get('/', (_, res) => {
    if (!built) return res.status(503).type('text').send('The page has not been built. Run "npm install" in the plugin directory.');
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    return res.set('content-security-policy', csp(`'sha256-${crypto.createHash('sha256').update(map).digest('base64')}'`)).set('cache-control', 'no-cache').type('html').send(html);
  });
  app.get(/^\/(styles\.css|theme-init\.js|(?:runtime|assets)\/[\w./-]+\.(?:js|css|woff2?))$/, (req, res) => file(res, DIST, req.params[0], req.params[0].startsWith('assets/') ? { 'cache-control': 'max-age=31536000, immutable' } : {}));
  // Compiled components and stylesheets carry a hash of their content.
  app.get(/^\/c\/([A-Z][A-Za-z0-9]*\.[0-9a-f]{12}\.js|page-[0-9a-f]{12}\.css)$/, (req, res) => file(res, cacheDir, req.params[0], { 'cache-control': 'max-age=31536000, immutable' }));
  app.get(/^\/live\/([A-Z][A-Za-z0-9]*)\.js$/, (req, res) => res.type('js').set('cache-control', 'no-cache').send(`import { live } from '../runtime/host.js';\nexport default live(${JSON.stringify(req.params[0])});\n`));
  app.get('/file/:surface/:id', (req, res) => {
    const f = store.exists(req.params.surface) ? files.served(req.params.surface, req.params.id) : null;
    if (!f) return res.status(404).type('text').send('not found');
    return file(res, path.dirname(f), path.basename(f), { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'x-content-type-options': 'nosniff' });
  });
  app.get('/api/surfaces', (_, res) => res.set('cache-control', 'no-store').json({
    surfaces: store.list().map((s) => ({ name: s, title: store.meta(s).title, finished: surfaces.finished(s), waits: surfaces.waitsForUser(s), running: surfaces.isLive(store.meta(s).session), at: Math.max(store.meta(s).at, ...[...store.records(s).values()].map((r) => r.at)) })).sort((a, b) => b.at - a.at),
    unreadable: store.unreadable(),
  }));
  app.get('/api/events', (req, res) => {
    const s = String(req.query.s ?? '');
    if (!store.exists(s)) return res.status(404).json({ code: 'NO_SURFACE', error: `There is no surface called "${s}".` });
    res.set({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' }).flushHeaders();
    const c = { surface: s, page: String(req.query.page ?? ''), visible: req.query.visible === '1', clean: false, last: null, heard: Date.now() };
    clients.set(res, c);
    push(res, c);
    updates.prepare(s).then(() => surfaces.changed(s)).catch((e) => console.error(`preparing ${s}:`, e.message));
    follower.check(s).catch((e) => console.error(`files of ${s}:`, e.message));
    const ping = setInterval(() => { if (Date.now() - c.heard > goneMs) res.end(); else res.write(': ping\n\n'); }, Math.min(KEEPALIVE_MS, goneMs / 2));
    res.on('close', () => { clearInterval(ping); clients.delete(res); confirm.left(s, c.page, c.clean); });
    return undefined;
  });

  // Only a page of this origin can send JSON.
  app.use('/api', (req, res, next) => (req.method === 'POST' && !req.is('application/json') ? res.status(400).json({ code: 'INVALID', error: 'Send JSON.' }) : next()), express.json({ limit: '10mb' }));
  const clientOf = (b) => [...clients.values()].filter((c) => c.surface === b.surface && c.page === b.page);
  const post = (route, fn) => app.post(`/api/${route}`, async (req, res) => {
    const b = req.body ?? {};
    try {
      if (!store.exists(String(b.surface ?? ''))) throw refusal('NO_SURFACE', `There is no surface called "${b.surface}".`);
      for (const c of clientOf(b)) c.heard = Date.now();
      res.json(await fn(b.surface, b) ?? { ok: true });
      surfaces.changed(b.surface);
    } catch (e) {
      if (!STATUS[e.code]) console.error(e);
      res.status(STATUS[e.code] ?? 500).json({ code: e.code ?? 'ERROR', error: e.message, ...(e.details ? { details: e.details } : {}) });
    }
  });
  post('open', (s) => surfaces.open(s));
  post('finish', (s) => surfaces.setFinished(s, true));
  post('reopen', (s) => surfaces.setFinished(s, false));
  post('submit', (s, b) => surfaces.submit(s, b));
  post('page', (s, b) => {
    for (const [res, c] of clients) if (c.surface === s && c.page === b.page) { if (typeof b.visible === 'boolean') c.visible = b.visible; if (b.leaving) { c.clean = true; clients.delete(res); res.end(); } }
    if (b.leaving) confirm.left(s, b.page, true); // its stream may have ended first
  });
  post('drawing', (s, b) => confirm.drawing(s, b));
  post('drawn', (s, b) => confirm.drawn(s, b));
  post('note', (s, b) => confirm.note(s, b));
  post('refresh', (s) => follower.check(s, { force: true }));
  post('save', (s, b) => library.save(s, b));
  post('dismiss', (s, b) => library.dismiss(s, b));

  app.post('/api/mcp', async (req, res) => {
    const { tool, arguments: args, caller, format = 'text' } = req.body ?? {};
    if (!Object.hasOwn(tools, tool ?? '')) return res.json({ error: `unknown tool: ${tool}`, code: 'TOOL_UNKNOWN' });
    try {
      const r = await tools[tool](args ?? {}, caller);
      return res.json(format === 'json' ? { structured: r.structured } : { text: r.text });
    } catch (e) {
      const code = e instanceof WorkshopError ? 'WORKSHOP_FAILED' : /^[A-Z][A-Z0-9_]*$/.test(e.code ?? '') && !e.syscall ? e.code : null;
      if (!code) console.error(e);
      return res.json({ error: e.message, ...(code ? { code } : {}), ...(e.details ? { details: e.details } : {}) });
    }
  });
  app.use((_, res) => res.status(404).type('text').send('not found'));
  app.use((e, _, res, __) => res.status(e.status ?? 500).json({ code: 'INVALID', error: e.message }));

  const server = await new Promise((resolve, reject) => { const x = app.listen(port, host, (e) => (e ? reject(e) : resolve(x))); });
  surfaces.start(); confirm.start(); follower.start();
  return {
    port: server.address().port, surfaces, store, follower, files, workshop, tools,
    close: async () => { follower.stop(); confirm.stop(); await surfaces.stop(); if (!given) workshop.close(); for (const r of clients.keys()) r.destroy(); server.closeAllConnections(); return new Promise((r) => server.close(r)); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PORT, CONDUCTOR_URL, CONDUCTOR_PLUGIN_DATA_DIR } = process.env;
  const missing = Object.entries({ PORT, CONDUCTOR_URL, CONDUCTOR_PLUGIN_DATA_DIR }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) { console.error(`code-surface: missing from the environment: ${missing.join(', ')}. code-conductor sets them when it starts the plugin.`); process.exit(1); }
  const s = await startServer({ port: Number(PORT), ccUrl: CONDUCTOR_URL.replace(/\/+$/, ''), dataDir: CONDUCTOR_PLUGIN_DATA_DIR });
  console.log(`code-surface: listening on ${s.port}`);
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { s.close().finally(() => process.exit(0)); });
}
