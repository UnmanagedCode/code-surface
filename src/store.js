// Surfaces on disk, one directory each. This process is the only writer while it runs, so what was read stays in memory.
import fs from 'node:fs';
import path from 'node:path';
import { NAME_RE } from '../shared/names.js';

const FORMAT = 1;

export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
const writeJson = (file, v) => writeAtomic(file, `${JSON.stringify(v, null, 2)}\n`);
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** What `read` gives, or `none` when there is no such file or directory. Whatever else goes wrong is an error. */
const ifThere = (read, none) => { try { return read(); } catch (e) { if (e.code === 'ENOENT') return none; throw e; } };
const names = (dir) => ifThere(() => fs.readdirSync(dir), []);

/**
 * `live(surface, name, item)` gives an item as its files make it now: `{item, key, at, waiting}`, or null when it names none.
 * `key` changes with the files' content.
 */
export function createStore({ dataDir, live }) {
  const root = path.join(dataDir, 'surfaces');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const versionFile = path.join(dataDir, 'store.json');
  if (!fs.existsSync(versionFile)) writeJson(versionFile, { format: FORMAT });
  const { format } = readJson(versionFile);
  if (format > FORMAT) throw new Error(`The data in ${dataDir} was written by a newer version of this plugin (format ${format}).`);
  if (format !== FORMAT) throw new Error(`The data in ${dataDir} has a format that this plugin does not know (${JSON.stringify(format)} in store.json).`);
  const loaded = new Map(); // surface → {meta, records, state, proposals}
  const damaged = new Map(); // surface → why it could not be read, as logged
  const file = (s, ...p) => path.join(root, s, ...p);

  function load(s) {
    let v = loaded.get(s);
    if (v) return v;
    const meta = readJson(file(s, 'surface.json'));
    const records = new Map();
    for (const f of names(file(s, 'items'))) if (f.endsWith('.json')) records.set(f.slice(0, -5), readJson(file(s, 'items', f)));
    const state = ifThere(() => readJson(file(s, 'state.json')), {});
    const proposals = new Map();
    for (const f of names(file(s, 'proposals'))) if (f.endsWith('.json')) proposals.set(f.slice(0, -5), readJson(file(s, 'proposals', f)));
    v = { meta, records, state, proposals };
    loaded.set(s, v);
    return v;
  }
  const saveMeta = (s, meta) => { writeJson(file(s, 'surface.json'), meta); load(s).meta = meta; };

  const store = {
    has: (s) => NAME_RE.test(s) && fs.existsSync(file(s, 'surface.json')),
    exists(s) { if (!store.has(s)) return false; try { load(s); return true; } catch (e) { if (damaged.get(s) !== e.message) { damaged.set(s, e.message); console.error(`the surface "${s}" cannot be read:`, e.message); } return false; } },
    list: () => names(root).filter((s) => store.exists(s)),
    /** Surfaces that cannot be read. They are left as they are. */
    unreadable: () => names(root).filter((s) => store.has(s) && !store.exists(s)),
    create(s, { title, session, project = null, template = null }) {
      const meta = { title, session, project, template, order: [], components: {}, at: Date.now() };
      writeJson(file(s, 'surface.json'), meta);
      loaded.delete(s);
      load(s);
    },
    meta: (s) => load(s).meta,
    patchMeta(s, patch) { saveMeta(s, { ...load(s).meta, at: Date.now(), ...patch }); },
    /** For a surface whose first update was refused. */
    remove(s) { loaded.delete(s); fs.rmSync(file(s), { recursive: true, force: true }); },
    /** `{at, item, components, failed?}`: when it was sent, the item as sent, the component versions that draw it, and the version that failed on a page. */
    record: (s, name) => load(s).records.get(name) ?? null,
    records: (s) => load(s).records,
    /** `{name, title, session, order, items: {name: item}}`, each item as it is shown now. */
    read(s) {
      const { meta, records } = load(s);
      const items = {};
      for (const [name, r] of records) {
        const now = live(s, name, r.item); const item = now?.item ?? r.item;
        items[name] = { ...item, data: item.data ?? {}, waiting: now?.waiting ?? null, absent: !!now?.absent, sources: now?.sources ?? [] };
      }
      const order = [...new Set([...meta.order.filter((n) => items[n]), ...Object.keys(items).sort()])];
      return { name: s, title: meta.title, session: meta.session, order, items };
    },
    putRecord(s, name, record) { writeJson(file(s, 'items', `${name}.json`), record); load(s).records.set(name, record); },
    removeItem(s, name) { fs.rmSync(file(s, 'items', `${name}.json`), { force: true }); load(s).records.delete(name); },
    componentSource: (s, name, version) => ifThere(() => fs.readFileSync(file(s, 'components', name, `${version}.tsx`), 'utf8'), null),
    putComponent(s, name, version, source) { const f = file(s, 'components', name, `${version}.tsx`); if (!fs.existsSync(f)) writeAtomic(f, source); },
    /** Every component version that an item or proposal is drawn with: `[name, version]`. */
    versionsInUse(s) {
      const { meta, records } = load(s);
      const all = [...Object.entries(meta.components), ...[...records.values()].flatMap((r) => Object.entries(r.components)), ...store.proposals(s).flatMap((p) => Object.entries(p.components))];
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
