// Live content: items that name files in projects, on this machine or on another system, and the files behind them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { background } from './background.js';
import { eachPart, formProblems, hash } from './items.js';
import { toBuild } from './workshop/index.js';

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const MB = 1024 * 1024;
const LIMIT = { image: 20 * MB, text: MB };
const PLACE_MS = 10_000;
const REMOTE_FIRST_MS = 10_000; const REMOTE_MOST_MS = 60_000;
/** A file is written in more than one go: what cannot be read is a problem only when it stays so this long. */
const SETTLE_MS = 1000;
// Prints the checksum, then the content unless it is the one already known.
const READ = 'f=$1; [ -f "$f" ] || exit 3; n=$(wc -c < "$f") || exit 5; [ "$n" -le "$3" ] || exit 4; c=$(cksum < "$f") || exit 5; echo "$c"; [ "$c" = "$2" ] || cat "$f"';

const typeOf = (p) => (IMAGE.test(p) ? 'image' : /\.json$/i.test(p) ? 'json' : 'text');
const label = (r) => (r.project ? `${r.path} in ${r.project}${r.worktree ? ` (${r.worktree})` : ''}` : r.path);
/** Every file an item names: `[{ref, key}]`; without `key` the file holds the whole item. */
function refsOf(item) {
  const out = [];
  eachPart('', item, (_, spec) => {
    if (spec.file) out.push({ ref: spec.file });
    for (const [key, ref] of Object.entries(spec.files ?? {})) out.push({ ref, key });
  });
  return out;
}
export const refId = (r) => hash([r.project ?? null, r.worktree ?? null, r.path]);

