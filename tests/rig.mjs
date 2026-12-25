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
import { createStore } from '../src/store.js';
import { itemOf, seenAt } from '../shared/seen.js';
import { createWorkshop } from '../src/workshop/index.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(15); }
}
export const GRACE = 60;
/** Longer than the app waits before it judges a finished turn. */
export const settle = () => sleep(GRACE + 180);

export async function startCc() {
  // `ring`: how many of the latest events a snapshot holds; `page`: how many one page of history holds.
  const cc = { ring: Infinity, page: 500, frames: [], events: [], sockets: new Set(), hooks: {}, n: 0, others: [] };
  const row = cc.row = { id: 'inst-1', sessionId: 'sess1', status: 'idle', mode: 'bypassPermissions', conducted: false, awaitingUser: null, awaitingUserSource: null };
  const server = http.createServer(async (req, res) => {
    await cc.hooks.read?.(req.url);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/instances') return res.end(JSON.stringify([row, ...cc.others]));
    if (cc.hooks.http) { const v = await cc.hooks.http(req); if (v) { res.statusCode = v.status ?? 200; return res.end(JSON.stringify(v.body)); } }
    if (req.url.startsWith(`/api/instances/${row.id}/lineage-events`)) {
      if (cc.hooks.page?.() === 'fail') { res.statusCode = 500; return res.end('{}'); }
      // Disk holds no turn ends. `cc.renewed` is the transcript before a context renewal, with its own numbering.
      const u = new URL(req.url, 'http://x').searchParams;
      const old = u.get('segment') === 'old';
      const all = old ? cc.renewed : cc.events;
      const before = Number(u.get('before') ?? all.length); const from = Math.max(0, before - cc.page);
      const events = all.slice(from, before).filter((e) => e.kind !== 'turn_end' || (!old && e._seq >= all.length - cc.ring));
      const more = from > 0 ? { hasMore: true, segment: old ? 'old' : null, nextBefore: from } : !old && cc.renewed ? { hasMore: true, segment: 'old', nextBefore: null } : { hasMore: false, segment: null, nextBefore: 0 };
      return res.end(JSON.stringify({ events, ...more }));
    }
    if (req.url.startsWith(`/api/instances/${row.id}/events`)) {
      const before = Number(new URL(req.url, 'http://x').searchParams.get('before') ?? cc.events.length);
      const from = Math.max(0, before - cc.page);
      return res.end(JSON.stringify({ events: cc.events.slice(from, before).filter((e) => e.kind !== 'turn_end' || e._seq >= cc.events.length - cc.ring), hasMore: from > 0, nextBefore: from }));
    }
    res.statusCode = 404; return res.end('{}');
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  const all = (f) => { for (const s of cc.sockets) s.send(JSON.stringify(f)); };
  cc.emit = (ev) => { const e = { ...ev, _seq: cc.events.length }; cc.events.push(e); for (const s of cc.sockets) if (s.subscribed) s.send(JSON.stringify({ t: 'event', id: row.id, ev: e })); return e; };
  cc.set = (patch) => { Object.assign(row, patch); all({ t: 'status', id: row.id, status: row.status, mode: row.mode }); all({ t: 'instances' }); };
  /** A user message, whoever typed it: as cc does, it clears what the session was waiting for, unless cc wrote it itself. */
  cc.echo = (text, extra = {}) => { cc.set({ status: 'turn', ...(/^(\[\[cc:|✅ CodeConductor has restarted)/.test(text) ? {} : { awaitingUser: null, awaitingUserSource: null }) }); return cc.emit({ kind: 'user_echo', text, ...pairing(text), ...extra }); };
  // As cc's correlator: the first message that opens like an answer to the latest question is stamped with it.
  const pairing = (text) => {
    const ask = cc.events.findLast((e) => e.kind === 'user_question');
    if (!ask || cc.events.some((e) => e.questionAnswer?.toolUseId === ask.toolUseId)) return {};
    const opens = ask.questions.length === 1 ? text.startsWith(`Answer to ${JSON.stringify(ask.questions[0].question)}: `) : text.startsWith('My answers:\n');
    return opens ? { questionAnswer: { toolUseId: ask.toolUseId, questions: ask.questions } } : {};
  };
  /** What a restart of cc leaves: history replayed from disk, which holds no turn ends. */
  cc.renew = () => { cc.renewed = cc.events.map((e, i) => ({ ...e, _seq: i })); cc.events = [{ kind: 'system', subtype: 'init', _seq: 0 }]; };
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
  cc.say = (text) => cc.emit({ kind: 'assistant_message', msgId: `m${++cc.n}`, blockIdx: 0, message: { content: [{ type: 'text', text }] } });
  cc.plan = (plan, extra = {}) => { const id = `plan${++cc.n}`; cc.emit({ kind: 'plan_request', toolUseId: id, plan, planPath: null, ...extra }); if (!extra.autoApproved) cc.set({ awaitingUser: 'plan', awaitingUserSource: 'tool' }); return id; };
  cc.ask = (questions) => { const id = `ask${++cc.n}`; cc.emit({ kind: 'user_question', toolUseId: id, questions }); cc.set({ awaitingUser: 'question', awaitingUserSource: 'tool' }); return id; };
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
        cc.echo(f.text);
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
  /** An update from a script (run_code), which leaves no event of its own in the session. */
  r.put = async (its, more = {}) => good(await r.tool('update_surface', { surface: 'demo', items: its, ...more }));
  /** The same as a tool call of the session, with the events cc emits for it. */
  r.call = async (its, more = {}) => {
    const input = { items: its, ...more }; const toolUseId = `call${++cc.n}`;
    cc.emit({ kind: 'tool_use', toolUseId, name: 'mcp__code-conductor__code-surface__update_surface', input });
    const v = await r.tool('update_surface', { surface: 'demo', ...input });
    cc.emit({ kind: 'tool_result', toolUseId, content: v.error ?? 'ok', isError: !!v.error });
    return v;
  };
  /** The session says that nothing needs to change. While the backend is stopped it cannot. */
  r.quiet = async () => r.app.stopped || good(await r.tool('update_surface', { surface: 'demo', no_change: true }));
  /** A file outside the surface, and the item that shows it. */
  r.file = (name, v) => { fs.writeFileSync(path.join(dir, name), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); return { file: { path: path.join(dir, name) } }; };
  /** Writes an item while the backend is stopped, as an update shortly before the stop would have. */
  r.offline = (name, item) => createStore({ dataDir: r.data }).putItem('demo', name, { item, components: {} });
  r.stop = async () => { r.app.stopped = true; await r.app.close(); };
  r.boot = async (port = 0) => {
    r.app = await startServer({ port, ccUrl: cc.url, dataDir: r.data, graceMs: GRACE, pollMs: 40, workshop: sharedWorkshop(), ...options });
    r.url = `http://127.0.0.1:${r.app.port}/`;
    if (open) await r.open();
  };
  r.open = async () => { if (!r.app.store.exists('demo') || r.app.surfaces.finished('demo')) return; await r.post('open'); await until('the session to be followed', () => r.app.surfaces.tracked.get('demo')?.live); };
  r.post = async (p, body = {}) => {
    const res = await fetch(`${r.url}api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: 'demo', ...body }) });
    return { status: res.status, ...(await res.json()) };
  };
  let n = 0;
  /** Sends as a page does that shows every item in its newest version, unless `drawn` says otherwise. */
  r.submit = (body) => {
    const { items } = r.view();
    const asSeen = Object.fromEntries(['answers', 'ticks', 'fields'].filter((k) => Array.isArray(body[k])).map((k) => [k, body[k].map((d) => (d?.ref && items[itemOf(d.ref)] ? { drawn: seenAt(k, d, items[itemOf(d.ref)]), ...d } : d))]));
    return r.post('submit', { submitId: `submit-${++n}`, drawn: r.drawn(), ...body, ...asSeen });
  };
  r.drawn = () => Object.fromEntries(Object.entries(r.view().items).map(([k, i]) => [k, i.key]));
  r.view = () => r.app.surfaces.view('demo');
  /** What a page adds to a pick, or with `ids` a tick, that is made on the version that is open now. */
  r.seen = (ref, ids) => seenAt(ids ? 'ticks' : 'answers', { ref, ids, picks: ['x'] }, r.view().items[itemOf(ref)]);
  const wasOpen = open; open = false;
  await r.boot();
  t.after(async () => { if (!r.app.stopped) await r.app.close(); await cc.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  good(await r.tool('update_surface', { surface: 'demo', title: 'Demo', items }));
  open = wasOpen; if (open) await r.open();
  return r;
}

export const text = (s) => ({ kind: 'text', data: { text: s } });
export const choice = (prompt = 'Which store?', labels = ['SQLite', 'Files'], extra = {}) => ({ kind: 'choice', data: { prompt, options: labels.map((l) => ({ id: l.toLowerCase(), label: l })), ...extra } });
export const plan = (title = 'Step one') => ({ kind: 'plan', title: 'The plan', data: { items: [{ id: 'one', title, verified: true }, { id: 'two', title: 'Step two' }] } });
export const block = (v) => `\n\`\`\`surface\n${JSON.stringify(v)}\n\`\`\`\n`;
/** A plan put up and approved in an earlier turn. */
export const approvedLongAgo = async (r) => {
  await r.cc.turn(() => r.cc.plan('# An old plan')); r.cc.echo('I approve the plan.'); r.cc.say('Working.'); r.cc.end();
};
/** cc restarts: the app follows the replayed history from its start. */
export async function restart(r) {
  await r.stop();
  r.cc.replay();
  await r.boot(); await settle();
}
