// Surfaces on disk (the conductor's files) and the app's own state per surface (DATA_DIR).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NAME_RE, validItemName } from './blocks.js';

export const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** The first id used twice among siblings, or null. An id is an address, so it must be unique where it is read. */
export function duplicateId(v) {
  if (Array.isArray(v)) {
    const seen = new Set();
    for (const e of v) {
      if (isObject(e) && e.id !== undefined) { if (seen.has(e.id)) return e.id; seen.add(e.id); }
      const inner = duplicateId(e);
      if (inner !== null) return inner;
    }
  } else if (isObject(v)) for (const e of Object.values(v)) { const inner = duplicateId(e); if (inner !== null) return inner; }
  return null;
}

function parseItem(raw) {
  let v;
  try { v = JSON.parse(raw); } catch (e) { return { error: `This file is not valid JSON: ${e.message}`, raw }; }
  if (!isObject(v)) return { error: 'An item must be a JSON object.', raw };
  if (typeof v.kind !== 'string' || !NAME_RE.test(v.kind)) return { error: 'This item does not say what "kind" it is.', raw };
  if (!Number.isInteger(v.version)) return { error: 'This item has no whole-number "version".', raw };
  const dup = duplicateId(v.data);
  if (dup !== null) return { error: `The id ${JSON.stringify(dup)} is used twice in one list. Every id must be unique.`, raw };
  return { kind: v.kind, version: v.version, title: typeof v.title === 'string' ? v.title : undefined, data: v.data ?? {}, raw };
}

const validChoice = (d) => isObject(d) && typeof d.prompt === 'string' && Array.isArray(d.options) && d.options.every((o) => isObject(o) && typeof o.id === 'string' && typeof o.label === 'string');

/** Visits an item and its `parts`, at any depth, with the address the page gives each. */
function eachPart(name, item, visit) {
  if (item.error) return;
  const walk = (ref, kind, data) => {
    visit(ref, kind, data);
    if (Array.isArray(data?.parts)) for (const p of data.parts) if (isObject(p) && typeof p.id === 'string') walk(`${ref}/${p.id}`, p.kind, p.data ?? {});
  };
  walk(name, item.kind, item.data);
}
/** Every question on an item. ref → data. */
export function questionsOf(name, item) {
  const out = {};
  eachPart(name, item, (ref, kind, data) => { if (kind === 'choice' && validChoice(data)) out[ref] = data; });
  return out;
}
/** The addresses of the plans on an item. */
export function plansOf(name, item) {
  const out = [];
  eachPart(name, item, (ref, kind) => { if (kind === 'plan') out.push(ref); });
  return out;
}

