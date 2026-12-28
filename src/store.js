// Surfaces on disk, one directory each. This process is the only writer while it runs, so what was read stays in memory.
import fs from 'node:fs';
import path from 'node:path';
import { NAME_RE } from '../shared/names.js';
import { NO_ASK } from './ask.js';
import { pathsIn, timesIn } from './context.js';
import { pathsOf, timesOf } from './items.js';
import { resolve } from './layout.js';

const FORMAT = 2;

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

export function createStore({ dataDir }) {
  const root = path.join(dataDir, 'surfaces'); const versionFile = path.join(dataDir, 'store.json');
  const { format } = ifThere(() => readJson(versionFile), { format: FORMAT });
  if (format > FORMAT) throw new Error(`The data in ${dataDir} was written by a newer version of this plugin (format ${format}).`);
  if (Number.isInteger(format) && format > 0 && format < FORMAT) throw new Error(`The data in ${dataDir} is in format ${format}, which this version does not read. Move that directory's content aside and start again: the plugin then begins empty.`);
  if (format !== FORMAT) throw new Error(`The data in ${dataDir} has a format that this plugin does not know (${JSON.stringify(format)} in store.json).`);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(versionFile)) writeJson(versionFile, { format: FORMAT });
  const loaded = new Map(); // surface → {meta, state, proposals, revision, made}
  let revisions = 0;
  const damaged = new Map(); // surface → why it could not be read, as logged
  const file = (s, ...p) => path.join(root, s, ...p);

  function load(s) {
    let v = loaded.get(s);
    if (v) return v;
    const meta = readJson(file(s, 'surface.json'));
    const state = ifThere(() => readJson(file(s, 'state.json')), {});
    const proposals = new Map();
    for (const f of names(file(s, 'proposals'))) if (f.endsWith('.json')) proposals.set(f.slice(0, -5), readJson(file(s, 'proposals', f)));
    v = { meta, state, proposals, revision: ++revisions, made: null };
    loaded.set(s, v);
    return v;
  }
  /** What the layout and the context make, worked out once until either is written again: `{items, times, paths}`: by item name, and by address. */
  function made(s) {
    const v = load(s);
    if (v.made) return v.made;
    const { layout, context, sources, written } = v.meta; const paths = pathsIn(context); const timeOf = timesIn(written);
    const items = new Map(Object.entries(layout).map(([name, { node }]) => [name, resolve(name, node, { context, sources })]));
    const all = (of) => Object.assign({}, ...[...items].map(([name, r]) => of(name, r)));
    return (v.made = { items, times: all((name, r) => timesOf(name, r, { sentAt: layout[name].at, boundAt: layout[name].boundAt, paths, timeOf })), paths: all((name, r) => pathsOf(name, r, paths)) });
  }

  const store = {
    has: (s) => NAME_RE.test(s) && fs.existsSync(file(s, 'surface.json')),
    exists(s) { if (!store.has(s)) return false; try { load(s); return true; } catch (e) { if (damaged.get(s) !== e.message) { damaged.set(s, e.message); console.error(`the surface "${s}" cannot be read:`, e.message); } return false; } },
    list: () => names(root).filter((s) => store.exists(s)),
    /** Surfaces that cannot be read. They are left as they are. */
    unreadable: () => names(root).filter((s) => store.has(s) && !store.exists(s)),
    create(s, { title, session, project = null, template = null }) {
      const meta = { title, session, project, template, at: Date.now(), order: [], components: {}, layout: {}, context: { ...NO_ASK }, sources: {}, written: {} };
      writeJson(file(s, 'surface.json'), meta);
      loaded.delete(s);
      load(s);
    },
    meta: (s) => load(s).meta,
    /** The one write of a surface; the fields are in docs/architecture.md, "Storage". */
    save(s, patch) { const v = load(s); const meta = { ...v.meta, ...patch }; writeJson(file(s, 'surface.json'), meta); Object.assign(v, { meta, revision: ++revisions, made: null }); },
    /** Another number after each `save`. */
    revision: (s) => load(s).revision,
    /** For a surface whose first update was refused. */
    remove(s) { loaded.delete(s); fs.rmSync(file(s), { recursive: true, force: true }); },
    /** `{node, at, boundAt, components, needs_you?, askedAt?, failed?}`: what the layout has for an item, when it was sent and when it last showed other pieces, the component versions that draw it,
     *  what in it waits on the user and since when, and the version that failed on a page. */
    record: (s, name) => (Object.hasOwn(load(s).meta.layout, name) ? load(s).meta.layout[name] : null),
    /** Item name → what `resolve` made of it. */
    made: (s) => made(s).items,
    /** Address → when the conductor last sent what is there (`timesOf`). */
    times: (s) => made(s).times,
    /** Address → where that stands in the context (`pathsOf`). */
    paths: (s) => made(s).paths,
    /** `{name, title, session, order, items: {name: item}}`, each item as it is shown now. */
    read(s) {
      const { meta } = load(s);
      const items = Object.fromEntries([...made(s).items].map(([name, r]) => [name, { ...r.item, waiting: r.waiting }]));
      const order = [...new Set([...meta.order.filter((n) => items[n]), ...Object.keys(items).sort()])];
      return { name: s, title: meta.title, session: meta.session, order, items };
    },
    componentSource: (s, name, version) => ifThere(() => fs.readFileSync(file(s, 'components', name, `${version}.tsx`), 'utf8'), null),
    putComponent(s, name, version, source) { const f = file(s, 'components', name, `${version}.tsx`); if (!fs.existsSync(f)) writeAtomic(f, source); },
    /** Every component version that an item or proposal is drawn with: `[name, version]`. */
    versionsInUse(s) {
      const { meta } = load(s);
      const all = [...Object.entries(meta.components), ...Object.values(meta.layout).flatMap((r) => Object.entries(r.components)), ...store.proposals(s).flatMap((p) => Object.entries(p.components))];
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
