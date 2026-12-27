// What can be read from an item, `{kind, title, data}`, as its layout and the context make it (layout.js): its questions, plans, times and the components that draw it.
import { createHash } from 'node:crypto';
import { componentOf, entriesOf, ID_RE, isBuiltIn, isEntry, NAME_RE } from '../shared/names.js';
import { duplicateId, isObject, twice } from './context.js';

export const hash = (s) => createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex').slice(0, 12);

const FIELDS = new Set(['kind', 'title', 'data']);
/** What is wrong with the form of an item, as a layout and its context make it: `[{at, message}]`. `lenient`: a field that is no item's is ignored, as in a worker's file. */
export function formProblems(address, v, { part = false, lenient = false } = {}) {
  const bad = (message, at = address) => [{ at, message }];
  const unknown = Object.keys(v).filter((k) => !FIELDS.has(k) && !(part && k === 'id'));
  if (unknown.length && !lenient) return bad(`An item has no field ${unknown.map((k) => `"${k}"`).join(', ')}. Its content goes in "data".`);
  if (typeof v.kind !== 'string' || !NAME_RE.test(v.kind)) return bad('"kind" must name a component, such as "text".');
  if (v.title !== undefined && typeof v.title !== 'string') return bad('"title" must be a string.');
  if (v.data !== undefined && !isObject(v.data)) return bad('"data" must be an object.');
  const dup = duplicateId(v.data);
  if (dup !== null) return bad(twice(dup));
  const parts = v.data?.parts;
  return Array.isArray(parts) ? parts.flatMap((p, i) => {
    if (!isObject(p) || typeof p.id !== 'string' || !ID_RE.test(p.id)) return bad(`Entry ${i + 1} of "parts" needs an "id" of letters, digits and . _ : -`);
    return p.kind === undefined ? bad(`Entry ${i + 1} of "parts" has no "kind".`) : formProblems(`${address}/${p.id}`, p, { part: true, lenient });
  }) : [];
}

const validChoice = (d) => isObject(d) && typeof d.prompt === 'string' && Array.isArray(d.options) && d.options.every((o) => isObject(o) && typeof o.id === 'string' && typeof o.label === 'string');
/** The lists of each built-in kind whose entries the page names, so that the user can comment on one. */
export const NAMED = { plan: ['items'], compare: ['options'], idea: ['sections'], table: ['rows'] };
/** The ids in an item that the page names, as `needs_you` writes them; `unknown`: where only its component or a file knows them, '' for the whole item.
 *  `isOpen(at)`: whether what stands there is still to come. */
export function namedIn(item, isOpen = () => false) {
  const named = []; const unknown = [];
  eachPart('', item, (ref, { kind, data }) => {
    const at = ref.slice(1); const add = (id) => named.push(at ? `${at}/${id}` : id);
    if (at) named.push(at);
    if (isOpen(at) || !isBuiltIn(componentOf(kind))) { unknown.push(at); return; }
    if (kind === 'idea') add('pitch');
    for (const list of NAMED[kind] ?? []) if (Array.isArray(data?.[list])) for (const e of data[list]) if (isObject(e) && typeof e.id === 'string') add(e.id);
  });
  return { named, unknown };
}
/** Whether an id is certainly not in the item, and what to say of it then: `[{id, message}]`. `canCome(id)`: whether a file can bring it. */
export function strangersIn(ids, item, isOpen, canCome) {
  const { named, unknown } = namedIn(item, isOpen);
  return ids.filter((id) => !named.includes(id) && !canCome(id) && !unknown.some((at) => !at || `${id}/`.startsWith(`${at}/`))).map((id) => {
    const near = named.filter((n) => n.endsWith(`/${id}`));
    return { id, message: `"needs_you" names "${id}", which is not in the item. ${named.length ? `It can name ${(near.length ? near : named).slice(0, 10).map((n) => `"${n}"`).join(', ')}.` : 'Use true for the whole item.'}` };
  });
}
/**
 * Address → when the conductor last sent what is there, for the item, its parts and every entry that has a time of its own; `keyAt` gives any other address that of what is around it.
 * `sentAt`: when its layout was sent; `boundAt`: when that last made its addresses show other paths; `made`, `places`: of `resolve`; `paths`: entry → its path in the context; `timeOf(paths)`: the newest write there.
 */
