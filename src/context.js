// The context of a surface: one tree of data that several writers change piece by piece, and the paths that name its pieces.
// A path is keys of objects and ids of list entries with "/" between them. Two rules keep it sound:
// - No object stands in the tree twice. Whatever enters it is a deep copy, made in `put`. So an object has one path, and `pathsIn` can go by identity.
// - The input is never changed. A change copies the objects along its path; the old and the new tree may share the rest.
import { ID_RE, isEntry } from '../shared/names.js';

export const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** What a value is, in words. */
export const called = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : { string: 'a text', number: 'a number', boolean: 'true or false' }[typeof v] ?? 'an object');

const isStep = (s) => s !== '' && s !== '.' && s !== '..';
/** The steps from the root to a path, or null when it is no path. `scope`: the steps to what a relative path starts from; "." is that itself, and "/" in front starts at the root. */
export function stepsOf(path, scope = []) {
  if (typeof path !== 'string') return null;
  if (path === '.' || path === '/') return path === '.' ? scope : [];
  const steps = (path.startsWith('/') ? path.slice(1) : path).split('/');
  return steps.every(isStep) ? (path.startsWith('/') ? steps : [...scope, ...steps]) : null;
}
const child = (v, step) => (Array.isArray(v) ? v.find((e) => isEntry(e) && e.id === step) : isObject(v) && Object.hasOwn(v, step) ? v[step] : undefined);
/** What stands at these steps, or undefined. */
export const at = (context, steps) => steps.reduce(child, context);
/** Whether path `a` is at or in `b`; both as steps joined with "/", with '' for the root. */
export const lies = (a, b) => !b || `${a}/`.startsWith(`${b}/`);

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
export const twice = (id) => `The id ${JSON.stringify(id)} is used twice in one list. Every id must be unique.`;

const some = (names, none) => (names.length ? `It has ${names.slice(0, 10).map((n) => `"${n}"`).join(', ')}${names.length > 10 ? ', …' : ''}.` : none);
const NO_IDS = 'have no ids, so one of them cannot be named. Set the whole list.';
/** `{holder}`, what holds the last step, or `{problem}`: why that cannot be reached. */
function holderOf(context, steps) {
  let holder = context;
  for (const [i, step] of steps.entries()) {
    const here = steps.slice(0, i).join('/');
    if (Array.isArray(holder)) { if (!holder.every(isEntry)) return { problem: `The entries of "${here}" ${NO_IDS}` }; }
    else if (!isObject(holder)) return { problem: `"${here}" is ${called(holder)}, so there is nothing in it to name.` };
    if (i === steps.length - 1) break;
    const next = child(holder, step);
    if (next === undefined) return { problem: Array.isArray(holder) ? `There is no entry "${step}" in "${here}". ${some(holder.map((e) => e.id), 'It is empty.')}${ID_RE.test(step) ? ` To add it, set "${here}/${step}" to the whole entry.` : ''}` : `There is no "${step}" in ${here ? `"${here}"` : 'the context'}. ${some(Object.keys(holder), 'It is empty.')}` };
    holder = next;
  }
  return { holder };
}
/** The tree with another holder of the last step. */
const rebuilt = (node, steps, change) => (steps.length === 1 ? change(node, steps[0]) : Array.isArray(node)
  ? node.map((e) => (e.id === steps[0] ? rebuilt(e, steps.slice(1), change) : e)) : { ...node, [steps[0]]: rebuilt(node[steps[0]], steps.slice(1), change) });
