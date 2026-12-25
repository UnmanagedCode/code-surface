// Follows the files of the surfaces in use, and lets a page have changed content once it draws.
import { background } from './background.js';
import { toBuild } from './workshop/index.js';

/** A file is written in more than one go: what cannot be read is a problem only when it stays so this long. */
const SETTLE_MS = 1000;

export function createFollower({ store, files, updates, workshop, surfaces, pages, pollMs = 400, now = Date.now }) {
  const bad = new Map(); // "surface/item" → {key, since, told}
  const busy = new Set();
  let timer = null;

  /** Takes in a kind that a file names and the surface does not have yet, as an update would, but not as sent by the conductor. Null: the item is another one by now. */
  const fetchKind = (s, name, r) => surfaces.locked(s, async () => {
    if (store.record(s, name) !== r) return null;
    try { await updates.apply(s, { items: { [name]: r.item } }, { at: r.at }); return []; } catch (e) { if (!e.details?.problems) throw e; return e.details.problems; }
  });

  async function check(s, { force = false } = {}) {
    if (busy.has(s)) return;
    busy.add(s);
    try {
      const open = pages.isOpen(s);
      for (const [name, r] of [...store.records(s)]) {
        const refs = files.refsOf(r.item);
        if (!refs.length) continue;
        const once = files.live(s, name, r.item).key === 'unread';
        // A finished surface reads its files once.
        if (surfaces.finished(s) && !once && !force) continue;
        await Promise.all(refs.map(({ ref }) => files.refresh(ref, { force: force || (once && open), remote: open })));
        const next = files.peek(s, name, r.item); const old = files.live(s, name, r.item);
        const id = `${s}/${name}`;
        const show = () => { files.adopt(s, name, r.item, next); surfaces.changed(s); };
        if (next.key === old.key) {
          if (JSON.stringify(next.sources) !== JSON.stringify(old.sources)) files.adopt(s, name, r.item, { ...old, sources: next.sources });
          surfaces.changed(s); continue;
        }
        let problems = next.problems.map((message) => ({ at: name, message }));
        let versions = r.components;
        if (!problems.length && !next.waiting && bad.get(id)?.key !== next.key && updates.lacks(s, next.item)) {
          problems = await fetchKind(s, name, r);
          if (!problems) continue;
          if (!problems.length) { bad.delete(id); surfaces.changed(s); continue; }
        } else if (!problems.length && !next.waiting && bad.get(id)?.key !== next.key) {
          const { components } = store.meta(s);
          versions = updates.versionsOf(next.item, components, (n) => store.componentSource(s, n, components[n]));
          const build = toBuild(versions, (n, v) => store.componentSource(s, n, v));
          ({ problems } = await workshop.tryOut({ components: build, known: Object.keys(components), items: [{ address: name, spec: next.item, versions, lenient: next.whole }] }));
        } else if (bad.get(id)?.key === next.key && !problems.length) ({ problems } = bad.get(id));
        if (store.record(s, name) !== r) continue; // the conductor changed it meanwhile
        if (!problems.length) {
          // A file that vanished leaves what was last read.
          if (next.waiting && old.key !== 'unread' && !old.waiting) continue;
          bad.delete(id);
          if (JSON.stringify(versions) !== JSON.stringify(r.components)) { store.putRecord(s, name, { ...r, components: versions }); const broken = await updates.prepare(s); if (broken.length) surfaces.tell(s, broken); }
          show();
          continue;
        }
        const b = bad.get(id)?.key === next.key ? bad.get(id) : { key: next.key, since: now(), told: false, problems };
        bad.set(id, b);
        if (!b.told && now() - b.since >= SETTLE_MS) { b.told = true; surfaces.tell(s, problems.map((p) => ({ ...p, message: `${p.message} It comes from a file that changed; the page keeps the last content that worked.` }))); }
      }
    } finally { busy.delete(s); }
  }
  /** `check`, when nobody waits for it. */
  const look = (s) => background(`files of ${s}`, () => check(s));
  const tick = () => background('files of the surfaces', () => Promise.all(store.list().filter((s) => pages.isOpen(s) || surfaces.tracked.has(s)).map(look)));
  return { check, look, tick, start() { timer = setInterval(tick, pollMs); }, stop() { clearInterval(timer); } };
}
