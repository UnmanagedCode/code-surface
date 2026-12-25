// Tries out what an agent wrote before any page gets it: compiles its components and draws its items once, in a child
// process that can always be killed. The child starts on the first job and is ended when it has been idle.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'child.js');
const START_MS = 30_000;

/** Component versions, name → hash, as `components` of `tryOut`. */
export const toBuild = (versions, sourceOf) => Object.fromEntries(Object.entries(versions).map(([name, hash]) => [name, { hash, source: sourceOf(name, hash) }]));

export class WorkshopError extends Error {}

/**
 * `stepMs`: how long one component may take to load, or one part to draw; counted from when the child says it begins.
 * `jobMs`: how long a job may take in all. `idleMs`: after this long without a job, the child is ended.
 */
export function createWorkshop({ nodeDir, srcDir, cacheDir, stepMs = 2000, jobMs = 20_000, idleMs = 60_000, entry = CHILD }) {
  let child = null; // {proc, ready, current, ended}
  let starting = null; // a child that is not ready yet
  let closed = false;
  let last = Promise.resolve();
  let nextId = 1;
  let idle = null;

  function start() {
    const p = spawn(process.execPath, ['--max-old-space-size=512', entry, JSON.stringify({ nodeDir, srcDir, cacheDir })], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    const c = { proc: p, onMessage: () => {}, onEnd: () => {}, ended: false, stderr: '' };
    p.stderr.on('data', (d) => { c.stderr = (c.stderr + d).slice(-4000); });
    p.on('message', (m) => c.onMessage(m));
    const end = (why) => { if (c.ended) return; c.ended = true; if (child === c) child = null; c.onEnd(why); };
    p.on('error', (e) => end(e.message));
    p.on('exit', (code, signal) => end(/heap out of memory/.test(c.stderr) || signal === 'SIGABRT' || code === 134 ? 'memory' : 'exit'));
    c.kill = () => { p.kill('SIGKILL'); end('killed'); };
    return c;
  }

  async function ready() {
    if (closed) throw new WorkshopError('The plugin is stopping, so this was not tried out.');
    if (child) return child;
    const c = starting = start();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { c.kill(); }, START_MS);
      c.onMessage = (m) => { if (m.ready) { clearTimeout(timer); resolve(); } };
      c.onEnd = (why) => { clearTimeout(timer); reject(new WorkshopError(`The process that tries out components did not start (${why}). ${c.stderr}`.trim())); };
    }).finally(() => { starting = null; });
    child = c;
    return c;
  }

  /** One attempt: `{done}`, or `{stopped, at}` when the child hung or ended at that step. */
  async function attempt(job, args, until) {
    const c = await ready();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      let at = null; let step = null;
      const finish = (fn, v) => { clearTimeout(step); clearTimeout(total); c.onMessage = () => {}; c.onEnd = () => {}; fn(v); };
      const stop = (stopped) => { const where = at; finish(resolve, { stopped, at: where }); c.kill(); };
      const total = setTimeout(() => stop('late'), Math.max(0, until - Date.now()));
      c.onEnd = (why) => finish(resolve, { stopped: why, at });
      c.onMessage = (m) => {
        if (m.id !== id) return;
        clearTimeout(step);
        if (m.starting !== undefined) { at = m.starting; step = setTimeout(() => stop('hang'), stepMs); }
        else if (m.done) finish(resolve, { done: m.done });
        else finish(reject, new WorkshopError(m.broken));
      };
      c.proc.send({ id, job, args }, (e) => { if (e && !c.ended) c.kill(); });
    });
  }

  const WHY = {
    hang: `It did not finish within ${stepMs / 1000} seconds: is there a loop that never ends?`,
    memory: 'It used too much memory.',
    exit: 'The process drawing it ended.',
  };
  /** Runs a job; a step that stops the child is left out, and the rest goes on in a fresh one. */
  async function run(job, args) {
    clearTimeout(idle);
    const until = Date.now() + jobMs;
    const problems = []; const skip = [];
    try {
      for (;;) {
        const r = await attempt(job, { ...args, skip }, until);
        if (r.done) return { ...r.done, problems: [...problems, ...(r.done.problems ?? [])] };
        if (r.stopped === 'late') throw new WorkshopError(`Trying this out took longer than ${jobMs / 1000} seconds.${problems.length ? ` Found so far: ${problems.map((p) => `${p.at}: ${p.message}`).join(' ')}` : ''}`);
        if (r.at === null) throw new WorkshopError(`The process that tries out components ended (${r.stopped}).`);
        skip.push(r.at); problems.push({ at: r.at, message: WHY[r.stopped] ?? WHY.exit });
      }
    } finally {
      if (!closed) idle = setTimeout(() => child?.kill(), idleMs);
      idle?.unref();
    }
  }
  const queue = (job, args) => { const p = last.then(() => run(job, args)); last = p.catch(() => {}); return p; };

  return {
    /**
     * `components`: name → `{hash, source}` to compile and load; `known`: other names they may import;
     * `items`: `[{address, spec, versions, lenient}]` to draw; with `lenient`, a field that a kind does not know is no problem. Resolves to `{problems: [{at, message, where?, frame?}], abouts}`.
     */
    tryOut: ({ components = {}, known = [], items = [] }) => queue('tryOut', { components, known, items }),
    /** Writes the stylesheet for a page with these component sources to `file` in the cache. */
    styles: ({ file, sources }) => queue('styles', { file, sources }),
    pid: () => child?.proc.pid ?? null,
    /** For good: a job that runs or waits is refused, and starts no other child. */
    close() { closed = true; clearTimeout(idle); child?.kill(); starting?.kill(); },
  };
}