/** `{context}` with this value at the path, or `{problem}`. The one place where something enters the tree. */
function put(context, steps, value) {
  const { holder, problem } = holderOf(context, steps); const id = steps.at(-1);
  if (problem) return { problem };
  const own = (entry, is) => (!isObject(entry) ? 'An entry of a list must be an object.' : entry.id !== undefined && entry.id !== is ? `The entry has the id ${JSON.stringify(entry.id)}. Leave "id" out, or use it in the path.` : null);
  if (Array.isArray(holder)) {
    const wrong = own(value, id) ?? (ID_RE.test(id) ? null : 'An id is letters, digits and . _ : -');
    if (wrong) return { problem: wrong };
  } else if (id === 'id' && steps.length > 1 && Array.isArray(at(context, steps.slice(0, -2)))) { const wrong = own({ id: value }, holder.id); if (wrong) return { problem: wrong }; }
  const dup = duplicateId(value);
  if (dup !== null) return { problem: twice(dup) };
  const copy = structuredClone(value);
  return { context: rebuilt(context, steps, (node) => {
    if (!Array.isArray(node)) return { ...node, [id]: copy };
    const entry = { id, ...copy };
    return child(node, id) ? node.map((e) => (e.id === id ? entry : e)) : [...node, entry];
  }) };
}
const without = (context, steps) => (at(context, steps) === undefined ? context : rebuilt(context, steps, (node, last) => (Array.isArray(node) ? node.filter((e) => e.id !== last) : Object.fromEntries(Object.entries(node).filter(([k]) => k !== last)))));
/** `{context}` with the content of its source at a path, or `{problem}`. */
export const fillIn = (context, path, value) => put(context, path.split('/'), value);

const sameFile = (a, b) => ['project', 'worktree', 'path', 'list'].every((k) => a[k] === b[k]);
export const fileLabel = (r) => (r.project ? `${r.path} in ${r.project}${r.worktree ? ` (${r.worktree})` : ''}` : r.path);
/** A source as it is stored, with this content in the context. `told`: the last line of a list that was left out, so that each such line is told once. */
export const storedSource = (file, { hash, broken }) => ({ file, hash, ...(broken?.length ? { told: broken.at(-1).line } : {}) });
/** Who else writes a piece, and with that why a write there is refused; or null. `again`: sources that the same call names, which may be written around. */
function filledBy(sources, path, again = {}) {
  const over = Object.keys(sources).find((s) => lies(path, s));
  if (over !== undefined) return `"${over}" is filled from ${fileLabel(sources[over].file)}. Change the file, or name "${over}" in "remove" and set all of it.`;
  const inner = Object.keys(sources).find((s) => lies(s, path) && !Object.hasOwn(again, s));
  return inner === undefined ? null : `This would overwrite "${inner}", which is filled from ${fileLabel(sources[inner].file)}. Set the pieces beside it, or name "${inner}" in "remove".`;
}
/** What is wrong with a reference to a file, or null. */
function refProblem(r) {
  if (!isObject(r) || typeof r.path !== 'string' || !r.path) return 'must be an object with a "path"';
  if (r.project === undefined && r.worktree !== undefined) return 'names a worktree but no project';
  if ([r.project, r.worktree].some((x) => x !== undefined && typeof x !== 'string')) return '"project" and "worktree" must be names';
  if (r.list !== undefined && r.list !== true) return 'has a "list" that is not true: write true, or leave it out';
  if (r.project === undefined && !/^(\/|[A-Za-z]:[\\/])/.test(r.path)) return 'needs a "project", or an absolute path';
  if (r.project !== undefined && /^(\/|[A-Za-z]:|\\)/.test(r.path)) return 'must be a path inside its project';
  return null;
}
/** What is wrong with the form of a source, or null. */
export function sourceProblem(v) {
  if (!isObject(v) || Object.keys(v).length !== 1 || !Object.hasOwn(v, 'file')) return 'A source is {"file": {"project", "worktree"?, "path", "list"?}}.';
  const wrong = refProblem(v.file);
  return wrong && `"file" ${wrong}.`;
}

const SHAPES = { set: 'an object: context path → value.', remove: 'a list of context paths.', list_order: 'an object: path of a list → ids.', sources: 'an object: context path → {"file": …}.' };
/**
 * Applies what an update says about the context: `{remove, set, sources, list_order}`, in this order. `contentOf(path)` gives `{value, hash, broken?}` of a source
 * that could be read; without that, its piece is empty, or stays as it was when it names the same file.
 * Gives `{context, sources, touched, problems}`; `touched`: `[{path, as}]`, what was written and the name under which its time is kept (`stamp`): the same, but `<list>/` for what a list lost or moved.
 */
