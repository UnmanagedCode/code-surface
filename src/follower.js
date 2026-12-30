// Follows the files that fill the contexts of the surfaces in use, and takes in changed content once what shows it draws.
import { background } from './background.js';
import { at, lies } from './context.js';
import { refId, storedId } from './files.js';
import { itemOf } from '../shared/names.js';

/** A file is written in more than one go: what cannot be used counts only when it stays so this long. Just under one poll, so that the second look which finds the same content tells it. */
const SETTLE_MS = 900;

export function createFollower({ store, files, updates, surfaces, pages, pollMs = 1000, now = Date.now }) {
  const bad = new Map(); // "surface path" → {hash, since, told, revision, problems}
  const said = new Map(); // surface → the files on other systems, as the pages know them
  const lost = new Map(); // "surface path stored" → since when what is stored of the file is not what the file holds
  const busy = new Set();
  let timer = null;

  /** The contents that a problem comes from: at its path, or shown by the item that it is about; all of them when it names neither. */
  function causes(s, problems, contents) {
    const made = store.made(s);
    const out = contents.filter(({ path }) => problems.some((p) => p.at === path || made.get(itemOf(p.at))?.binds.some((b) => lies(b, path) || lies(path, b))));
    return out.length ? out : contents;
  }
  /** Takes in changed contents, together: files may belong together. Those that stand in the way are left out, and the rest is tried again. */
  async function takeIn(s, contents) {
    let left = contents; const out = [];
    while (left.length) {
      const { problems, broken } = await updates.fill(s, left);
      if (!problems.length) { if (broken.length) surfaces.tell(s, broken); surfaces.changed(s); break; }
      const wrong = causes(s, problems, left); left = left.filter((c) => !wrong.includes(c));
      out.push(...wrong.map((c) => ({ ...c, problems: problems.filter((p) => causes(s, [p], [c, ...left]).includes(c)) })));
    }
    return out;
  }
  async function check(s, { force = false } = {}) {
    if (busy.has(s) || (surfaces.finished(s) && !force)) return;
    busy.add(s);
    try {
      const open = pages.isOpen(s); const named = Object.values(store.meta(s).sources);
      await Promise.all(named.map(({ file }) => files.refresh(file, { force, remote: open })));
      const status = JSON.stringify(named.map(({ file }) => files.status(file)));
      if (said.get(s) !== status) { said.set(s, status); surfaces.changed(s); }
      const nameOf = (path) => `${s} ${path}`;
      /** Those that hold something else than the context, by what is stored now. */
      const changed = () => Object.entries(store.meta(s).sources).map(([path, source]) => ({ path, id: refId(source.file), stored: source.hash, ...files.content(s, source.file) })).filter((c) => c.hash && c.hash !== c.stored && !c.missing);
      const isKnown = (c) => { const b = bad.get(nameOf(c.path)); return b?.hash === c.hash && b.revision === store.revision(s); };
      if (changed().some((c) => !isKnown(c))) await surfaces.locked(s, async () => {
        const all = changed(); // the conductor may have changed the sources meanwhile
        const unread = all.filter((c) => c.problem).map((c) => ({ ...c, problems: [{ at: c.path, message: c.problem }] }));
        for (const { path, hash, problems } of [...unread, ...await takeIn(s, all.filter((c) => !c.problem))]) {
          const b = bad.get(nameOf(path));
          bad.set(nameOf(path), { ...(b?.hash === hash ? b : { hash, since: now(), told: false }), problems });
        }
        for (const c of all) if (bad.has(nameOf(c.path))) bad.get(nameOf(c.path)).revision = store.revision(s);
      });
      const still = new Map(changed().map((c) => [nameOf(c.path), c.hash]));
      for (const [name, b] of bad) {
        if (!name.startsWith(nameOf(''))) continue;
        if (still.get(name) !== b.hash) bad.delete(name);
        else if (!b.told && now() - b.since >= SETTLE_MS) {
          b.told = true;
          const kept = at(store.meta(s).context, name.slice(nameOf('').length).split('/')) !== undefined;
          surfaces.tell(s, b.problems.map((p) => ({ ...p, message: `${p.message.replace(/[^.!?]$/, '$&.')} It comes from a file that changed; ${kept ? 'the page keeps the last content that worked' : 'the page goes on waiting for it'}.` })));
        }
      }
      // What the page shows of a file that is gone or cannot be used is old.
      const old = Object.entries(store.meta(s).sources).filter(([path, { file, hash }]) => hash && (files.content(s, file).missing || still.has(nameOf(path))))
        .map(([path, source]) => ({ path, stored: storedId(source), name: nameOf(`${path} ${storedId(source)}`) }));
      for (const name of lost.keys()) if (name.startsWith(nameOf('')) && !old.some((o) => o.name === name)) lost.delete(name);
      for (const { name } of old) if (!lost.has(name)) lost.set(name, now());
      surfaces.setOlder(s, old.filter((o) => now() - lost.get(o.name) >= SETTLE_MS).map(({ path, stored }) => [path, stored]));
    } finally { busy.delete(s); }
  }
  /** `check`, when nobody waits for it. */
  const look = (s) => background(`files of ${s}`, () => check(s));
  /** A running session is enough: its agent reads the surface before anyone has opened it. */
  const tick = () => background('files of the surfaces', () => Promise.all(store.list().filter((s) => pages.isOpen(s) || surfaces.tracked.has(s) || surfaces.isLive(store.meta(s).session)).map(look)));
  return { check, look, tick, start() { timer = setInterval(tick, pollMs); }, stop() { clearInterval(timer); } };
}
