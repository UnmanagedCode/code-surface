// A stub code-conductor speaking the frames the backend uses, and the backend started against it. The session's tools are
// called over HTTP, as cc does. harness/e2e.mjs repeats the acting tests against a real code-conductor.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.js';
import { itemOf, keyAt, namedBy } from '../shared/names.js';
import { createWorkshop } from '../src/workshop/index.js';
import { sent } from './sent.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(15); }
}
export const GRACE = 60;
/** Longer than the app waits before it judges a finished turn. */
export const settle = () => sleep(GRACE + 180);

const json = async (req) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s); };

export async function startCc() {
  // `ring`: how many of the latest events a snapshot holds.
  const cc = { ring: Infinity, frames: [], events: [], sockets: new Set(), hooks: {}, n: 0, others: [] };
  const row = cc.row = { id: 'inst-1', sessionId: 'sess1', status: 'idle', mode: 'bypassPermissions', conducted: false, awaitingUser: null, awaitingUserSource: null };
  const server = http.createServer(async (req, res) => {
    await cc.hooks.read?.(req.url);
    res.setHeader('content-type', 'application/json');
    // As cc's rows: `displayStatus` is the status, unless a test sets it apart.
    const listed = (r) => ({ awaitingWake: false, waitingOnJob: false, backgroundRuns: [], ...r, displayStatus: r.displayStatus ?? r.status });
    if (req.url === '/api/instances') return res.end(JSON.stringify([row, ...cc.others].map(listed)));
    if (cc.hooks.http) { const v = await cc.hooks.http(req); if (v) { res.statusCode = v.status ?? 200; return res.end(JSON.stringify(v.body)); } }
    // cc pages: the latest 200 events, or `limit` of them, 500 at most; with `before`, those older than that.
    if (req.url.startsWith(`/api/instances/${row.id}/events`)) {
      const q = new URL(req.url, 'http://x').searchParams; const older = q.has('before') ? cc.events.filter((e) => e._seq < Number(q.get('before'))) : cc.events;
      const events = older.slice(-Math.min(Number(q.get('limit')) || 200, 500));
      return res.end(JSON.stringify({ events, hasMore: events.length < older.length, nextBefore: events[0]?._seq ?? 0 }));
    }
    if (cc.others.some((o) => req.url.startsWith(`/api/instances/${o.id}/events`))) return res.end(JSON.stringify({ events: [], hasMore: false, nextBefore: 0 }));
    if (req.method === 'POST' && req.url === '/mcp/tools/send_prompt') {
      const { sessionId, text, plugin } = await json(req);
      if (sessionId !== row.sessionId || row.status === 'exited') return res.end(JSON.stringify({ ok: false, code: 'SESSION_NOT_LIVE', reason: 'no such live session' }));
      cc.frames.push({ t: 'prompt', text, plugin }); // beside the socket's frames, so that `prompts` and `acts` keep the order
      cc.echo(text, plugin ? { author: `plugin:${plugin}` } : {});
      return res.end(JSON.stringify({ sessionId, status: 'turn' }));
    }
    res.statusCode = 404; return res.end('{}');
  });
  const wss = new WebSocketServer({ server, path: '/ws', verifyClient: () => !cc.down });
  const all = (f) => { for (const s of cc.sockets) s.send(JSON.stringify(f)); };
  cc.emit = (ev) => { const e = { ...ev, _seq: cc.events.length }; cc.events.push(e); for (const s of cc.sockets) if (s.subscribed) s.send(JSON.stringify({ t: 'event', id: row.id, ev: e })); return e; };
  cc.set = (patch) => { Object.assign(row, patch); all({ t: 'status', id: row.id, status: row.status, mode: row.mode }); all({ t: 'instances' }); };
  /** Another session: adds its row or changes it, as cc lists a worker. */
  cc.worker = (sessionId, patch = {}) => {
    let o = cc.others.find((x) => x.sessionId === sessionId);
    if (!o) cc.others.push(o = { id: `inst-${sessionId}`, sessionId, status: 'idle', mode: 'bypassPermissions', conducted: true, awaitingUser: null, awaitingUserSource: null });
    Object.assign(o, patch); all({ t: 'instances' });
  };
  /** cc drops the row, as it does when a worker is killed. */
  cc.gone = (sessionId) => { cc.others = cc.others.filter((x) => x.sessionId !== sessionId); all({ t: 'instances' }); };
  /** A message to the session: as cc does, it clears what the session was waiting for, unless cc or a plugin's backend wrote it.
   *  One from a plugin's page does clear it. */
  cc.echo = (text, extra = {}) => { cc.set({ status: 'turn', ...(extra.author?.startsWith('plugin:') || /^(\[\[cc:|✅ CodeConductor has restarted)/.test(text) ? {} : { awaitingUser: null, awaitingUserSource: null }) }); return cc.emit({ kind: 'user_echo', text, ...pairing(text), ...extra }); };
  // As cc's correlator: the first message that opens like an answer to the latest question is stamped with it.
  const pairing = (text) => {
    const ask = cc.events.findLast((e) => e.kind === 'user_question');
    if (!ask || cc.events.some((e) => e.questionAnswer?.toolUseId === ask.toolUseId)) return {};
    const opens = ask.questions.length === 1 ? text.startsWith(`Answer to ${JSON.stringify(ask.questions[0].question)}: `) : text.startsWith('My answers:\n');
    return opens ? { questionAnswer: { toolUseId: ask.toolUseId, questions: ask.questions } } : {};
  };
  /** What a restart of cc leaves: history replayed from disk, which holds no turn ends. */
  cc.replay = () => { cc.events = [...cc.events.filter((e) => e.kind !== 'turn_end'), { kind: 'system', subtype: 'history_replayed' }].map((e, i) => ({ ...e, _seq: i })); };
  /** A turn a worker's wake-up starts. */
  cc.wake = async (...parts) => { cc.echo('[[cc:wake-callback]] A worker finished its turn.'); return cc.turn(...parts); };
  // What a replay puts in the ring: numbered from 0, with no turn ends, and texts in a shape that is no assistant_message.
  const replayed = (events) => events.filter((e) => !['turn_end', 'assistant_message', 'message_start'].includes(e.kind) && e.subtype !== 'history_replayed').map((e, i) => ({ ...e, _seq: i }));
  const mark = () => cc.emit({ kind: 'system', subtype: 'history_replayed' });
  /** Ends the session and resumes it in a new process. `subscribed`: whether the app subscribes before cc replays the history, or after. */
  cc.resume = async (subscribed) => {
    const old = cc.events; const first = row.id;
    Object.assign(row, { status: 'exited' }); all({ t: 'instances' });
    cc.events = [];
    const load = () => { cc.events = replayed(old); if (old.length) mark(); };
    const id = `${first}-again`;
    if (subscribed === 'after') { row.id = id; load(); }
    Object.assign(row, { id, status: 'idle' }); all({ t: 'instances' });
    await until('the new subscription', () => cc.frames.some((f) => f.t === 'subscribe' && f.id === id) && [...cc.sockets].every((s) => s.answered === id));
    if (subscribed === 'before') load();
  };
  /** Rewinds the session to its first `keep` events, as cc does: a reset, then the replay. With nothing left cc sends no mark. */
  cc.rewind = (keep) => {
    const old = cc.events.slice(0, keep);
    cc.events = []; all({ t: 'reset_snapshot', id: row.id, events: [] });
    cc.events = replayed(old); if (cc.events.length) mark();
  };
  /** Drops the app's connection and refuses new ones until `up`. What happens meanwhile reaches nobody. */
  cc.drop = async () => { cc.down = true; for (const s of cc.sockets) s.terminate(); await until('the connection to drop', () => !cc.sockets.size); };
  cc.up = async () => { cc.down = false; await until('the app to subscribe again', () => [...cc.sockets].some((s) => s.answered)); };
  cc.say = (text) => cc.emit({ kind: 'assistant_message', msgId: `m${++cc.n}`, blockIdx: 0, message: { content: [{ type: 'text', text }] } });
  cc.plan = (plan, extra = {}) => { const id = `plan${++cc.n}`; cc.emit({ kind: 'plan_request', toolUseId: id, plan, planPath: null, ...extra }); if (!extra.autoApproved) cc.set({ awaitingUser: 'plan', awaitingUserSource: 'tool' }); return id; };
  // cc says that it waits before it sends the question.
  cc.ask = (questions) => { const id = `ask${++cc.n}`; cc.set({ awaitingUser: 'question', awaitingUserSource: 'tool' }); cc.emit({ kind: 'user_question', toolUseId: id, questions }); return id; };
  cc.end = (extra = {}) => {
    // As cc's awaitingUser.ts: the last text of the turn as it stands, no-change line included, and never over a pending ask.
    const from = cc.events.findLastIndex((e) => e.kind === 'turn_end');
    const last = cc.events.slice(from + 1).findLast((e) => e.kind === 'assistant_message')?.message.content[0].text.replace(/[\s*_`)"']+$/, '') ?? '';
    const asks = last.endsWith('?') || /\b(should i|shall i|want me to|would you like|do you want|let me know)\b/i.test(last.split(/\n[ \t]*\n/).at(-1));
    if (!row.awaitingUser && !extra.isError && asks) Object.assign(row, { awaitingUser: 'question', awaitingUserSource: 'text' });
    const e = cc.emit({ kind: 'turn_end', subtype: 'success', isError: false, endedAt: Date.now(), ...extra }); cc.set({ status: 'idle' }); return e;
  };
  /** One whole turn: strings are said, functions act. */
  cc.turn = async (...parts) => { cc.set({ status: 'turn' }); cc.emit({ kind: 'message_start', msgId: `s${++cc.n}` }); for (const p of parts) if (typeof p === 'function') await p(); else cc.say(p); return cc.end(); };
  /** Every message that reached the session: the user's over the socket, the plugin's own over HTTP. */
  cc.prompts = () => cc.frames.filter((f) => f.t === 'prompt').map((f) => f.text);
  /** The frames that act on the session, in order. */
  cc.acts = () => cc.frames.filter((f) => f.t === 'prompt' || f.t === 'mode').map((f) => (f.t === 'mode' ? `mode:${f.mode}` : 'prompt'));

  wss.on('connection', (s) => {
    cc.sockets.add(s);
    s.on('close', () => cc.sockets.delete(s));
    s.on('message', async (raw) => {
      const f = JSON.parse(raw);
      cc.frames.push(f);
      const ack = (ok, error) => s.send(JSON.stringify({ t: 'ack', reqId: f.reqId, ok, error }));
      if (f.t === 'subscribe') { await cc.hooks.subscribe?.(f); s.subscribed = true; s.send(JSON.stringify({ t: 'snapshot', id: row.id, events: cc.events.slice(-cc.ring) })); s.answered = f.id; return; }
      if (f.t === 'mode') { row.mode = f.mode; await cc.hooks.mode?.(f); ack(true); }
      if (f.t === 'prompt') {
        const how = await cc.hooks.prompt?.(f);
        if (how === 'refuse') return ack(false, 'not now');
        if (how === 'vanish') return s.terminate();
        cc.echo(f.text, f.plugin ? { author: `plugin-page:${f.plugin}` } : {});
        if (how === 'arrive-unconfirmed') return s.terminate();
        ack(true);
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cc.url = `http://127.0.0.1:${server.address().port}`;
  cc.close = () => { for (const s of cc.sockets) s.terminate(); server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return cc;
}

export { sent };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let shared = null;
/** One workshop per test file: what it knows is keyed by content, so tests cannot disturb each other. */
export function sharedWorkshop() {
  if (shared) return shared;
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-cache-'));
  shared = Object.assign(createWorkshop({ nodeDir: path.join(ROOT, 'frontend/dist-node'), srcDir: path.join(ROOT, 'frontend/src'), cacheDir }), { cacheDir });
  after(() => { shared.close(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
  return shared;
}
sharedWorkshop();

export async function rig(t, { open = true, items = {}, options = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-test-'));
  const cc = await startCc();
  const r = { cc, dir, data: path.join(dir, 'data') };
  /** Calls a tool as the session does. */
  r.tool = async (tool, args = {}, { sessionId = 'sess1', format = 'json' } = {}) => {
    const res = await fetch(`${r.url}api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool, arguments: args, caller: { sessionId, project: null }, format }) });
    const v = await res.json();
    return v.structured ?? v;
  };
  const good = (v) => { if (v.error) throw new Error(v.error); return v; };
  /** `sent`, for items that may take the place of others: the files that filled those end. */
  const anew = (its, more) => {
    const out = sent(its, more); const had = r.app.store.exists('demo') ? Object.keys(r.app.store.meta('demo').sources) : [];
    const remove = had.filter((p) => Object.hasOwn(its ?? {}, p.split('/')[0]) && !out.sources?.[p]);
    return remove.length ? { remove, ...out } : out;
  };
  /** An update from a script (run_code), which leaves no event of its own in the session. */
  r.put = async (its, more = {}) => good(await r.tool('update_surface', { surface: 'demo', ...anew(its, more) }));
  /** The same as a tool call of the session, with the events cc emits for it. */
  r.call = async (its, more = {}) => {
    const input = anew(its, more); const toolUseId = `call${++cc.n}`;
    cc.emit({ kind: 'tool_use', toolUseId, name: 'mcp__code-conductor__code-surface__update_surface', input });
    const v = await r.tool('update_surface', { surface: 'demo', ...input });
    cc.emit({ kind: 'tool_result', toolUseId, content: v.error ?? 'ok', isError: !!v.error });
    return v;
  };
  /** The session says that nothing needs to change. While the backend is stopped it cannot. */
  r.quiet = async () => r.app.stopped || good(await r.tool('update_surface', { surface: 'demo', no_change: true }));
  /** Writes a file outside the surface, and gives what stands for its content (`sent`). */
  r.file = (name, v) => { fs.writeFileSync(path.join(dir, name), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); return { file: { path: path.join(dir, name) } }; };
  r.stop = async () => { r.app.stopped = true; await r.app.close(); };
  r.boot = async (port = 0) => {
    r.app = await startServer({ port, ccUrl: cc.url, mcpUrl: `${cc.url}/mcp`, dataDir: r.data, graceMs: GRACE, pollMs: 40, workshop: sharedWorkshop(), ...options });
    r.url = `http://127.0.0.1:${r.app.port}/`;
    if (open) await r.open();
  };
  r.open = async () => { if (!r.app.store.exists('demo') || r.app.surfaces.finished('demo')) return; await r.post('open'); await until('the session to be followed', () => r.app.surfaces.tracked.get('demo')?.live); };
  r.post = async (p, body = {}) => {
    const res = await fetch(`${r.url}api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: 'demo', ...body }) });
    return { status: res.status, ...(await res.json()) };
  };
  /** The content key of an address, as a page has it that shows the newest version. */
  r.key = (ref) => keyAt(r.view().items[itemOf(ref)]?.keys, ref);
  /** What a page puts on words that are entered at an address now. */
  r.words = (ref) => ({ seen: r.key(ref), about: namedBy(r.view().items[itemOf(ref)]?.entries ?? {}, ref), itemAt: r.view().at });
  /** Sends as a page does that shows everything in its newest version, unless a draft says otherwise with `seen`, or the plan with `key`. */
  r.submit = (body) => r.post('submit', { ...body, ...(body.plan ? { plan: { key: r.key(body.plan.item), ...body.plan } } : {}),
    ...Object.fromEntries(['answers', 'ticks', 'comments', 'fields'].filter((k) => Array.isArray(body[k])).map((k) => [k, body[k].map((d) => (d?.ref ? { seen: r.key(d.ref), ...d } : d))])) });
  r.view = () => r.app.surfaces.view('demo');
  /** What the user answered to a question, or null while it is open. */
  r.said = (ref) => r.app.surfaces.questions('demo').find((q) => q.ref === ref).said;
  const wasOpen = open; open = false;
  await r.boot();
  t.after(async () => { if (!r.app.stopped) await r.app.close(); await cc.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  good(await r.tool('update_surface', { surface: 'demo', title: 'Demo', ...sent(items) }));
  open = wasOpen; if (open) await r.open();
  return r;
}

export const text = (s) => ({ kind: 'text', data: { text: s } });
export const choice = (prompt = 'Which store?', labels = ['SQLite', 'Files'], extra = {}) => ({ kind: 'choice', data: { prompt, options: labels.map((l) => ({ id: l.toLowerCase(), label: l })), ...extra } });
export const plan = (title = 'Step one') => ({ kind: 'plan', title: 'The plan', data: { items: [{ id: 'one', title, verified: true }, { id: 'two', title: 'Step two' }] } });
export const block = (v) => `\n\`\`\`surface\n${JSON.stringify(v)}\n\`\`\`\n`;
