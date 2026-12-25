// Boots a throwaway code-conductor with the fake CLI and a clone of code-artifact inside it.
// Everything lives in one temp directory with its own HOME, port and projects root; nothing of the caller's
// environment except PATH reaches it. Only processes started here are stopped, by PID.
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
    await sleep(60);
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

function clone(src, dest) {
  execFileSync('git', ['clone', '-q', '--no-hardlinks', src, dest], { stdio: ['ignore', 'ignore', 'inherit'] });
  fs.mkdirSync(path.join(dest, 'node_modules'));
  for (const e of fs.readdirSync(path.join(src, 'node_modules'))) {
    fs.symlinkSync(path.join(src, 'node_modules', e), path.join(dest, 'node_modules', e));
  }
}

function descendants(pid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const out = [];
  const walk = (p) => rows.filter((r) => r[1] === p).forEach(([c]) => { out.push(c); walk(c); });
  walk(pid);
  return out;
}

export async function bootScratch({ ccSrc, artifactSrc, log = () => {} }) {
  if (!ccSrc || !artifactSrc) throw new Error('pass the code-conductor and code-artifact checkouts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-scratch-'));
  const dir = (n) => { const p = path.join(root, n); fs.mkdirSync(p, { recursive: true }); return p; };
  const cc = path.join(root, 'cc');
  const artifact = path.join(root, 'code-artifact');
  log('cloning');
  clone(ccSrc, cc);
  clone(artifactSrc, artifact);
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
  };
  const logFile = path.join(root, 'cc.log');
  const fd = fs.openSync(logFile, 'a');
  // env, bash and run-isolated.sh each exec the next, so child.pid is cc itself.
  const child = spawn('env', ['-i', ...Object.entries(env).map(([k, v]) => `${k}=${v}`), 'bash', path.join(cc, 'scripts/run-isolated.sh')],
    { cwd: cc, env: {}, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  const url = `http://127.0.0.1:${port}`;
  const surfaces = path.join(iso, 'projects/.conduct/surfaces');

  const api = async (method, p, body) => {
    const r = await fetch(url + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${text.slice(0, 400)}`);
    return json;
  };

  async function close() {
    await api('POST', '/api/plugins/code-artifact/stop', {}).catch(() => {});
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
    await api('POST', '/api/projects/external', { name: 'code-artifact', path: artifact });
    await api('POST', '/api/plugins/rescan', {});
    await api('POST', '/api/plugins/code-artifact/enable', {});
    await api('POST', '/api/plugins/code-artifact/start', {});
  } catch (e) {
    const tail = fs.readFileSync(logFile, 'utf8').slice(-3000);
    await close();
    throw new Error(`${e.message}\n--- cc log ---\n${tail}`);
  }

  const artifactApi = (method, p, body) => api(method, `/plugins/code-artifact/api/${p}`, body);
  return {
    url, root, surfaces, api, close, logFile, artifactApi,
    projects: path.join(iso, 'projects'),
    /** Every user text line and control request the fake CLI has received, in order. */
    received: () => fs.readFileSync(stdin, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    async publishApp(src, title) {
      const r = await artifactApi('POST', 'mcp', { tool: 'publish_artifact', arguments: { path: src, title, project: 'code-artifact' }, caller: {}, format: 'json' });
      if (!r.structured) throw new Error(JSON.stringify(r));
      const { id } = r.structured;
      await this.startApp(id);
      return id;
    },
    async startApp(id) {
      await artifactApi('POST', `apps/${id}/start`, {});
      await until('the app to run', async () => {
        const s = await artifactApi('GET', `apps/${id}`);
        if (s.status === 'failed') throw new Error(s.error);
        return s.status === 'running';
      }, 180000);
    },
    stopApp: (id) => artifactApi('POST', `apps/${id}/stop`, {}),
    /** A conductor resumed from a transcript on disk, given as `[role, content]` lines; it then plays `turns`. */
    async resumed(lines, turns = []) {
      fs.writeFileSync(scenario, JSON.stringify({ events: [{ type: 'system', subtype: 'init', session_id: '$SID', cwd: '$CWD', model: 'claude-sonnet-4-6', permissionMode: '$MODE' }], turns }));
      const resume = randomUUID();
      const folder = path.join(iso, 'claude-config/projects', path.join(iso, 'projects/.conduct').replace(/[^a-zA-Z0-9-]/g, '-'));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${resume}.jsonl`), lines.map(([role, content], i) => `${JSON.stringify({ type: role, uuid: `u${i}`, parentUuid: i ? `u${i - 1}` : null, isSidechain: false, sessionId: resume, message: { role, content, ...(role === 'assistant' ? { id: `msg_r${i}`, model: 'claude-sonnet-4-6', stop_reason: 'end_turn' } : {}) } })}\n`).join(''));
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
