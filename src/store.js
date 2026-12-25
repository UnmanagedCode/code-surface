// Surfaces on disk, one directory each. This process is the only writer while it runs, so what was read stays in memory.
import fs from 'node:fs';
import path from 'node:path';
import { NAME_RE } from '../shared/names.js';
import { hash } from './items.js';

export const FORMAT = 1;

export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
const writeJson = (file, v) => writeAtomic(file, `${JSON.stringify(v, null, 2)}\n`);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const names = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

/**
 * `live(surface, name, item)` gives an item as its files make it now: `{item, key, at, waiting}`, or null when it names none.
 * `key` changes with the files' content. `earlier` gives the same for the version that a record keeps in `last`.
 */
export function createStore({ dataDir, live = () => null, earlier = () => null }) {
  const root = path.join(dataDir, 'surfaces');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const versionFile = path.join(dataDir, 'store.json');
  if (!fs.existsSync(versionFile)) writeJson(versionFile, { format: FORMAT });
  const { format } = readJson(versionFile);
  if (format > FORMAT) throw new Error(`The data in ${dataDir} was written by a newer version of this plugin (format ${format}).`);
  const loaded = new Map(); // surface → {meta, records, state, proposals}
  const file = (s, ...p) => path.join(root, s, ...p);

  function load(s) {
    let v = loaded.get(s);
    if (v) return v;
    const meta = readJson(file(s, 'surface.json'));
    if (meta.format !== FORMAT) throw new Error(`format ${meta.format}`);
    const records = new Map();
    for (const f of names(file(s, 'items'))) if (f.endsWith('.json')) records.set(f.slice(0, -5), readJson(file(s, 'items', f)));
    let state = {};
    try { state = readJson(file(s, 'state.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const proposals = new Map();
    for (const f of names(file(s, 'proposals'))) if (f.endsWith('.json')) proposals.set(f.slice(0, -5), readJson(file(s, 'proposals', f)));
    v = { meta, records, state, proposals };
    loaded.set(s, v);
    return v;
  }
  const saveMeta = (s, meta) => { writeJson(file(s, 'surface.json'), meta); load(s).meta = meta; };

  const store = {
    has: (s) => NAME_RE.test(s) && fs.existsSync(file(s, 'surface.json')),
    exists(s) { if (!store.has(s)) return false; try { load(s); return true; } catch { return false; } },
    list: () => names(root).filter((s) => store.exists(s)),
    /** Surfaces this version cannot read. They are left as they are. */
    unreadable: () => names(root).filter((s) => store.has(s) && !store.exists(s)),
    create(s, { title, session, project = null, template = null }) {
      const meta = { format: FORMAT, title, session, project, template, order: [], components: {}, at: Date.now(), removed: {} };
      writeJson(file(s, 'surface.json'), meta);
      loaded.delete(s);
      load(s);
    },
    meta: (s) => load(s).meta,
    /** Title, session and the like. The time of the change counts as the conductor's only with `own`. */
    patchMeta(s, patch, { own = false, at = Date.now() } = {}) { const { meta } = load(s); saveMeta(s, { ...meta, ...patch, ...(own ? { at: Math.max(at, meta.at + 1) } : {}) }); },
    /** For a surface whose first update was refused. */
    remove(s) { loaded.delete(s); fs.rmSync(file(s), { recursive: true, force: true }); },
    record: (s, name) => load(s).records.get(name) ?? null,
    records: (s) => load(s).records,
    /** `{name, title, session, order, items: {name: item}}`, each item as it is shown now. */
    read(s) {
      const { meta, records } = load(s);
      const items = {};
      for (const [name, r] of records) {
        const now = live(s, name, r.item);
        const stamp = `${hash(r.item)}-${r.at}`;
        items[name] = { ...(now?.item ?? r.item), version: (now?.item ?? r.item).version ?? 1, data: (now?.item ?? r.item).data ?? {},
          stamp: now ? `${stamp}-${now.key}` : stamp, mtime: r.item.file && now?.at ? now.at : r.at, own: !r.item.file, waiting: now?.waiting ?? null, sources: now?.sources ?? [], gap: !!r.failed };
      }
      const order = [...new Set([...meta.order.filter((n) => items[n]), ...Object.keys(items).sort()])];
      return { name: s, title: meta.title, session: meta.session, order, items };
    },
    /** The version of an item that worked, while a newer one is being tried, as `read` gives the item itself. */
    last(s, name) {
      const { last } = load(s).records.get(name); const now = earlier(s, name, last.item); const stamp = `${hash(last.item)}-${last.at}`;
      return { item: now?.item ?? last.item, stamp: now ? `${stamp}-${now.key}` : stamp };
    },
    /** What the conductor wrote itself, by name; writing the same again still counts. A change in a file it names does not. */
    ownStamps(s) {
      const { meta, records } = load(s);
      return { ...Object.fromEntries([...records].map(([n, r]) => [n, r.own])), 'surface.json': `${meta.at}`, components: hash(meta.components) };
    },
    /** Whether an item, or its removal, is newer than a turn that ended at `endedAt`. */
    isNewer(s, name, endedAt) {
      if (endedAt === null) return false;
      const { meta, records } = load(s);
      return (records.get(name)?.at ?? meta.removed[name] ?? 0) > endedAt + 1;
    },
    /** Writes an item. `at` is the time of the turn when it is seen late. */
    putItem(s, name, record, { at = Date.now() } = {}) {
      const { records } = load(s);
      const old = records.get(name);
      const when = old && at <= old.at && hash(old.item) === hash(record.item) ? old.at + 1 : at;
      store.putRecord(s, name, { format: FORMAT, at: when, own: `${hash(record.item)}-${when}`, ...record });
    },
    putRecord(s, name, record) { writeJson(file(s, 'items', `${name}.json`), record); load(s).records.set(name, record); },
    removeItem(s, name, at = Date.now()) {
      const { meta, records } = load(s);
      if (!records.delete(name)) return;
      fs.rmSync(file(s, 'items', `${name}.json`), { force: true });
      saveMeta(s, { ...meta, removed: { ...meta.removed, [name]: at } });
    },
    componentSource: (s, name, version) => { try { return fs.readFileSync(file(s, 'components', name, `${version}.tsx`), 'utf8'); } catch { return null; } },
    putComponent(s, name, version, source) { const f = file(s, 'components', name, `${version}.tsx`); if (!fs.existsSync(f)) writeAtomic(f, source); },
    /** Every component version that an item, or the version it may fall back to, is drawn with: `[name, version]`. */
    versionsInUse(s) {
      const { meta, records } = load(s);
      const all = [...Object.entries(meta.components), ...[...records.values()].flatMap((r) => [...Object.entries(r.components ?? {}), ...Object.entries(r.last?.components ?? {})]), ...store.proposals(s).flatMap((p) => Object.entries(p.components))];
      return [...new Map(all.map((e) => [e.join('.'), e])).values()];
    },
    dropUnused(s) {
      const used = new Set(store.versionsInUse(s).map((e) => e.join('.')));
      for (const name of names(file(s, 'components'))) for (const f of names(file(s, 'components', name))) if (!used.has(`${name}.${f.slice(0, -4)}`)) fs.rmSync(file(s, 'components', name, f), { force: true });
    },
    proposals: (s) => [...load(s).proposals.values()].sort((a, b) => a.at - b.at),
    proposal: (s, id) => load(s).proposals.get(id) ?? null,
    putProposal(s, p) { writeJson(file(s, 'proposals', `${p.id}.json`), p); load(s).proposals.set(p.id, p); },
    removeProposal(s, id) { fs.rmSync(file(s, 'proposals', `${id}.json`), { force: true }); load(s).proposals.delete(id); },
    state: (s) => structuredClone(load(s).state),
    saveState(s, state) { writeAtomic(file(s, 'state.json'), JSON.stringify(state)); load(s).state = structuredClone(state); },
  };
  return store;
}