export function change(context, sources, asked, contentOf = () => null) {
  const problems = []; const touched = []; const bad = (path, message) => { problems.push({ at: path, message }); };
  for (const [field, is] of Object.entries(SHAPES)) if (asked[field] !== undefined && !(field === 'remove' ? Array.isArray(asked[field]) : isObject(asked[field]))) bad(field, `"${field}" must be ${is}`);
  if (problems.length) return { context, sources, touched, problems };
  /** The steps of each path in a field, without those that name nothing to write. `nested`: one may lie in another. */
  const targets = (paths, nested = false) => {
    const all = [];
    for (const given of paths) {
      const steps = stepsOf(given); const path = steps?.join('/'); const other = nested ? undefined : all.find((o) => steps && (lies(o.path, path) || lies(path, o.path)));
      if (!steps) bad(typeof given === 'string' ? given : JSON.stringify(given), 'This is not a path: write keys and ids with "/" between them, such as "board/cards/c12".');
      else if (!steps.length) bad(given, 'This is the whole context: name a piece of it.');
      else if (steps[0].startsWith('$')) bad(given, 'Names that start with "$" are written by Code Surface. "$ask" holds your latest AskUserQuestion: bind an item to it.');
      else if (!ID_RE.test(steps[0])) bad(given, 'A name at the top of the context starts with a letter, digit or _ and holds only letters, digits and . _ : -');
      else if (other) bad(given, `"${other.path}" and "${path}" lie in one another: send one of them.`);
      else all.push({ given, path, steps });
    }
    return all;
  };
  const isInList = (steps) => Array.isArray(at(context, steps.slice(0, -1)));
  const wrote = (path) => touched.push({ path, as: path });
  sources = { ...sources };

  for (const { path, steps } of targets(asked.remove ?? [])) {
    const around = Object.keys(sources).find((s) => s !== path && lies(path, s)); const ended = Object.keys(sources).filter((s) => lies(s, path));
    if (around !== undefined) { bad(path, filledBy(sources, path)); continue; }
    if (at(context, steps) === undefined && !ended.length) { bad(path, 'There is nothing at this path.'); continue; }
    if (steps.at(-1) === 'id' && steps.length > 1 && isInList(steps.slice(0, -1))) { bad(path, 'An entry of a list keeps its "id".'); continue; }
    touched.push({ path, as: isInList(steps) ? `${steps.slice(0, -1).join('/')}/` : path });
    context = without(context, steps);
    for (const s of ended) delete sources[s];
  }

  const named = targets(Object.keys(asked.sources ?? {})).filter(({ given, path }) => {
    const wrong = sourceProblem(asked.sources[given]); const other = Object.keys(sources).find((s) => s !== path && (lies(s, path) || lies(path, s)));
    if (wrong) bad(path, wrong); else if (other !== undefined) bad(path, `"${other}" and "${path}" would both be filled from files. One piece has one source.`);
    return !wrong && other === undefined;
  });
  const again = Object.fromEntries(named.map(({ given, path }) => [path, asked.sources[given]]));

  for (const { given, path, steps } of targets(Object.keys(asked.set ?? {}))) {
    const done = filledBy({ ...sources, ...again }, path, again); const next = done ? { problem: done } : put(context, steps, asked.set[given]);
    if (next.problem) bad(path, next.problem); else { ({ context } = next); wrote(path); }
  }

  for (const { given, path, steps } of named) {
    const { file } = asked.sources[given]; const old = sources[path]; const content = contentOf(given); const same = !!old && sameFile(old.file, file);
    // A place in the tree is checked also when there is nothing to put there yet.
    const { holder, problem } = holderOf(context, steps); const isNew = Array.isArray(holder) && !ID_RE.test(steps.at(-1));
    const next = problem ? { problem } : isNew ? { problem: 'An id is letters, digits and . _ : -' } : content ? put(context, steps, content.value) : { context: same ? context : without(context, steps) };
    if (next.problem) { bad(path, next.problem); continue; }
    ({ context } = next); sources[path] = content ? storedSource(structuredClone(file), content) : same && old.hash && at(context, steps) !== undefined ? old : { file: structuredClone(file) }; wrote(path);
  }

  for (const { given, path, steps } of targets(Object.keys(asked.list_order ?? {}), true)) {
    const ids = asked.list_order[given]; const { problem } = holderOf(context, steps); const list = at(context, steps);
    const over = Object.keys(sources).some((s) => lies(path, s)) ? filledBy(sources, path) : null;
    if (over || problem) { bad(path, over ?? problem); continue; }
    if (!Array.isArray(list)) { bad(path, list === undefined ? 'There is nothing at this path.' : 'This is not a list.'); continue; }
    if (!Array.isArray(ids)) { bad('list_order', `"list_order" must be ${SHAPES.list_order}`); continue; }
    const missing = ids.find((id) => child(list, id) === undefined); const double = ids.find((id, i) => ids.indexOf(id) !== i);
    if (missing !== undefined) { bad(path, `There is no entry ${JSON.stringify(missing)} in it.`); continue; }
    if (double !== undefined) { bad(path, `It names ${JSON.stringify(double)} twice.`); continue; }
    const sorted = [...ids.map((id) => child(list, id)), ...list.filter((e) => !ids.includes(e?.id))];
    context = rebuilt(context, steps, (node, last) => ({ ...node, [last]: sorted }));
    wrote(`${path}/`);
  }
  return { context, sources, touched, problems };
}