export function timesOf(name, { item, places, made }, { sentAt, boundAt, paths, timeOf }) {
  const out = { [name]: Math.max(sentAt, timeOf(places.get(name).binds)) };
  for (const [ref, entry] of entriesOf(name, item.data)) {
    const shows = made.get(entry) ?? (paths.has(entry) ? [paths.get(entry)] : null);
    if (shows) out[ref] = Math.max(out[ref] ?? 0, boundAt, timeOf(shows), places.has(ref) || !shows.length ? sentAt : 0);
  }
  return out;
}
/** Address → where in the context it stands, for the item, its parts and their entries: '' where that is no one path, or in the layout. */
export function pathsOf(name, { item, places, from }, paths) {
  const out = { [name]: places.get(name).path };
  for (const [ref, entry] of entriesOf(name, item.data)) out[ref] ??= from.get(entry) ?? paths.get(entry) ?? places.get(ref)?.path ?? '';
  return out;
}
/** Visits an item and its `parts`, at any depth, with the address the page gives each. */
export function eachPart(name, item, visit) {
  const walk = (ref, spec) => {
    visit(ref, spec);
    if (Array.isArray(spec.data?.parts)) for (const p of spec.data.parts) if (isObject(p) && typeof p.id === 'string') walk(`${ref}/${p.id}`, p);
  };
  walk(name, item);
}
/**
 * Address → content key, for an item, its parts and the rows of its tables. A key changes exactly when what is shown there
 * may look different, so it tells whether a decision was made on what is there now.
 */
export function keysOf(name, item, components = {}) {
  const out = {};
  eachPart(name, item, (ref, { kind, title = null, data = {} }) => {
    out[ref] = hash([kind, title, data, components]);
    if (kind === 'table' && Array.isArray(data.rows) && Array.isArray(data.columns)) for (const row of data.rows) if (isObject(row)) out[`${ref}/${row.id}`] = hash([title, data.columns, data.columns.map((c) => row[c?.id]), components]);
  });
  return out;
}
/** A value without the entries in it. */
const ownOf = (v) => (Array.isArray(v) ? v.filter((e) => !isEntry(e)).map(ownOf) : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ownOf(x)])) : v);
/** The same, and for every other entry with an id in the data a key that changes with that entry alone. One that holds other entries has a second key,
 *  at `<address>/`, of its own content without them. They tell whether words are about what is there now. */
export function entryKeysOf(name, item, components = {}) {
  const out = {};
  const all = entriesOf(name, item.data); const holders = new Set(all.map(([ref]) => ref.slice(0, ref.lastIndexOf('/'))));
  for (const [ref, entry] of all) {
    out[ref] = hash([out[ref], entry, components]);
    if (holders.has(ref)) out[`${ref}/`] = hash([out[`${ref}/`], ownOf(entry), components]);
  }
  return { ...out, ...keysOf(name, item, components) };
}
/** The titles in an item. ref → title. */
export function titlesOf(name, item) {
  const out = {};
  eachPart(name, item, (ref, { title }) => { if (title) out[ref] = title; });
  return out;
}
/** Every question on an item. ref → data. */
export function questionsOf(name, item) {
  const out = {};
  eachPart(name, item, (ref, { kind, data }) => { if (kind === 'choice' && validChoice(data)) out[ref] = data; });
  return out;
}
/** The addresses of the plans on an item. */
export function plansOf(name, item) {
  const out = [];
  eachPart(name, item, (ref, { kind }) => { if (kind === 'plan') out.push(ref); });
  return out;
}
/** The addresses that the conductor marked as waiting on the user. */
export const markedOf = (name, { needs_you: marked }) => (Array.isArray(marked) ? marked.map((id) => `${name}/${id}`) : marked ? [name] : []);
/** The names of the components that an item's kinds ask for, wherever in it a kind is named. */
export function componentsIn(item) {
  const out = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObject(v)) { if (typeof v.kind === 'string' && NAME_RE.test(v.kind)) out.add(componentOf(v.kind)); Object.values(v).forEach(walk); }
  };
  walk(item);
  return [...out];
}
