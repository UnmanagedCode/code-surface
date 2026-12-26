// What an item is, and what can be read from one: its questions, plans, files and the components that draw it.
import { createHash } from 'node:crypto';
import { componentOf, entriesOf, ID_RE, isBuiltIn, isEntry, NAME_RE } from '../shared/names.js';

export const hash = (s) => createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex').slice(0, 12);
export const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The first id used twice among siblings, or null. An id is an address, so it must be unique where it is read. */
function duplicateId(v) {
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

const FIELDS = new Set(['kind', 'title', 'data', 'files', 'file', 'needs_you']);
function refProblem(r) {
  if (!isObject(r) || typeof r.path !== 'string' || !r.path) return 'must be an object with a "path"';
  if (r.project === undefined && r.worktree !== undefined) return 'names a worktree but no project';
  if ([r.project, r.worktree].some((x) => x !== undefined && typeof x !== 'string')) return '"project" and "worktree" must be names';
  if (r.project === undefined && !/^(\/|[A-Za-z]:[\\/])/.test(r.path)) return 'needs a "project", or an absolute path';
  if (r.project !== undefined && /^(\/|[A-Za-z]:|\\)/.test(r.path)) return 'must be a path inside its project';
  return null;
}
/** What is wrong with the form of an item: `[{at, message}]`. `lenient`: a field that is no item's is ignored, as in a worker's file. */
export function formProblems(address, v, { part = false, lenient = false } = {}) {
  const bad = (message, at = address) => [{ at, message }];
  if (!isObject(v)) return bad('An item must be an object like {"kind": "text", "data": {…}}.');
  if (part && v.needs_you !== undefined && !lenient) return bad(`A part has no "needs_you". Name it in that of its item: "needs_you": ["${address.slice(address.indexOf('/') + 1)}"].`);
  const unknown = Object.keys(v).filter((k) => !FIELDS.has(k) && !(part && k === 'id'));
  if (unknown.length && !lenient) return bad(`An item has no field ${unknown.map((k) => `"${k}"`).join(', ')}. Its content goes in "data".`);
  if (v.file !== undefined) {
    const p = refProblem(v.file);
    if (p) return bad(`"file" ${p}.`);
    return Object.keys(v).some((k) => k !== 'file' && k !== 'id') ? bad('With "file", the file holds the whole item: leave out the other fields.') : [];
  }
  if (typeof v.kind !== 'string' || !NAME_RE.test(v.kind)) return bad('"kind" must name a component, such as "text".');
  if (v.title !== undefined && typeof v.title !== 'string') return bad('"title" must be a string.');
  if (v.data !== undefined && !isObject(v.data)) return bad('"data" must be an object.');
  if (v.needs_you !== undefined && !part && typeof v.needs_you !== 'boolean' && !(Array.isArray(v.needs_you) && v.needs_you.every((id) => typeof id === 'string' && id.split('/').every((x) => ID_RE.test(x))))) return bad('"needs_you" must be true, false or a list of ids in the item.');
  if (v.files !== undefined) {
    if (!isObject(v.files)) return bad('"files" must be an object: key of "data" → file.');
    for (const [k, r] of Object.entries(v.files)) { const p = refProblem(r); if (p) return bad(`"files.${k}" ${p}.`); }
  }
  const dup = duplicateId(v.data);
  if (dup !== null) return bad(`The id ${JSON.stringify(dup)} is used twice in one list. Every id must be unique.`);
  const parts = v.data?.parts;
  const inParts = Array.isArray(parts) ? parts.flatMap((p, i) => {
    if (!isObject(p) || typeof p.id !== 'string' || !ID_RE.test(p.id)) return bad(`Entry ${i + 1} of "parts" needs an "id" of letters, digits and . _ : -`);
    return p.kind === undefined && p.file === undefined ? bad(`Entry ${i + 1} of "parts" has no "kind".`) : formProblems(`${address}/${p.id}`, p, { part: true, lenient });
  }) : [];
  if (inParts.length || part || lenient || !Array.isArray(v.needs_you)) return inParts;
  const { named, unknown: free } = namedIn(v);
  const wrong = v.needs_you.find((id) => !named.includes(id) && !free.some((at) => !at || `${id}/`.startsWith(`${at}/`)));
  if (wrong === undefined) return [];
  const near = named.filter((id) => id.endsWith(`/${wrong}`));
  return bad(`"needs_you" names "${wrong}", which is not in the item. ${named.length ? `It can name ${(near.length ? near : named).slice(0, 10).map((id) => `"${id}"`).join(', ')}.` : 'Use true for the whole item.'}`);
}

const validChoice = (d) => isObject(d) && typeof d.prompt === 'string' && Array.isArray(d.options) && d.options.every((o) => isObject(o) && typeof o.id === 'string' && typeof o.label === 'string');
/** The lists of each built-in kind whose entries the page names, so that the user can comment on one. */
const NAMED = { plan: ['items'], compare: ['options'], idea: ['sections'], table: ['rows'] };
/** The ids in an item that the page names, as `needs_you` writes them; `unknown`: where only its component or a file knows them, '' for the whole item. */
export function namedIn(item) {
  const named = []; const unknown = [];
  eachPart('', item, (ref, { kind, data, file, files }) => {
    const at = ref.slice(1); const add = (id) => named.push(at ? `${at}/${id}` : id);
    if (at) named.push(at);
    if (file || files || !isBuiltIn(componentOf(kind))) { unknown.push(at); return; }
    if (kind === 'idea') add('pitch');
    for (const list of NAMED[kind] ?? []) if (Array.isArray(data?.[list])) for (const e of data[list]) if (isObject(e) && typeof e.id === 'string') add(e.id);
  });
  return { named, unknown };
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
