// Boots a throwaway code-conductor with the fake CLI and a copy of this plugin inside it.
// Everything lives in one temp directory with its own HOME, port and projects root; nothing of the caller's
// environment except PATH reaches it. Only processes started here are stopped, by PID.
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
    await sleep(60);
  }
}

/** The plugin's own frame in cc's page; with a name, once it shows that surface. */
export const frameOf = (page, name) => until(name ?? "the plugin's frame", () => page.frames().find((f) => {
  const { pathname, searchParams } = new URL(f.url(), 'http://x');
  return f !== page.mainFrame() && pathname.endsWith('/plugins/code-surface/') && (!name || searchParams.get('s') === name);
}));

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

function clone(src, dest) {
  execFileSync('git', ['clone', '-q', '--no-hardlinks', src, dest], { stdio: ['ignore', 'ignore', 'inherit'] });
  linkModules(src, dest);
}
function linkModules(src, dest) {
  fs.mkdirSync(path.join(dest, 'node_modules'));
  for (const e of fs.readdirSync(path.join(src, 'node_modules'))) fs.symlinkSync(path.join(src, 'node_modules', e), path.join(dest, 'node_modules', e));
}
/** This working tree as it is, built, as a repository of its own. */
function copyPlugin(dest) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').filter((f) => fs.existsSync(path.join(ROOT, f)));
  for (const f of files) fs.cpSync(path.join(ROOT, f), path.join(dest, f));
  for (const d of ['frontend/dist', 'frontend/dist-node']) fs.cpSync(path.join(ROOT, d), path.join(dest, d), { recursive: true });
  linkModules(ROOT, dest);
  execFileSync('git', ['init', '-q', dest]);
}

function descendants(pid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const out = [];
  const walk = (p) => rows.filter((r) => r[1] === p).forEach(([c]) => { out.push(c); walk(c); });
  walk(pid);
  return out;
}

