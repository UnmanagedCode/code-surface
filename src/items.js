// What an item is, and what can be read from one: its questions, plans, files and the components that draw it.
import { createHash } from 'node:crypto';
import { componentOf, NAME_RE } from '../shared/names.js';

export const hash = (s) => createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex').slice(0, 12);
export const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The first id used twice among siblings, or null. An id is an address, so it must be unique where it is read. */
export function duplicateId(v) {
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

const FIELDS = new Set(['kind', 'version', 'title', 'data', 'files', 'file']);
function refProblem(r) {
  if (!isObject(r) || typeof r.path !== 'string' || !r.path) return 'must be an object with a "path"';
  if (r.project === undefined && r.worktree !== undefined) return 'names a worktree but no project';
  if ([r.project, r.worktree].some((x) => x !== undefined && typeof x !== 'string')) return '"project" and "worktree" must be names';
  if (r.project === undefined && !/^(\/|[A-Za-z]:[\\/])/.test(r.path)) return 'needs a "project", or an absolute path';
  if (r.project !== undefined && (/^(\/|[A-Za-z]:|\\)/.test(r.path) || r.path.split(/[\\/]/).includes('..'))) return 'must be a path inside its project';
  return null;
}
/** What is wrong with the form of an item, whoever wrote it: `[{at, message}]`. */
export function formProblems(address, v, { part = false } = {}) {
  const bad = (message, at = address) => [{ at, message }];
  if (!isObject(v)) return bad('An item must be an object like {"kind": "text", "data": {…}}.');
  const unknown = Object.keys(v).filter((k) => !FIELDS.has(k) && !(part && k === 'id'));
  if (unknown.length) return bad(`An item has no field ${unknown.map((k) => `"${k}"`).join(', ')}. Its content goes in "data".`);
  if (v.file !== undefined) {
    const p = refProblem(v.file);
    if (p) return bad(`"file" ${p}.`);
    return Object.keys(v).some((k) => k !== 'file' && k !== 'id') ? bad('With "file", the file holds the whole item: leave out the other fields.') : [];
  }
  if (typeof v.kind !== 'string' || !NAME_RE.test(v.kind)) return bad('"kind" must name a component, such as "text".');
  if (v.version !== undefined && !(Number.isInteger(v.version) && v.version > 0)) return bad('"version" must be a whole number.');
  if (v.title !== undefined && typeof v.title !== 'string') return bad('"title" must be a string.');
  if (v.data !== undefined && !isObject(v.data)) return bad('"data" must be an object.');
  if (v.files !== undefined) {
    if (!isObject(v.files)) return bad('"files" must be an object: key of "data" → file.');
    for (const [k, r] of Object.entries(v.files)) { const p = refProblem(r); if (p) return bad(`"files.${k}" ${p}.`); }
  }
  const dup = duplicateId(v.data);
  if (dup !== null) return bad(`The id ${JSON.stringify(dup)} is used twice in one list. Every id must be unique.`);
  const parts = v.data?.parts;
  return Array.isArray(parts) ? parts.flatMap((p, i) => {
    if (!isObject(p) || typeof p.id !== 'string' || !p.id) return bad(`Entry ${i + 1} of "parts" has no "id".`);
    return p.kind === undefined && p.file === undefined ? bad(`Entry ${i + 1} of "parts" has no "kind".`) : p.files || p.file ? formProblems(`${address}/${p.id}`, p, { part: true }) : [];
  }) : [];
}

const validChoice = (d) => isObject(d) && typeof d.prompt === 'string' && Array.isArray(d.options) && d.options.every((o) => isObject(o) && typeof o.id === 'string' && typeof o.label === 'string');
/** Visits an item and its `parts`, at any depth, with the address the page gives each. */
export function eachPart(name, item, visit) {
  const walk = (ref, spec) => {
    visit(ref, spec);
    if (Array.isArray(spec.data?.parts)) for (const p of spec.data.parts) if (isObject(p) && typeof p.id === 'string') walk(`${ref}/${p.id}`, p);
  };
  walk(name, item);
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