export function createFiles({ store, cc, cacheDir, now = Date.now }) {
  const known = new Map(); // ref id → {place, placeAt, content, version, at, nextAt, wait, reading, unreachable, system}
  const shown = new Map(); // "surface/item" → {of, item, key, at, waiting, sources}
  const stateOf = (r) => { const id = refId(r); if (!known.has(id)) known.set(id, { id, ref: r, wait: REMOTE_FIRST_MS, nextAt: 0 }); return known.get(id); };

  async function placeOf(k) {
    if (!k.ref.project) return { system: 'local', path: k.ref.path };
    if (k.place && now() - k.placeAt < PLACE_MS) return k.place;
    const at = await cc.locate(k.ref.project, k.ref.worktree);
    k.place = at && { ...at, path: at.system === 'local' ? path.join(at.path, k.ref.path) : path.posix.join(at.path, k.ref.path) };
    k.placeAt = now();
    k.system = at?.system;
    return k.place;
  }
  function take(k, bytes, version) {
    const type = typeOf(k.ref.path);
    let content;
    if (type === 'json') { try { content = { value: JSON.parse(bytes.toString('utf8')) }; } catch (e) { content = { problem: `${label(k.ref)} is not valid JSON: ${e.message}` }; } }
    else if (type === 'text') content = { value: bytes.toString('utf8') };
    else content = { image: true };
    Object.assign(k, { content, version, hash: hash(bytes.toString('base64')) });
  }
  const none = (k, content, version) => Object.assign(k, { content, version, hash: version });

  /** Reads one file again if it changed. Another system is asked only when its time has come, or with `force`. */
  async function refresh(r, { force = false, remote = true } = {}) {
    const k = stateOf(r);
    if (k.reading) return k.reading;
    k.reading = (async () => {
      let place;
      try { place = await placeOf(k); } catch (e) { if (!k.content) none(k, { problem: e.message }, 'offline'); return; }
      const limit = LIMIT[typeOf(r.path) === 'image' ? 'image' : 'text'];
      const tooLarge = () => none(k, { problem: `${label(r)} is larger than the limit of ${limit / MB} MB.` }, 'large');
      if (!place) return void none(k, { problem: `There is no ${r.worktree ? `worktree "${r.worktree}" in ` : ''}project "${r.project}".` }, 'nowhere');
      if (place.system === 'local') {
        k.path = place.path;
        try {
          const st = await fs.stat(place.path);
          const version = `${st.mtimeMs}:${st.size}:${st.ino}`;
          if (version === k.version) return;
          if (!st.isFile()) none(k, { problem: `${label(r)} is not a file.` }, version);
          else if (st.size > limit) tooLarge();
          else take(k, await fs.readFile(place.path), version);
          k.at = st.mtimeMs;
        } catch (e) { none(k, e.code === 'ENOENT' || e.code === 'ENOTDIR' ? { missing: `${label(r)} does not exist yet.`, absent: true } : { problem: `${label(r)} cannot be read: ${e.code ?? e.message}.` }, 'missing'); }
        return;
      }
      k.remote = true;
      if (!force && (!remote || now() < k.nextAt)) return;
      const before = k.hash;
      try {
        const out = await cc.exec(place, ['sh', '-c', READ, 'sh', place.path, k.content?.value !== undefined || k.content?.image ? k.version : '', String(limit)], { maxOutputBytes: limit + 1000 });
        k.unreachable = false; k.readAt = now();
        if (out.code === 3) none(k, { missing: `${label(r)} does not exist yet.`, absent: true }, 'missing');
        else if (out.code === 4) tooLarge();
        else if (out.code !== 0) none(k, { problem: `${label(r)} cannot be read.` }, 'unreadable');
        else {
          const nl = out.stdout.indexOf(10);
          const version = out.stdout.subarray(0, nl).toString();
          if (version !== k.version) {
            const bytes = out.stdout.subarray(nl + 1);
            take(k, bytes, version);
            if (k.content.image) { k.path = path.join(cacheDir, 'files', `${k.id}${path.extname(r.path).toLowerCase()}`); await fs.mkdir(path.dirname(k.path), { recursive: true }); await fs.writeFile(k.path, bytes); }
            k.at = now();
          }
        }
      } catch (e) {
        k.unreachable = true;
        if (!k.content) none(k, { missing: `${place.system} cannot be reached: ${e.message}` }, 'unreachable');
      }
      k.wait = k.hash !== before || force ? REMOTE_FIRST_MS : Math.min(k.wait * 1.5, REMOTE_MOST_MS);
      k.nextAt = now() + k.wait;
    })().finally(() => { k.reading = null; });
    return k.reading;
  }

  /** The item with its files' content in place: `{item, key, at, waiting, absent, problems, whole, sources}`; `waiting`: why there is nothing to show; `absent`: because there is no such file; `whole`: a file holds all of it, or of a part. */
  function fill(s, name, item) {
    const problems = []; const missing = []; const sources = new Map();
    let at = 0; const keys = [];
    const contentOf = (r) => {
      const k = stateOf(r);
      keys.push(k.hash ?? ''); at = Math.max(at, k.at ?? 0);
      if (k.remote) { const id = `${r.project}@${k.system}`; const o = sources.get(id); sources.set(id, { project: r.project, system: k.system, at: Math.min(o?.at ?? Infinity, k.readAt ?? 0), unreachable: !!(o?.unreachable || k.unreachable) }); }
      const c = k.content ?? { missing: `${label(r)} has not been read yet.` };
      if (c.missing) missing.push(c);
      if (c.problem) problems.push(c.problem);
      return c.image ? `file/${s}/${k.id}?v=${k.hash}` : c.value;
    };
    const walk = (ref, spec) => {
      let out = spec;
      if (spec.file) {
        const v = contentOf(spec.file);
        if (v === undefined) return null;
        const wrong = formProblems(ref, v, { lenient: true }).concat(v?.file || v?.files ? [{ at: ref, message: 'A file that holds an item cannot name further files.' }] : []);
        if (wrong.length) { problems.push(...wrong.map((p) => `${label(spec.file)}: ${p.message}`)); return null; }
        out = { ...v, ...(spec.id ? { id: spec.id } : {}) };
      } else if (spec.files) {
        const { files: _, ...rest } = spec;
        out = { ...rest, data: { ...spec.data, ...Object.fromEntries(Object.entries(spec.files).map(([key, r]) => [key, contentOf(r)])) } };
      }
      const parts = out.data?.parts;
      if (Array.isArray(parts)) out = { ...out, data: { ...out.data, parts: parts.map((p) => (p && typeof p === 'object' ? walk(`${ref}/${p.id}`, p) : p)).filter(Boolean) } };
      return out;
    };
    const filled = walk(name, item);
    return { item: filled ?? { kind: 'text', data: { text: '' } }, key: hash(keys), at, problems, waiting: missing[0]?.missing ?? null, absent: !!missing[0]?.absent, whole: refsOf(item).some((r) => !r.key), sources: [...sources.values()] };
  }

  const id = (s, name) => `${s}/${name}`;
  return {
    refsOf, refresh,
    /** Reads what an item names, now: as `fill`, or null when it names no file. */
    async read(s, name, item) {
      const refs = refsOf(item);
      if (!refs.length) return null;
      await Promise.all(refs.map(({ ref }) => refresh(ref, { force: true })));
      return fill(s, name, item);
    },
    /** The content as last read, without reading. */
    peek: (s, name, item) => fill(s, name, item),
    /** From here on the page and the rules see this content for the item. */
    adopt(s, name, item, filled) { shown.set(id(s, name), { ...filled, of: hash(item) }); },
    live(s, name, item) {
      if (!item.file && !JSON.stringify(item).includes('"file')) return null;
      if (!refsOf(item).length) return null;
      const now_ = shown.get(id(s, name));
      return now_?.of === hash(item) ? now_ : { item: item.file ? { kind: 'text', data: { text: '' } } : item, key: 'unread', at: 0, waiting: 'The file has not been read yet.', sources: [] };
    },
    /** The file behind an address the page was given, if an item of this surface names it. */
    served(s, wanted) {
      const named = [...store.records(s).values()].flatMap((r) => refsOf(r.item));
      const hit = named.find(({ ref }) => refId(ref) === wanted && IMAGE.test(ref.path));
      return hit ? stateOf(hit.ref).path ?? null : null;
    },
  };
}

/** Follows the files of the surfaces in use, and lets a page have changed content once it draws. */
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