export function createStore({ root, dataDir, projectsRoot }) {
  const dirOf = (s) => path.join(root, s);
  const metaFile = (s) => path.join(dirOf(s), 'surface.json');
  const stateFile = (s) => path.join(dataDir, 'state', `${s}.json`);
  const cache = new Map();

  function readFile(file) {
    let st;
    try { st = fs.statSync(file); } catch (e) { return { error: `Cannot read ${file}: ${e.code === 'ENOENT' ? 'it does not exist' : e.message}`, raw: '', stamp: 'missing', mtime: 0 }; }
    const key = `${st.mtimeMs}:${st.size}:${st.ino}`;
    const hit = cache.get(file);
    if (hit?.key === key) return hit.item;
    let item;
    try { const raw = fs.readFileSync(file, 'utf8'); item = { ...parseItem(raw), file, stamp: `${hash(raw)}-${st.mtimeMs}`, mtime: st.mtimeMs }; } catch (e) { item = { error: `Cannot read ${file}: ${e.message}`, raw: '', stamp: key, mtime: st.mtimeMs }; }
    cache.set(file, { key, item });
    return item;
  }

  const store = {
    root,
    dirOf,
    exists: (s) => NAME_RE.test(s) && fs.existsSync(metaFile(s)),
    list() {
      try { return fs.readdirSync(root).filter((s) => store.exists(s)); } catch { return []; }
    },
    /** `{title, session, order, items: {name: item}}`; an item is parsed data or `{error, raw}`. `own` marks files in the surface's directory. */
    read(s) {
      let meta = {}; let error = null;
      try { meta = JSON.parse(fs.readFileSync(metaFile(s), 'utf8')); if (!isObject(meta)) throw new Error('not an object'); } catch (e) { meta = {}; error = e.code === 'ENOENT' ? null : `surface.json cannot be read: ${e.message}`; }
      const items = {};
      let names = [];
      try { names = fs.readdirSync(dirOf(s)); } catch { /* not written yet */ }
      for (const f of names) {
        const name = f.endsWith('.json') ? f.slice(0, -5) : '';
        if (validItemName(name)) items[name] = { ...readFile(path.join(dirOf(s), f)), own: true };
      }
      if (isObject(meta.files)) for (const [name, p] of Object.entries(meta.files)) {
        if (validItemName(name) && typeof p === 'string' && !items[name]) items[name] = { ...readFile(path.resolve(projectsRoot, p)), own: false };
      }
      const listed = (Array.isArray(meta.order) ? meta.order : []).filter((n) => items[n]);
      const order = [...new Set([...listed, ...Object.keys(items).sort()])];
      return { name: s, title: typeof meta.title === 'string' ? meta.title : s, session: typeof meta.session === 'string' ? meta.session : null, error, order, items };
    },
    /** The state of the conductor's own files, by name; a rewrite with the same content still counts. Of files elsewhere, only that they are named. */
    ownStamps(s) {
      const out = {};
      for (const [n, i] of Object.entries(store.read(s).items)) out[n] = i.own ? i.stamp : 'elsewhere';
      try { out['surface.json'] = `${fs.statSync(metaFile(s)).mtimeMs}`; } catch { /* none yet */ }
      return out;
    },
    patchMeta(s, patch) {
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(metaFile(s), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`surface.json cannot be read: ${e.message}`); }
      writeAtomic(metaFile(s), `${JSON.stringify({ ...meta, ...patch }, null, 2)}\n`);
    },
    /** Writes a block's items as files. `endedAt` (a block seen late) keeps any file written after that turn. Returns the names written. */
    applyBlock(s, block, { endedAt = null } = {}) {
      const newer = (file) => { if (endedAt === null) return false; try { return fs.statSync(file).mtimeMs > endedAt + 1; } catch { return false; } };
      const file = (n) => path.join(dirOf(s), `${n}.json`);
      const written = [];
      for (const [n, item] of Object.entries(block.items ?? {})) {
        if (newer(file(n))) continue;
        writeAtomic(file(n), `${JSON.stringify(item, null, 2)}\n`);
        // A block seen late is as old as its turn, not as new as this write.
        if (endedAt) fs.utimesSync(file(n), endedAt / 1000, endedAt / 1000);
        written.push(n);
      }
      for (const n of block.remove ?? []) if (!newer(file(n))) fs.rmSync(file(n), { force: true });
      const patch = {};
      if (typeof block.title === 'string') patch.title = block.title;
      if (Array.isArray(block.order)) patch.order = block.order;
      if (Object.keys(patch).length && !newer(metaFile(s))) store.patchMeta(s, patch);
      return written;
    },
    state(s) { try { return JSON.parse(fs.readFileSync(stateFile(s), 'utf8')); } catch { return {}; } },
    saveState(s, state) { writeAtomic(stateFile(s), JSON.stringify(state)); },
    /** Agent-made components: name → version stamp. */
    components() {
      const out = {};
      const dir = path.join(root, '_components');
      try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.js') && NAME_RE.test(f.slice(0, -3))) out[f.slice(0, -3)] = String(Math.round(fs.statSync(path.join(dir, f)).mtimeMs)); } catch { /* none */ }
      return out;
    },
  };
  return store;
}