// ── When a piece was written ──
/** The times with this update in them. A write makes those inside it void. One at `<list>/` is of the list, which lost or moved an entry, and of none of its entries. */
export function stamp(written, touched, time) {
  const out = { ...written };
  for (const { path, as } of touched) { for (const k of Object.keys(out)) if (lies(k, path)) delete out[k]; out[as] = time; }
  return out;
}
const prefixes = (path) => { const out = ['']; for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) out.push(path.slice(0, i)); return [...out, path]; };
/** `(paths) => time` of the newest write at, in or around one of these paths; 0 when there is none. */
export function timesIn(written) {
  const inside = new Map();
  for (const [as, time] of Object.entries(written)) for (const p of prefixes(as)) inside.set(p, Math.max(inside.get(p) ?? 0, time));
  const at = (p) => prefixes(p).reduce((most, x) => Math.max(most, written[x] ?? 0), inside.get(p) ?? 0);
  return (paths) => paths.reduce((most, p) => Math.max(most, at(p)), 0);
}
/** Entry of a list → its path. One that cannot be named has none. */
export function pathsIn(context) {
  const out = new Map();
  const walk = (v, path) => {
    if (Array.isArray(v)) { if (v.every(isEntry)) for (const e of v) { const p = `${path}/${e.id}`; out.set(e, p); walk(e, p); } }
    else if (isObject(v)) for (const [k, x] of Object.entries(v)) if (isStep(k) && !k.includes('/')) walk(x, path ? `${path}/${k}` : k);
  };
  walk(context, '');
  return out;
}

const some10 = (names) => (names.length ? `: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ', …' : ''}` : '');
const entries = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
const holds = (v) => (v === undefined ? 'nothing yet' : Array.isArray(v) ? (v.every(isEntry) ? entries(v.length) + some10(v.map((e) => e.id)) : `${entries(v.length)} without ids`)
  : isObject(v) ? `${Object.keys(v).length} ${Object.keys(v).length === 1 ? 'key' : 'keys'}${some10(Object.keys(v))}` : called(v));
/** `[{path, holds, source}]`, without the data itself: each name at the top, the keys of the objects there, and every source. */
export function outline(context, sources) {
  const paths = new Set(Object.entries(context).flatMap(([n, v]) => [n, ...(isObject(v) ? Object.keys(v).filter((k) => isStep(k) && !k.includes('/')).map((k) => `${n}/${k}`) : [])]));
  for (const s of Object.keys(sources)) paths.add(s);
  return [...paths].map((path) => ({ path, holds: holds(at(context, path.split('/'))), source: sources[path] ? fileLabel(sources[path].file) : '' }));
}
