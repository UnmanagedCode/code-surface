// The layout of a surface: which component stands where, and which pieces of the context it is bound to. `resolve` makes of a node the item that
// everything else works on, `{kind, title, data}`, at the same addresses.
import { entriesOf, ID_RE, isEntry, NAME_RE } from '../shared/names.js';
import { at, called, isObject, lies, stepsOf } from './context.js';

const FIELDS = ['kind', 'title', 'bind', 'settings', 'parts'];
const quoted = (names) => names.map((n) => `"${n}"`).join(', ');
const isPath = (v) => stepsOf(v) !== null;
const isList = (v) => isObject(v) && Object.keys(v).length === 2 && isPath(v.each) && isKeys(v.bind);
/** Key of the data → path, or → the list with only some keys of each entry. */
const isKeys = (v) => isObject(v) && Object.values(v).every((x) => isPath(x) || isList(x));
/** What an `each` whose list is not there is called: the last step of its path. */
const lastOf = (path) => { const last = stepsOf(path)?.at(-1); return last && ID_RE.test(last) ? last : 'parts'; };

/** What is wrong with the form of a node: `[{at, message}]`. */
export function nodeProblems(address, v, part = false) {
  const bad = (message) => [{ at: address, message }];
  if (!isObject(v)) return bad('A layout must be an object like {"kind": "board", "bind": "board"}, or null to remove the item.');
  const unknown = Object.keys(v).filter((k) => !FIELDS.includes(k) && !(part && (k === 'id' || k === 'each')));
  if (unknown.length) return bad(`A layout has no field ${quoted(unknown)}. It has "kind", "title", "bind", "settings" and "parts". Data goes into the context with "set", and "bind" says where it is.`);
  if (v.kind !== undefined && (typeof v.kind !== 'string' || !NAME_RE.test(v.kind))) return bad('"kind" must name a component, such as "text".');
  if (v.bind !== undefined && !isPath(v.bind) && !isKeys(v.bind)) return bad('"bind" must be a path, or an object: key of the data → path, or → {"each": path of a list, "bind": {key → path in the entry}}.');
  if (v.kind === undefined) {
    if (typeof v.bind !== 'string' && !(v.each !== undefined && v.bind === undefined)) return bad('Without "kind", "bind" must be one path: what is there says its kind, as {"kind", "data"}.');
    const own = ['title', 'settings', 'parts'].filter((k) => v[k] !== undefined);
    if (own.length) return bad(`Without "kind", what is bound has its own title and data: leave out ${quoted(own)}.`);
  }
  if (v.title !== undefined && typeof v.title !== 'string' && !(isObject(v.title) && Object.keys(v.title).length === 1 && isPath(v.title.bind))) return bad('"title" must be words, or {"bind": path}.');
  if (v.settings !== undefined && !isObject(v.settings)) return bad('"settings" must be an object.');
  if (v.parts === undefined) return [];
  if (!Array.isArray(v.parts)) return bad('"parts" must be a list.');
  return v.parts.flatMap((p, i) => {
    if (!isObject(p)) return nodeProblems(`${address}/${i + 1}`, p, true);
    const isEach = p.each !== undefined && p.id === undefined && isPath(p.each);
    return isEach || (p.each === undefined && typeof p.id === 'string' && ID_RE.test(p.id)) ? nodeProblems(`${address}/${isEach ? lastOf(p.each) : p.id}`, p, true)
      : bad(`Entry ${i + 1} of "parts" needs either an "id" of letters, digits and . _ : -, or "each" with the path of a list.`);
  });
}

/** The keys of the piece in scope that the title and the parts of a node name in one step: they are shown there, so the node's own data is without them. */
function takenBy(node) {
  const one = (path) => (typeof path === 'string' && !path.startsWith('/') && path !== '.' && !path.includes('/') ? [path] : []);
  const inBind = (bind) => (isObject(bind) ? Object.values(bind).flatMap((x) => one(isObject(x) ? x.each : x)) : one(bind));
  return [...one(node.title?.bind), ...(node.parts ?? []).flatMap((p) => (p.each !== undefined ? one(p.each)
    : [...inBind(p.bind), ...(typeof p.bind === 'string' ? [] : takenBy(p))]))]; // a part that binds one path has a scope of its own
}

