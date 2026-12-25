#!/usr/bin/env node
// Copies a surface kept as loose item files into the plugin's store, with its answers, plan and sent drafts.
// It draws every item first, and writes either the whole surface or nothing. The source is only read.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCc } from '../src/cc.js';
import { createFiles } from '../src/files.js';
import { eachPart, isObject, keysOf } from '../src/items.js';
import { itemOf, NAME_RE } from '../shared/names.js';
import { createStore } from '../src/store.js';
import { createUpdates, problemLine } from '../src/updates.js';
import { createWorkshop } from '../src/workshop/index.js';

const USAGE = 'usage: node scripts/move-surface.mjs --from <directory of the surface> --state <its state file> --data <data directory of the plugin>';
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = /^(https?:|data:|blob:)/i;
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
/** How the loose files were stamped, which is what the state refers to. */
const oldStamp = (raw, mtimeMs) => `${createHash('sha1').update(raw).digest('hex').slice(0, 12)}-${mtimeMs}`;

/**
 * Resolves to `{name, items, dropped, unshown}`; `dropped` lists what the state said about items that have changed since,
 * `unshown` what the items hold that their kinds do not show.
 */
export async function moveSurface({ from, state: stateFile, data, workshop: given }) {
  const dir = path.resolve(from); const name = path.basename(dir);
  const refuse = (lines) => { throw new Error(`Nothing was moved.\n${lines.map((l) => `- ${l}`).join('\n')}`); };
  if (!NAME_RE.test(name)) refuse([`"${name}" is no surface name.`]);
  if (!fs.existsSync(path.join(dir, 'surface.json'))) refuse([`There is no surface.json in ${dir}.`]);
  const target = path.join(path.resolve(data), 'surfaces', name);
  if (fs.existsSync(target)) refuse([`The plugin already has a surface "${name}".`]);
  const meta = readJson(path.join(dir, 'surface.json')); const old = readJson(path.resolve(stateFile));
  const problems = []; const unshown = [];

  // ── What there is ──
  const found = new Map(); // item name → {item, at, was}
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'surface.json')) {
    const file = path.join(dir, f); const raw = fs.readFileSync(file, 'utf8'); const { mtimeMs } = fs.statSync(file);
    let item;
    try { item = JSON.parse(raw); } catch (e) { problems.push(`${f} is not valid JSON: ${e.message}`); continue; }
    if (!isObject(item)) { problems.push(`${f} holds no item.`); continue; }
    eachPart('', item, (_, part) => {
      if (part.kind !== 'image' || typeof part.data?.src !== 'string' || WEB.test(part.data.src)) return;
      const { src, ...rest } = part.data;
      Object.assign(part, { data: rest, files: { ...part.files, src: { path: path.resolve(dir, src) } } });
    });
    eachPart('', item, (_, part) => { // a plan's step had its text in `detail`
      if (part.kind === 'plan' && Array.isArray(part.data?.items)) for (const step of part.data.items) if (step?.detail !== undefined && step.text === undefined) { step.text = step.detail; delete step.detail; }
      delete part.version;
    });
    found.set(f.slice(0, -5), { item, at: mtimeMs, was: oldStamp(raw, mtimeMs) });
  }
  const projects = path.resolve(dir, '../../..'); // the directory that paths in `files` start from
  for (const [n, p] of Object.entries(meta.files ?? {})) {
    if (found.has(n)) continue; // a file in the surface's own directory was the one shown
    const file = path.resolve(projects, p); const st = fs.statSync(file, { throwIfNoEntry: false });
    found.set(n, { item: { file: { path: file } }, at: st?.mtimeMs ?? Date.now(), was: st ? oldStamp(fs.readFileSync(file, 'utf8'), st.mtimeMs) : null });
  }

  // ── Built aside, and moved into place at the end ──
  fs.mkdirSync(path.resolve(data), { recursive: true, mode: 0o700 });
  const aside = fs.mkdtempSync(path.join(path.resolve(data), '.moving-'));
  const cacheDir = path.join(aside, 'cache'); fs.mkdirSync(cacheDir);
  const workshop = given ?? createWorkshop({ nodeDir: path.join(HERE, 'frontend/dist-node'), srcDir: path.join(HERE, 'frontend/src'), cacheDir });
  try {
    let files; const store = createStore({ dataDir: aside, live: (...a) => files?.live(...a) ?? null });
    files = createFiles({ store, cc: createCc('http://127.0.0.1:0'), cacheDir });
    const updates = createUpdates({ store, workshop, cacheDir, files });
    store.create(name, { title: typeof meta.title === 'string' ? meta.title : name, session: meta.session ?? null });
    for (const [n, { item, at }] of found) {
      const put = (lenient) => updates.apply(name, { items: { [n]: item } }, { at, lenient }).then(() => [], (e) => { if (!e.details?.problems) throw e; return e.details.problems.map(problemLine); });
      const strict = await put(false);
      if (strict.length) { const left = await put(true); if (left.length) problems.push(...left); else unshown.push(...strict); }
    }
    if (problems.length) refuse(problems);
    store.patchMeta(name, { order: (meta.order ?? []).filter((n) => found.has(n)), at: fs.statSync(path.join(dir, 'surface.json')).mtimeMs });

    const shown = store.read(name).items; const dropped = [];
    const keys = Object.assign({}, ...Object.entries(shown).map(([n, i]) => keysOf(n, i)));
    const restamp = (stamps) => Object.fromEntries(Object.entries(stamps ?? {}).flatMap(([ref, stamp]) => {
      if (found.get(itemOf(ref))?.was === stamp && keys[ref]) return [[ref, keys[ref]]];
      dropped.push(ref); return [];
    }));
    const { closedFor, answered, said, plan, sentDrafts, sent, openedAt } = old;
    store.saveState(name, { sent, openedAt, sentDrafts, answered: Object.fromEntries(Object.entries(restamp(answered)).map(([ref, key]) => [ref, { key, said: said?.[ref] ?? '' }])),
      ...(plan ? { plan: { ...plan, items: restamp(plan.items) } } : {}), ...(closedFor ? { finishedFor: closedFor } : {}) });
    createStore({ dataDir: path.resolve(data) }); // refuses a store of a newer format
    if (fs.existsSync(target)) refuse([`The plugin already has a surface "${name}".`]);
    fs.renameSync(path.join(aside, 'surfaces', name), target);
    return { name, items: [...found.keys()], dropped, unshown };
  } finally {
    if (!given) workshop.close();
    fs.rmSync(aside, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = { type: 'string' };
  const { values: v } = parseArgs({ options: { from: text, state: text, data: text } });
  if (!v.from || !v.state || !v.data) { console.error(USAGE); process.exit(2); }
  try {
    const r = await moveSurface(v);
    console.log(`Moved "${r.name}": ${r.items.join(', ')}.${r.dropped.length ? `\nAnswered or planned before the item changed, so not carried over: ${r.dropped.join(', ')}.` : ''}${r.unshown.length ? `\nKept, but not shown:\n${r.unshown.map((l) => `- ${l}`).join('\n')}` : ''}`);
    process.exit(0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