/** `basePath`: serve cc under this path; `extraEnv`: more variables for cc. */
export async function bootScratch({ ccSrc, basePath = '', extraEnv = {}, before = () => {}, log = () => {} }) {
  if (!ccSrc) throw new Error('pass a code-conductor checkout');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-scratch-'));
  const dir = (n) => { const p = path.join(root, n); fs.mkdirSync(p, { recursive: true }); return p; };
  const cc = path.join(root, 'cc');
  const plugin = path.join(root, 'code-surface');
  log('cloning');
  clone(ccSrc, cc);
  copyPlugin(plugin);
  const home = dir('home');
  fs.writeFileSync(path.join(root, 'gitconfig'), '[user]\n\tname = scratch\n\temail = scratch@example.invalid\n');
  const iso = dir('iso');
  const scenario = path.join(root, 'scenario.json');
  const stdin = path.join(root, 'cli-stdin.jsonl');
  fs.writeFileSync(scenario, '{"events":[],"turns":[]}');
  fs.writeFileSync(stdin, '');
  const port = await freePort();
  const env = {
    PATH: process.env.PATH, HOME: home, PORT: String(port), CC_ISOLATED_ROOT: iso, TMPDIR: dir('tmp'),
    GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
    CLAUDE_BIN: `${process.execPath} ${path.join(cc, 'tests/fake-claude.mjs')}`,
    FAKE_CLAUDE_SCENARIO: scenario, FAKE_CLAUDE_TRANSCRIPT: stdin, ANTHROPIC_API_KEY: 'scratch-fake-key',
    ...(basePath ? { CC_BASE_PATH: basePath } : {}), ...extraEnv,
  };
  await before({ root, cc, iso });
  const logFile = path.join(root, 'cc.log');
  // env, bash and run-isolated.sh each exec the next, so child.pid is cc itself.
  const launch = () => { const fd = fs.openSync(logFile, 'a'); try { return spawn('env', ['-i', ...Object.entries(env).map(([k, v]) => `${k}=${v}`), 'bash', path.join(cc, 'scripts/run-isolated.sh')],
    { cwd: cc, env: {}, stdio: ['ignore', fd, fd] }); } finally { fs.closeSync(fd); } };
  let child = launch();
  const url = `http://127.0.0.1:${port}${basePath}`;

  const api = async (method, p, body) => {
    const r = await fetch(url + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${text.slice(0, 400)}`);
    return json;
  };

  async function close() {
    await api('POST', '/api/plugins/code-surface/stop', {}).catch(() => {});
    const tree = descendants(child.pid);
    child.kill('SIGTERM');
    await until('cc to exit', () => child.exitCode !== null || child.signalCode !== null, 8000).catch(() => child.kill('SIGKILL'));
    for (const p of tree) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  try {
    log(`booting cc on ${url}`);
    await until('cc to answer', async () => {
      if (child.exitCode !== null) throw new Error('cc exited');
      return (await fetch(`${url}/`)).status === 200;
    }, 180000);
    await api('POST', '/api/projects/external', { name: 'code-surface', path: plugin });
    await api('POST', '/api/plugins/rescan', {});
    await api('POST', '/api/plugins/code-surface/enable', {});
    await api('POST', '/api/plugins/code-surface/start', {});
  } catch (e) {
    const tail = fs.readFileSync(logFile, 'utf8').slice(-3000);
    await close();
    throw new Error(`${e.message}\n--- cc log ---\n${tail}`);
  }

  /** Shuts cc down as its power menu does and boots it again on the same data: it brings its sessions back itself. */
  async function restart() {
    const old = child; const tree = descendants(old.pid);
    await (await fetch(`${url}/api/admin/shutdown`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).text();
    await until('cc to exit', () => old.exitCode !== null || old.signalCode !== null, 30000);
    for (const p of tree) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
    child = launch();
    await until('cc to answer again', async () => (await fetch(`${url}/`)).status === 200, 60000);
    await api('POST', '/api/plugins/code-surface/start', {});
  }

  /** The session id of a row, which cc may know only a moment later. */
  const sidOf = async (row) => row.sessionId ?? until('a session id', async () => (await api('GET', '/api/instances')).find((r) => r.id === row.id)?.sessionId);
  const plugins = (action) => api('POST', `/api/plugins/code-surface/${action}`, {});
  return {
    url, root, api, sidOf, close, restart, logFile, plugins,
    projects: path.join(iso, 'projects'),
    /** Where cc keeps the plugin's data. */
    dataDir: path.join(iso, 'projects/.code-conductor/plugins/data/code-surface'),
    /** Processes of this cc whose command line holds `word`. */
    pids: (word) => descendants(child.pid).filter((p) => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(word); } catch { return false; } }),
    /** Calls a tool as the session does. Resolves to the structured answer; a refusal throws with its text. */
    async tool(sid, name, args) {
      const r = await fetch(`${url}/mcp/${sid}/tools/code-surface__${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
      const v = await r.json();
      if (!r.ok || v.ok === false) throw new Error(`${name}: ${JSON.stringify(v).slice(0, 1500)}`);
      return v;
    },
    /** Every user text line and control request the fake CLI has received, in order. */
    received: () => fs.readFileSync(stdin, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    /** The CLI's own id of a session that is running, which names its transcript; cc's public id is its first 8 characters. */
    backingId(sid) {
      for (const pid of descendants(child.pid)) {
        let args; try { args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); } catch { continue; } // it has ended since
        const id = args.find((a) => a.startsWith(`${sid}-`)); if (id) return id;
      }
      throw new Error(`no running CLI of the session ${sid}`);
    },
    /** Writes what the real CLI would have saved of a session, and the fake one does not: `[role, content, message id?]` lines, under the CLI's id. */
    transcript(sid, lines) {
      const folder = path.join(iso, 'claude-config/projects', path.join(iso, 'projects/.conduct').replace(/[^a-zA-Z0-9-]/g, '-'));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${sid}.jsonl`), lines.map(([role, content, id], i) => `${JSON.stringify({ type: role, uuid: `u${i}`, parentUuid: i ? `u${i - 1}` : null, isSidechain: false, sessionId: sid, message: { role, content, ...(role === 'assistant' ? { id: id ?? `msg_r${i}`, model: 'claude-sonnet-4-6', stop_reason: 'end_turn' } : {}) } })}\n`).join(''));
    },
    /** A conductor resumed from a transcript on disk, given as `[role, content]` lines; it then plays `turns`. */
    async resumed(lines, turns = []) {
      fs.writeFileSync(scenario, JSON.stringify({ events: [{ type: 'system', subtype: 'init', session_id: '$SID', cwd: '$CWD', model: 'claude-sonnet-4-6', permissionMode: '$MODE' }], turns }));
      const resume = randomUUID();
      this.transcript(resume, lines);
      return api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume });
    },
    /** A conductor session whose fake CLI plays `turns`; `on.text` picks a turn by the prompt's text. */
    async conductor(turns, { mode = 'bypassPermissions' } = {}) {
      fs.writeFileSync(scenario, JSON.stringify({
        events: [{ type: 'system', subtype: 'init', session_id: '$SID', cwd: '$CWD', model: 'claude-sonnet-4-6', permissionMode: '$MODE' }], turns,
      }));
      const row = await api('POST', '/api/instances', { project: '.conduct', mode });
      return row;
    },
  };
}
/** Types a message in cc's own chat, as its page does. */
export async function chat(cc, sid, text) {
  const { id } = (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid);
  const w = new WebSocket(`${cc.url.replace('http', 'ws')}/ws`);
  await new Promise((done, fail) => { w.onerror = fail; w.onopen = () => w.send(JSON.stringify({ t: 'prompt', id, text, reqId: 'chat' })); w.onmessage = (m) => { const v = JSON.parse(m.data); if (v.t === 'ack') (v.ok ? done : fail)(v.error); }; });
  w.close();
}