/** The paths of the sources that nothing was read from yet. */
export const unfilled = (context, sources) => Object.keys(sources).filter((s) => at(context, s.split('/')) === undefined);
/**
 * The item that a node makes of the context. Gives
 * - `item`: `{kind, title, data}`, as far as its data is there; a part that has to wait is one of the kind `waiting`;
 * - `waiting`: why the item itself has nothing to show: 'file', 'content' or null; `waits`: `[{at, kind, paths}]`, what waits, with the kind it will have and the paths where nothing is, but not what is in something that waits itself;
 * - `binds`: the paths that it is bound to, there or not; `shows(path)`: whether it has or would have something from there; `places`: address of the item or a part → `{binds, own, lists, shows, path, pathOf, kind, node, isEach}`: `own` without the paths of its parts, `lists` those of its `each`, `shows(path)` whether its own data, without its parts, has or would have something from there, `path` where all of it stands if that is one, `pathOf(key)` where a key of its data does;
 * - `made`: the entries that do not stand in the context themselves → the paths they show; none for one from the layout; `from`: those of them that show an entry of a list → its path;
 * - `lenient`: a file holds the data of the item or of a part as a whole;
 * - `problems`: `[{at, message}]`.
 */
export function resolve(name, node, { context, sources }) {
  const problems = []; const waits = []; const places = new Map(); const made = new Map(); const from = new Map(); let lenient = false;
  const pathOf = (steps) => steps.join('/');
  const inFile = (path) => Object.keys(sources).some((s) => lies(path, s)); const toFill = unfilled(context, sources); const isToFill = (path) => toFill.some((s) => lies(path, s));
  const isInList = (steps) => steps.length > 0 && Array.isArray(at(context, steps.slice(0, -1)));

  /** `entry`: the steps to it, for one part of `each`. */
  function draw(ref, n, around, entry) {
    const bad = (message) => { problems.push({ at: ref, message }); };
    const own = entry ?? around; const bind = n.bind ?? (entry ? '.' : undefined); const single = typeof bind === 'string' ? stepsOf(bind, own) : null;
    const scope = entry ?? single ?? around;
    const binds = new Set(); const missing = []; const whole = []; const listed = []; // of a listed list, only what its entries show
    const read = (steps, as = whole) => { const path = pathOf(steps); binds.add(path); as.push(path); const v = at(context, steps); if (v === undefined) missing.push(path); return v; };
    /** Waits for the keys directly in an object that a file is still to fill. What a list entry in it lacks is left out. */
    const awaitKeys = (steps, but = new Set()) => missing.push(...toFill.filter((s) => { const to = s.split('/'); return pathOf(to.slice(0, -1)) === pathOf(steps) && !but.has(to.at(-1)); }));
    /** The entries of a list, each with the steps to it; undefined when it is not there or no such list. */
    const listAt = (steps) => {
      const v = read(steps, listed);
      if (v === undefined) return undefined;
      if (Array.isArray(v) && v.every(isEntry)) return v.map((e) => [e, [...steps, e.id]]);
      bad(Array.isArray(v) ? `Every entry of "${pathOf(steps)}" needs an "id" of letters, digits and . _ : -` : `"${pathOf(steps)}" is not a list.`);
      return undefined;
    };
    /** Some keys of each entry of a list. */
    const some = ({ each, bind: keys }, around) => listAt(stepsOf(each, around))?.map(([e, steps]) => {
      const entryOf = { id: e.id }; const shows = [];
      for (const [k, x] of Object.entries(keys)) {
        if (isObject(x)) { const inner = stepsOf(x.each, steps); shows.push(pathOf(inner)); if (at(context, inner) !== undefined) entryOf[k] = some(x, steps); else listed.push(pathOf(inner)); continue; }
        const to = stepsOf(x, steps); const v = at(context, to); shows.push(pathOf(to)); binds.add(pathOf(to)); whole.push(pathOf(to));
        if (v !== undefined && k !== 'id') entryOf[k] = v;
      }
      made.set(entryOf, shows); from.set(entryOf, pathOf(steps));
      return entryOf;
    });

    let title; let data = {}; let { kind } = n;
    if (isObject(n.title)) {
      const steps = stepsOf(n.title.bind, scope); const v = at(context, steps); binds.add(pathOf(steps)); whole.push(pathOf(steps));
      if (v !== undefined && typeof v !== 'string') bad(`The title at "${pathOf(steps)}" is not a text.`); else title = v;
    } else ({ title } = n);

    const filled = single && inFile(pathOf(single));
    if (single) {
      const path = pathOf(single); const piece = read(single); const where = path || '/';
      if (filled) lenient = true;
      if (piece !== undefined && kind === undefined) {
        const extra = isObject(piece) ? Object.keys(piece).filter((k) => !['kind', 'title', 'data'].includes(k) && !(k === 'id' && isInList(single))) : [];
        if (!isObject(piece) || typeof piece.kind !== 'string') bad(`"${where}" must hold {"kind", "data"}, since the layout names no kind.`);
        else if (extra.length && !filled) bad(`"${where}" has the field ${quoted(extra)}. Without a kind in the layout it holds "kind", "title" and "data".`);
        else { ({ kind, title, data = {} } = piece); awaitKeys(single); awaitKeys([...single, 'data']); }
      } else if (piece !== undefined && !isObject(piece)) bad(`"${where}" holds ${called(piece)}, and "data" must be an object. Bind a key to it: "bind": {"${typeof piece === 'string' ? 'text' : '<key>'}": "${bind}"}.`);
      else if (piece !== undefined) {
        const taken = new Set([...(scope === single || pathOf(scope) === path ? takenBy(n) : []), ...(isInList(single) ? ['id'] : [])]);
        data = Object.fromEntries(Object.entries(piece).filter(([k]) => !taken.has(k))); awaitKeys(single, taken);
      }
    } else if (bind) {
      for (const [k, x] of Object.entries(bind)) { const v = isObject(x) ? some(x, own) : read(stepsOf(x, own)); if (v !== undefined) data[k] = v; }
    }
    const shows = [...binds];
    const waiting = missing.length ? (missing.every(isToFill) ? 'file' : 'content') : null;
    if (waiting) waits.push({ at: ref, kind, paths: missing });
    const path = single ? pathOf(single) : shows.length === 1 && isObject(bind) && !isObject(Object.values(bind)[0]) ? shows[0] : '';
    const keyPath = (k) => { const x = single ? null : bind?.[k]; return single ? pathOf([...single, ...(n.kind ? [] : ['data']), k]) : x && pathOf(stepsOf(isObject(x) ? x.each : x, own)); };
    const shown = (p) => whole.some((b) => lies(p, b) || lies(b, p)) || listed.some((l) => lies(l, p) || p.slice(0, Math.max(0, p.lastIndexOf('/'))) === l);
    const lists = (n.parts ?? []).filter((p) => p.each !== undefined).map((p) => pathOf(stepsOf(p.each, scope)));

    const origin = single ? `"${pathOf(single) || '/'}"` : '"bind"';
    for (const [, e] of entriesOf('', n.settings)) made.set(e, []);
    for (const [k, v] of Object.entries(n.settings ?? {})) { if (Object.hasOwn(data, k)) bad(`"${k}" is in "settings" and in ${origin}. Keep one.`); else data = { ...data, [k]: v }; }
    if (n.parts) {
      if (Object.hasOwn(data, 'parts')) bad(`"parts" is in the layout and in ${Object.hasOwn(n.settings ?? {}, 'parts') ? '"settings"' : origin}. Keep one.`);
      const parts = n.parts.flatMap((p) => {
        const list = p.each === undefined ? [[{ id: p.id }]] : listAt(stepsOf(p.each, scope));
        if (list) return list.map(([{ id }, steps]) => { const spec = { id, ...draw(`${ref}/${id}`, p, scope, steps) }; const place = places.get(`${ref}/${id}`); for (const b of place.binds) binds.add(b); made.set(spec, place.binds); if (steps) from.set(spec, pathOf(steps)); return spec; });
        const path = pathOf(stepsOf(p.each, scope));
        if (!missing.includes(path)) return []; // it is no list, as said
        const id = lastOf(p.each); const spec = { id, ...(typeof p.title === 'string' ? { title: p.title } : {}), kind: 'waiting', data: { for: isToFill(path) ? 'file' : 'content', list: true } };
        waits.push({ at: `${ref}/${id}`, kind: p.kind, paths: [path] }); places.set(`${ref}/${id}`, { binds: [path], own: [path], lists: [path], shows: (p) => lies(path, p), path: '', pathOf: () => undefined, kind: p.kind, node: p, isEach: true }); made.set(spec, [path]);
        return [spec];
      });
      const double = parts.map((p) => p.id).find((id, i, all) => all.indexOf(id) !== i);
      if (double !== undefined) bad(`The id "${double}" is used twice among the parts.`);
      data = { ...data, parts };
    }
    const spec = { kind, ...(title === undefined ? {} : { title }), data };
    places.set(ref, { binds: [...binds], own: shows, lists, shows: shown, path, pathOf: keyPath, kind, node: n, isEach: !!entry });
    return waiting ? (ref === name ? Object.assign(spec, { waiting }) : { ...spec, kind: 'waiting', data: { for: waiting } }) : spec;
  }

  const { waiting = null, ...item } = draw(name, node, []);
  return { item: waiting ? { ...item, data: {} } : item, waiting, waits: waits.filter((w) => !waits.some((o) => o !== w && lies(w.at, o.at))), binds: places.get(name).binds, shows: (path) => [...places.values()].some((p) => p.shows(path)), places, made, from, lenient, problems };
}

