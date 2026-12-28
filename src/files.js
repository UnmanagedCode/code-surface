// The files that the sources of a context name, in projects on this machine or on another system: reading them, and serving the pictures.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileLabel as label } from './context.js';
import { hash } from './items.js';

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const MB = 1024 * 1024;
const LIMIT = { image: 20 * MB, text: MB };
const PLACE_MS = 10_000;
const REMOTE_FIRST_MS = 10_000; const REMOTE_MOST_MS = 60_000;
// Prints the checksum, then the content unless it is the one already known.
const READ = 'f=$1; [ -f "$f" ] || exit 3; n=$(wc -c < "$f") || exit 5; [ "$n" -le "$3" ] || exit 4; c=$(cksum < "$f") || exit 5; echo "$c"; [ "$c" = "$2" ] || cat "$f"';

const typeOf = (p) => (IMAGE.test(p) ? 'image' : /\.json$/i.test(p) ? 'json' : 'text');
export const refId = (r) => hash([r.project ?? null, r.worktree ?? null, r.path]);
/** Names the file of a source together with what is stored of it: what is known of the one says nothing of another. */
export const storedId = ({ file, hash: stored }) => `${refId(file)} ${stored}`;

export function createFiles({ store, cc, cacheDir, now = Date.now }) {
  const known = new Map(); // ref id → {place, placeAt, content, version, hash, readAt, nextAt, wait, reading, unreachable, system}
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
    if (type === 'json') { try { content = { value: JSON.parse(bytes.toString('utf8')) }; } catch (e) { content = { problem: `${label(k.ref)} is not valid JSON: ${e.message}.` }; } }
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

  /** What a file held when it was read last: `{value, hash}`, or `{missing}` or `{problem}` in words, with `absent` when there is no such file; nothing before that. JSON gives data, a picture the address at which this surface serves it, anything else its text. */
  function content(s, r) {
    const { content: c, hash: is, id } = stateOf(r);
    return !c ? {} : c.image ? { value: `file/${s}/${id}?v=${is}`, hash: is } : c.value === undefined ? { ...c, hash: is } : { value: c.value, hash: is };
  }
  return {
    refresh, content,
    /** Reads it now, wherever it is. */
    async read(s, r) { await refresh(r, { force: true }); return content(s, r); },
    /** For a file on another system that was asked for: `{project, system, at, unreachable}`, with `at` when it was read. */
    status(r) { const k = stateOf(r); return k.remote ? { project: r.project, system: k.system, at: k.readAt ?? 0, unreachable: !!k.unreachable } : null; },
    /** The file behind an address the page was given, if a source of this surface names it. */
    async served(s, wanted) {
      const hit = Object.values(store.meta(s).sources).find(({ file }) => refId(file) === wanted && IMAGE.test(file.path));
      if (!hit) return null;
      if (!stateOf(hit.file).path) await refresh(hit.file, { force: true }); // after a restart, or with another cache directory
      return stateOf(hit.file).path ?? null;
    },
  };
}
