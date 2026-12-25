// The workshop's child process: compiles components, draws items once and builds stylesheets. It runs code that agents
// wrote, so it may hang, run out of memory or end at any point; index.js deals with that.
import fs from 'node:fs/promises';
import path from 'node:path';
import proc from 'node:process';
import { pathToFileURL } from 'node:url';
import { BUILT_IN, isBuiltIn } from '../../shared/names.js';
import { CompileError, compile, componentIn, FILES, readRuntime } from './compile.js';
import { compiledIn, inSource } from './positions.js';
import { sheet } from './styles.js';

const { nodeDir, srcDir, cacheDir } = JSON.parse(proc.argv[2]);
const trial = await import(pathToFileURL(path.join(nodeDir, 'trial.js')).href);
const runtime = readRuntime(nodeDir);
await fs.mkdir(cacheDir, { recursive: true });
const { classes } = JSON.parse(await fs.readFile(path.join(nodeDir, 'classes.json'), 'utf8'));

const send = (msg) => new Promise((resolve) => { proc.send(msg, resolve); });
proc.on('unhandledRejection', () => {});
proc.on('uncaughtException', () => {});
proc.on('disconnect', () => proc.exit(0));
for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[name] = () => {};

// While a component's code runs, it finds what a browser has while drawing: no Node, and nothing that goes on afterwards.
const never = () => new Promise(() => {});
class Inert { addEventListener() {} removeEventListener() {} send() {} close() {} }
const BARE = { process: undefined, Buffer: undefined, global: undefined, setImmediate: undefined, clearImmediate: undefined,
  fetch: never, WebSocket: Inert, EventSource: Inert, setTimeout: () => 0, setInterval: () => 0 };
async function bare(fn) {
  const old = Object.keys(BARE).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, v] of Object.entries(BARE)) { delete globalThis[k]; if (v) globalThis[k] = v; }
  try { return await fn(); } finally { for (const [k, d] of old) { delete globalThis[k]; if (d) Object.defineProperty(globalThis, k, d); } }
}

async function write(file, text) {
  const tmp = `${file}.${proc.pid}.tmp`;
  await fs.writeFile(tmp, text); await fs.rename(tmp, file);
}
const LATER = /^(window|document|localStorage|sessionStorage|location|matchMedia|requestAnimationFrame|getComputedStyle|ResizeObserver|IntersectionObserver|MutationObserver|HTMLElement|Image) is not defined/;
function explain(e, sources) {
  const message = LATER.test(e.message) ? `${e.message} while drawing: use it in an effect or an event handler.` : e.message;
  const at = compiledIn(e.stack);
  return { message, ...(at && sources[at.name] ? inSource(at, sources[at.name].map, sources[at.name].source) : {}) };
}

async function tryOut(id, { components, known, items, skip }) {
  const problems = []; const notes = []; const failed = new Set(); const abouts = {}; const sources = {};
  const starting = (at) => send({ id, starting: at });
  for (const [name, { hash, source }] of Object.entries(components)) {
    const at = `${name}.tsx`;
    if (skip.includes(at)) { failed.add(name); continue; }
    try {
      const { map, emit } = compile(name, source, { runtime, known: (n) => isBuiltIn(n) || known.includes(n) });
      sources[name] = { map, source };
      const base = path.join(cacheDir, `${name}.${hash}`);
      await write(`${base}.map`, JSON.stringify(map));
      await write(`${base}.js`, emit((s) => (componentIn(s) ? `../live/${componentIn(s)}.js` : `../runtime/${FILES[s]}.js`)));
      await write(`${base}.mjs`, emit((s) => (componentIn(s) ? `./live.${componentIn(s)}.mjs` : pathToFileURL(path.join(nodeDir, 'runtime', `${FILES[s]}.js`)).href)));
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;
      failed.add(name); problems.push({ at, where: e.where, message: e.message, frame: e.frame });
    }
  }
  for (const name of new Set([...BUILT_IN, ...known, ...Object.keys(components)])) await write(path.join(cacheDir, `live.${name}.mjs`), liveModule(name));
  for (const [name, { hash }] of Object.entries(components)) {
    if (failed.has(name)) continue;
    const at = `${name}.tsx`;
    await starting(at);
    try {
      const m = await bare(() => import(pathToFileURL(path.join(cacheDir, `${name}.${hash}.mjs`)).href));
      trial.provide(name, hash, m);
      abouts[name] = m.about ? JSON.parse(JSON.stringify(m.about)) : null;
    } catch (e) { failed.add(name); problems.push({ at, ...explain(e instanceof Error ? e : new Error(String(e)), sources) }); }
  }
  for (const { address, spec, versions, lenient } of items) {
    if (Object.keys(versions).some((n) => failed.has(n))) continue; // that component's own problem says it
    const drawn = await bare(() => trial.draw(spec, address, versions, starting, skip, lenient ? 'note' : 'refuse'));
    for (const p of drawn.problems) problems.push({ at: p.at, ...explain(p, sources) });
    notes.push(...drawn.notes);
  }
  return { problems, notes, abouts };
}
const liveModule = (name) => `import { live } from ${JSON.stringify(pathToFileURL(path.join(nodeDir, 'runtime', 'host.js')).href)};\nexport default live(${JSON.stringify(name)});\n`;

const JOBS = {
  tryOut,
  async styles(id, { file, sources }) { await write(path.join(cacheDir, file), await sheet(srcDir, classes, sources)); return {}; },
};
proc.on('message', async ({ id, job, args }) => {
  try { await send({ id, done: await JOBS[job](id, args) }); } catch (e) { await send({ id, broken: e?.stack ?? String(e) }); }
});
await send({ ready: true });