/** What a node and each of its parts is bound to, one text each: a part's holds what it lies in, since its paths start there. */
function bindingsIn({ kind, id, each, bind, parts = [] }, around = '') {
  const own = JSON.stringify([around, id, each, bind, !kind]);
  return [own, ...parts.flatMap((p) => bindingsIn(p, own))];
}
/** Whether an address of the item can show another piece with the new node: something in it is bound in another way, or gone. A part beside the others changes none of theirs. */
export function isRebound(old, node) { const now = bindingsIn(node); return bindingsIn(old).some((b) => !now.includes(b)); }

/** The kinds that a node names, for itself and its parts: `[{at, kind}]`. */
export const kindsIn = (at, { kind, parts = [] }) => [...(kind ? [{ at, kind }] : []), ...parts.flatMap((p) => kindsIn(`${at}/${p.id ?? lastOf(p.each)}`, p))];

const isShape = (f) => isObject(f) && !Array.isArray(f.one);
const straysIn = (v, shape) => (isShape(shape) && isObject(v) ? Object.keys(v).filter((k) => !Object.hasOwn(shape, k)) : []);
/** Whether an entry of a list, at any depth, has a key that the kind does not know there. */
const isStray = (list, field) => Array.isArray(field) && Array.isArray(list) && list.some((e) => straysIn(e, field[0]).length > 0 || (isShape(field[0]) && isObject(e) && Object.keys(field[0]).some((k) => isStray(e[k], field[0][k]))));
/** The entries' keys that a kind takes, as an object `bind`; null where entries have no ids. */
function keysOfEntries(list, shape) {
  if (!list.every(isEntry)) return null;
  const keys = {};
  for (const k of Object.keys(shape)) {
    const all = list.filter((e) => Object.hasOwn(e, k)).map((e) => e[k]);
    if (k === 'id' || !all.length) continue;
    const inner = all.flatMap((v) => (Array.isArray(v) ? v : []));
    keys[k] = isStray(inner, shape[k]) ? { each: k, bind: keysOfEntries(inner, shape[k][0]) } : k;
    if (keys[k].bind === null) return null;
  }
  return keys;
}
const written = (v) => (isObject(v) ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${written(x)}`).join(', ')}}` : JSON.stringify(v));
/**
 * What to say after the refusal of a field that the kind does not know, when it stands in the context: the `bind` without it. `place`: of the item or part in `places`;
 * `data`: as the kind got it; `takes`: the `fields` of the kind. '' when the data itself is to be corrected.
 */
export function wayOut({ node, isEach }, data, takes) {
  const { bind = isEach ? '.' : undefined, settings = {}, parts, title } = node;
  if (!node.kind || bind === undefined || !isShape(takes)) return '';
  const single = typeof bind === 'string'; const stray = straysIn(data, takes);
  if (stray.some((k) => Object.hasOwn(settings, k))) return '';
  const before = !single || bind === '.' ? '' : bind === '/' ? '/' : `${bind}/`;
  const keys = {}; let found = stray.length > 0;
  for (const k of Object.keys(takes)) {
    if (!Object.hasOwn(data, k) || Object.hasOwn(settings, k) || (k === 'parts' && parts)) { if (isStray(settings[k], takes[k])) return ''; continue; }
    const path = single ? `${before}${k}` : bind[k];
    if (!isStray(data[k], takes[k])) { keys[k] = path; continue; }
    const inner = keysOfEntries(data[k], takes[k][0]);
    if (!inner || isObject(path)) return '';
    keys[k] = { each: path, bind: inner }; found = true;
  }
  if (!found) return '';
  const isMoved = (path) => typeof path === 'string' && !path.startsWith('/');
  const moves = (p) => (p.each !== undefined ? isMoved(p.each) : typeof p.bind === 'string' ? isMoved(p.bind)
    : Object.values(p.bind ?? {}).some((x) => isMoved(isObject(x) ? x.each : x)) || isMoved(p.title?.bind) || (p.parts ?? []).some(moves));
  const moved = before && before !== '/' && !isEach ? [...(isMoved(title?.bind) ? ['"title"'] : []), ...((parts ?? []).some(moves) ? ['"parts"'] : [])] : [];
  return ` If it is there for another component, bind only what this one takes: "bind": ${written(keys)}.${moved.length ? ` The paths in its ${moved.join(' and ')} then need "${before}" in front.` : ''}`;
}
