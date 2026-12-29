// Applies a change to a surface, by the conductor (`apply`) or by files (`fill`): all of it or none, and only after the workshop has drawn what it touches.
import fs from 'node:fs';
import path from 'node:path';
import { askedBy, COMPONENT_RE, entriesOf, ID_RE, isBuiltIn, itemOf, keyAt, NAME_RE, noComponent, taken, waitsAt } from '../shared/names.js';
import { ownPieces } from './ask.js';
import { background } from './background.js';
import { at as contextAt, change as changeContext, fileLabel, fillIn, isObject, lies, pathsIn, sourceProblem, stamp, stepsOf, storedSource } from './context.js';
import { componentsIn, eachPart, formProblems, hash, NAMED, plansOf, strangersIn } from './items.js';
import { isRebound, kindsIn, nodeProblems, resolve, unfilled, wayOut } from './layout.js';
import { refusal } from './refusals.js';
import { usesOf } from './workshop/compile.js';
import { startFrom } from './template.js';
import { toBuild } from './workshop/index.js';

export function createUpdates({ store, workshop, cacheDir, files, library }) {
  const cached = (name, version, ext) => fs.existsSync(path.join(cacheDir, `${name}.${version}.${ext}`));

  /** The versions that draw this item: of each component its kinds name, and of those that these use. */
  function versionsOf(spec, components, sourceOf) {
    const out = {};
    const add = (name) => { if (out[name] || !components[name]) return; out[name] = components[name]; usesOf(sourceOf(name) ?? '').forEach(add); };
    componentsIn(spec).forEach(add);
    return out;
  }
  /**
   * Draws whatever is not as it was. `next`: `{layout, context, sources, written}` as they are to be stored; `sent`: the items whose layout is new; `marked`: those that
   * the conductor marked in this update; `touched`: the paths that were written, taken out or put in order; `change`: the components and project of an update; `brings`: the components of the template it starts from; `found`: what is already known to be wrong with it.
   * Resolves to `{problems, save}`; `save(patch)` stores it all, and is there only without problems.
   */
  async function bring(s, next, { sent = new Set(), marked = new Set(), touched = [], change = {}, brings = {}, found = [] }) {
    const problems = []; const meta = store.meta(s); const before = store.made(s);

    // ── Components: those sent, and those taken from the library because an item or another component asks for them ──
    const sources = new Map();
    const components = { ...meta.components };
    for (const [name, source] of Object.entries(change.components ?? {})) {
      const others = Object.keys(components).filter((n) => n !== name);
      if (!COMPONENT_RE.test(name)) problems.push({ at: name, message: 'A component name starts with a capital and holds only letters and digits, such as "PriceChart".' });
      else if (source === null) delete components[name];
      else if (typeof source !== 'string') problems.push({ at: `${name}.tsx`, message: 'A component is its TSX source as a string, or null to remove it.' });
      else if (taken(name, others)) problems.push({ at: `${name}.tsx`, message: `The name is taken by the ${isBuiltIn(taken(name, others)) ? 'built-in kind' : 'component'} ${taken(name, others)}. Choose another.` });
      else { sources.set(name, source); components[name] = hash(source); }
    }
    // All that a template holds comes, since data can name a kind that its layout does not.
    for (const [name, source] of Object.entries(brings)) if (!components[name] && change.components?.[name] !== null) { sources.set(name, source); components[name] = hash(source); }
    const sourceOf = (name) => sources.get(name) ?? (components[name] ? store.componentSource(s, name, components[name]) : null);
    const fetchFor = (name) => {
      if (components[name] || isBuiltIn(name) || change.components?.[name] === null) return;
      const found = library.component(name, change.project ?? meta.project);
      if (!found) return;
      // What it uses comes along; a component the surface has of that name stays.
      const take = (n) => { if (components[n] || !found[n]) return; sources.set(n, found[n]); components[n] = hash(found[n]); usesOf(found[n]).forEach((m) => { take(m); fetchFor(m); }); };
      take(name);
    };
    for (const source of [...sources.values()]) usesOf(source).forEach(fetchFor);

    problems.push(...found);

    // ── What to draw: every item that is laid out anew, that holds something else now, or that a changed component draws ──
    const now = new Map(Object.entries(next.layout).map(([name, { node }]) => [name, resolve(name, node, next)]));
    const isSame = (name) => { const [a, b] = [before.get(name), now.get(name)].map((r) => r && [r.item, r.waiting]); return JSON.stringify(a) === JSON.stringify(b); };
    const toFill = unfilled(next.context, next.sources).map((path) => ({ path, from: fileLabel(next.sources[path].file) }));
    const place = (name, ref) => { const { places } = now.get(name); let at = ref; while (!places.has(at)) at = at.slice(0, at.lastIndexOf('/')); return { at, ...places.get(at) }; };
    const redraw = [];
    for (const [name, r] of now) {
      const { node } = next.layout[name]; const old = store.record(s, name); const isNew = sent.has(name) || !isSame(name);
      if (isNew) problems.push(...(r.problems.length ? r.problems : r.waiting ? [] : formProblems(name, r.item, r)).map((p) => located([p], touched, now, place, toFill)));
      componentsIn([node, r.item]).forEach(fetchFor); // of an item that waits too, so that it can be drawn once its data comes
      const versions = versionsOf([node, r.item], components, sourceOf);
      const gone = Object.keys(old?.components ?? {}).filter((n) => !components[n]);
      if (gone.length && !isNew) problems.push({ at: `${gone[0]}.tsx`, message: `The item "${name}" still uses this component.` });
      if (isNew || JSON.stringify(old?.components ?? {}) !== JSON.stringify(versions)) redraw.push({ name, r, versions });
      // A kind that nothing is drawn with yet is not judged by the workshop.
      if (!isNew) continue;
      const drawn = new Set(); if (!r.waiting) eachPart(name, r.item, (_, { kind }) => drawn.add(kind));
      for (const { at, kind } of kindsIn(name, node)) if (!drawn.has(kind) && !components[askedBy(kind)] && !isBuiltIn(askedBy(kind))) problems.push({ at, message: noComponent(kind) });
    }

    // ── Marks of the conductor: one on what is certainly not there is refused when it is new, and ends when it was there ──
    const was = pathsIn(meta.context);
    /** Address → where its entry stood before this. */
    const placesOf = (name) => { const r = before.get(name); return new Map(r ? entriesOf(name, r.item.data).map(([ref, e]) => [ref, r.from.get(e) ?? was.get(e)]) : []); };
    for (const [name, r] of now) {
      const record = next.layout[name];
      if (!Array.isArray(record.needs_you) || r.problems.length) continue;
      const placeAt = (id) => place(name, id ? `${name}/${id}` : name);
      const waits = (id) => waitsAt({ [name]: { ...r.item, waiting: r.waiting } }, id ? `${name}/${id}` : name); const isOpen = (id) => waits(id) || !placeAt(id).kind;
      /** Whether this very entry can come: what it is in waits, or a file fills the place where the entry stood, or else a list that can hold it, but not another entry there. */
      const canCome = (id) => {
        if (waits(id)) return true;
        const { at, node, kind, own, lists, pathOf } = placeAt(id); const steps = `${name}/${id}`.slice(at.length + 1).split('/'); const known = node.kind && isBuiltIn(askedBy(kind));
        const roots = [...(known ? [...(NAMED[kind] ?? []), 'parts'].map(pathOf).filter((p) => p !== undefined) : own), ...lists];
        const stood = placesOf(name).get(`${name}/${id}`); const files = Object.keys(next.sources);
        if (stood && roots.some((b) => lies(stood, b))) return files.some((f) => lies(stood, f));
        const isOther = (f, b) => f.split('/').some((step, i, all) => i >= (b ? b.split('/').length : 0) && Array.isArray(contextAt(next.context, all.slice(0, i))) && !steps.includes(step));
        return roots.some((b) => files.some((f) => lies(b, f) || (lies(f, b) && !isOther(f, b))));
      };
      const strangers = strangersIn(record.needs_you, r.item, isOpen, canCome);
      if (marked.has(name) && strangers.length) { problems.push({ at: name, message: strangers[0].message }); continue; }
      // An entry that was there and was taken out is gone for any component.
      const has = (made, id) => !!made && entriesOf(name, made.item.data).some(([ref]) => ref === `${name}/${id}`);
      const left = record.needs_you.filter((id) => !strangers.some((x) => x.id === id) && (canCome(id) || !has(before.get(name), id) || has(r, id))); const { needs_you: _, askedAt: __, ...rest } = record;
      if (left.length < record.needs_you.length) next.layout[name] = left.length ? { ...record, needs_you: left } : rest;
    }
    if (problems.length) return { problems };

    const build = toBuild(Object.fromEntries([...sources.keys(), ...redraw.flatMap((x) => Object.keys(x.versions))].filter((n) => components[n]).map((n) => [n, components[n]])), sourceOf);
    const draw = redraw.filter((x) => !x.r.waiting);
    if (draw.length || Object.keys(build).length) {
      const tried = await workshop.tryOut({ components: build, known: Object.keys(components), items: draw.map(({ name, r, versions }) => ({ address: name, spec: r.item, versions, lenient: r.lenient })) });
      // The parts of one `each` that have the same problem have it once.
      const same = new Map();
      for (const p of tried.problems) { const of = now.has(itemOf(p.at)) ? place(itemOf(p.at), p.at) : null; const key = of?.isEach && p.at === of.at ? of.node : p; const all = same.get(key) ?? same.set(key, new Map()).get(key); all.set(p.message, [...(all.get(p.message) ?? []), p]); }
      problems.push(...[...same.values()].flatMap((all) => [...all.values()]).map((all) => located(all, touched, now, place, toFill)));
    }
    if (problems.length) return { problems };

    return { problems, save(patch = {}) {
      for (const [name, source] of sources) if (components[name]) store.putComponent(s, name, components[name], source);
      const drawn = new Map(redraw.map((x) => [x.name, x.versions]));
      const layout = Object.fromEntries(Object.entries(next.layout).map(([name, { failed: _, ...record }]) => {
        const { failed } = store.record(s, name) ?? {}; // a page may have told it while this was tried out
        return [name, { ...record, components: drawn.get(name) ?? record.components, ...(failed ? { failed } : {}) }];
      }));
      const now = store.meta(s); // a question may have come in while this was drawn
      store.save(s, { ...patch, ...(patch.at ? { at: Math.max(patch.at, now.at) } : {}), components, layout, context: { ...next.context, ...ownPieces(now.context) }, sources: next.sources, written: { ...next.written, ...ownPieces(now.written) } });
      void background(`clearing old components of ${s}`, () => store.dropUnused(s)); // the update holds without it
    } };
  }

  /**
   * An update of the conductor. `change`: what the tool or a plan block says, in the fields of `update_surface`; `template`: the library entry that the call names,
   * the bottom layer of the update.
   * Resolves to `{plans, notes, broken, started}`: the addresses of the plans that it wrote, problems that did not stop it, those of `prepare`,
   * and with a template `items` and `stands` of `startFrom`.
   */
  async function apply(s, change, template = null) {
    const problems = []; const notes = []; const meta = store.meta(s); const bad = (at, message) => { problems.push({ at, message }); };
    const at = Math.max(Date.now(), meta.at + 1); // no two updates of a surface have the same time
    const isLayout = change.layout === undefined || isObject(change.layout); const isMarks = change.needs_you === undefined || (isObject(change.needs_you) && Object.values(change.needs_you).every(isMark));
    if (!isLayout) bad('layout', '"layout" must be an object: item name → what stands there, or null to remove the item.');
    const start = template && isLayout ? startFrom(template, change.layout ?? {}, meta.layout) : null;
    problems.push(...(start?.problems ?? []));
    const nodes = Object.entries(start?.nodes ?? ((isLayout && change.layout) || {})); const sent = new Map(nodes.filter(([, v]) => v !== null));
    for (const [name] of nodes) if (!NAME_RE.test(name)) bad(name, 'An item name is lower-case letters, digits and dashes.');
    for (const [name, v] of [...sent]) { const wrong = nodeProblems(name, v); if (wrong.length) { problems.push(...wrong); sent.delete(name); } }
    const noItem = (n) => `There is no item "${n}"${start?.stands[n] ? `: "${start.stands[n]}" stands for the template's. Name that.` : '.'}`;
    const isNamed = (n) => Object.hasOwn(layout, n) || nodes.some(([name, v]) => name === n && v !== null);
    const layout = Object.fromEntries(Object.entries(meta.layout).filter(([name]) => !nodes.some(([n, v]) => n === name && v === null)));
    for (const [name, node] of sent) { const old = store.record(s, name); layout[name] = { ...layout[name], node, at, boundAt: old && !isRebound(old.node, node) ? old.boundAt : at }; }
    if (!isMarks) bad('needs_you', '"needs_you" must be an object: item name → true, false or a list of ids in the item.');
    const marks = Object.entries((isMarks && change.needs_you) || {});
    for (const [name, mark] of marks) {
      if (!Object.hasOwn(layout, name)) { if (!isNamed(name)) bad('needs_you', noItem(name)); continue; }
      const { needs_you: _, askedAt: __, ...rest } = layout[name];
      layout[name] = mark === false || mark.length === 0 ? rest : { ...rest, needs_you: mark, askedAt: at };
    }
    const late = []; const badOrder = (message) => { late.push({ at: 'order', message }); };
    if (change.order !== undefined && !(Array.isArray(change.order) && change.order.every((n) => typeof n === 'string'))) badOrder('"order" must be a list of item names.');
    else for (const n of change.order ?? []) if (!isNamed(n)) badOrder(noItem(n));

    // ── The context, with the files that are named now ──
    const contents = new Map();
    await Promise.all(Object.entries(isObject(change.sources) ? change.sources : {}).map(async ([p, v]) => { if (!sourceProblem(v)) contents.set(p, await files.read(s, v.file)); }));
    const { context, sources, touched, problems: wrong } = changeContext(meta.context, meta.sources, change, (p) => (contents.get(p)?.value === undefined ? null : contents.get(p)));
    problems.push(...wrong);
    for (const [p, c] of contents) {
      if (c.broken) notes.push(leftOut(p, change.sources[p].file, c.broken));
      if (c.problem) bad(p, c.problem);
      else if (c.value === undefined) {
        const isKept = !!sources[stepsOf(p)?.join('/')]?.hash; // one that was never there is no problem, and counts as data to come
        if (isKept || !c.absent) notes.push({ at: p, message: `${c.missing} ${isKept ? 'The page keeps what was last read.' : 'The page shows that it is waiting for this file.'}` });
      }
    }

    const next = { layout, context, sources, written: stamp(meta.written, touched, at) };
    const paths = touched.filter((x) => x.as === x.path && !x.path.endsWith('/') && (contextAt(context, x.path.split('/')) !== undefined || sources[x.path])).map((x) => x.path);
    const { problems: refusals, save } = await bring(s, next, { sent, marked: new Set(marks.map(([n]) => n)), touched: touched.map((x) => x.path.replace(/\/$/, '')), change, brings: template?.components, found: problems });
    if (refusals.length || late.length) throw refused([...refusals, ...late]);
    // In the order sent, after the items that are there.
    const has = (n) => Object.hasOwn(layout, n); const old = store.read(s).order.filter(has);
    const first = change.order ?? meta.order.filter((n) => !nodes.some(([name, v]) => name === n && v === null));
    const patch = { at, order: [...new Set([...first, ...old, ...sent.keys()])] };
    for (const k of ['title', 'project']) if (change[k] !== undefined) patch[k] = change[k];
    if (template) patch.template = template.name;
    save(patch);
    const made = [...store.made(s).values()];
    for (const p of paths) if (!made.some((r) => r.shows(p))) notes.push({ at: p, message: 'Nothing on the surface shows this.' });
    const times = store.times(s); const { items } = store.read(s);
    return { plans: Object.entries(items).flatMap(([n, item]) => plansOf(n, item)).filter((ref) => keyAt(times, ref) === at), notes, broken: await prepare(s), ...(start ? { started: { items: start.items, stands: start.stands } } : {}) };
  }

  /**
   * New content of files, `[{path, value, hash, broken?}]`, all of it or none. It is no update of the conductor, so it has no time.
   * Resolves to `{problems, broken}`. With problems nothing was changed: `at` is the path where the content cannot stand there, else the item, part or component that it does not go with.
   */
  async function fill(s, contents) {
    const { layout, sources: old, written, context: was } = store.meta(s); let context = was; const sources = { ...old }; const problems = [];
    for (const c of contents) {
      const { path: p } = c; const r = fillIn(context, p, c.value);
      if (r.problem) problems.push({ at: p, message: r.problem }); else { ({ context } = r); sources[p] = storedSource(sources[p].file, c); }
    }
    if (problems.length) return { problems };
    const { problems: refusals, save } = await bring(s, { layout: { ...layout }, context, sources, written }, { touched: contents.map((c) => c.path) });
    if (refusals.length) return { problems: refusals };
    save();
    const unusable = contents.map(({ path: p, broken = [] }) => ({ p, lines: broken.filter(({ line }) => line > (old[p].told ?? 0)) })).filter(({ lines }) => lines.length);
    return { problems: [], broken: [...unusable.map(({ p, lines }) => leftOut(p, old[p].file, lines)), ...await prepare(s)] };
  }

  /** The page's stylesheet file for the components in use, or null when there are none. */
  function sheetOf(s) {
    const inUse = store.versionsInUse(s).map((e) => e.join('.')).sort();
    return inUse.length ? `page-${hash(inUse)}.css` : null;
  }
  /** Makes what the page needs of this surface, if the cache does not hold it. Resolves to the problems of components that the page cannot draw, each with its `version`. */
  async function prepare(s) {
    const problems = [];
    const missing = store.versionsInUse(s).filter(([n, v]) => !cached(n, v, 'js'));
    while (missing.length) {
      const now = new Map();
      for (const e of [...missing]) if (!now.has(e[0])) { now.set(e[0], e[1]); missing.splice(missing.indexOf(e), 1); }
      const versionOf = (n) => `${n}.${now.get(n)}`;
      const components = toBuild(Object.fromEntries(now), (n, v) => store.componentSource(s, n, v) ?? '');
      problems.push(...Object.entries(components).filter(([, c]) => !c.source).map(([n]) => ({ at: `${n}.tsx`, message: 'Its source cannot be found.', version: versionOf(n) })));
      const tried = await workshop.tryOut({ components, known: store.versionsInUse(s).map(([n]) => n) });
      // One that was compiled is drawn by the page, which tells by itself if that fails.
      for (const p of tried.problems) { const name = p.at.replace(/\.tsx$/, ''); if (!cached(name, now.get(name), 'js')) problems.push({ ...p, version: versionOf(name) }); }
    }
    for (const p of problems) console.error(`preparing ${s}: ${problemLine(p)}`);
    const sheet = sheetOf(s);
    if (sheet && !fs.existsSync(path.join(cacheDir, sheet))) await workshop.styles({ file: sheet, sources: store.versionsInUse(s).map(([n, v]) => store.componentSource(s, n, v) ?? '') });
    return problems.map((p) => ({ ...p, message: `${p.message} What uses this component cannot be shown until you send it again.` }));
  }
  return { apply, fill, prepare, sheetOf, ready: (s) => { const f = sheetOf(s); return f && fs.existsSync(path.join(cacheDir, f)) ? f : null; } };
}

const first10 = (all, between = ', ') => all.slice(0, 10).join(between) + (all.length > 10 ? ` and ${all.length - 10} more` : '');
/** The lines of a list that could not be used, as one problem at its path. */
const leftOut = (at, file, lines) => ({ at, message: `Left out of ${fileLabel(file)}: ${first10(lines.map(({ line, why }) => `line ${line} ${why}`), '; ')}.` });
const isMark = (v) => typeof v === 'boolean' || (Array.isArray(v) && v.every((id) => typeof id === 'string' && id.split('/').every((x) => ID_RE.test(x))));
/** A problem with an item or a part, with the paths of this update that it shows and its kind, which of its files are not there yet, and what to bind instead when that is the way out.
 *  `all`: the same problem of several parts of one `each`; `toFill`: `[{path, from}]`, the sources without content. */
function located(all, touched, now, placeAt, toFill) {
  const [{ takes, ...p }] = all;
  const name = itemOf(p.at); const r = now.get(name);
  if (!r) return p; // it is of a component
  const place = placeAt(name, p.at); let spec = r.item; const data = {};
  // Whatever the same node made: a new `bind` there is for all of it.
  eachPart(name, r.item, (ref, x) => { if (ref === p.at) spec = x; if (x.kind !== 'waiting' && r.places.get(ref)?.node === place.node) for (const [k, v] of Object.entries(x.data ?? {})) data[k] = Array.isArray(v) && Array.isArray(data[k]) ? [...data[k], ...v] : data[k] ?? v; });
  const binds = all.flatMap((o) => placeAt(name, o.at).binds); const paths = [...new Set(touched)].filter((t) => binds.some((b) => lies(t, b) || lies(b, t)));
  const more = all.length > 1 ? ` The same goes for ${all.length - 1} more of these parts.` : '';
  const files = toFill.filter(({ path: f }) => all.some((o) => placeAt(name, o.at).shows(f))).map(({ path: f, from }) => `"${f}", from ${from}`);
  const late = files.length ? ` Not there yet: ${first10(files, '; ')}.` : '';
  return { ...p, message: p.message + more + late + (takes && place.at === p.at ? wayOut(place, data, takes) : ''), ...(paths.length ? { path: first10(paths), ...(p.message.startsWith(noComponent(spec.kind)) ? {} : { kind: spec.kind ?? place.kind }) } : {}) };
}
/** One line per problem, with its place: the path that was written and what shows it, or the address. */
export const problemLine = ({ at, message, where, path: p, kind }) => {
  const shows = `${kind ? `${kind} ` : ''}"${at}"`;
  if (where) return `${where}: ${message}${at && !where.startsWith(at) ? ` (drawing ${shows}${p ? ` with ${p}` : ''})` : ''}`;
  return `${p ? `${p} (shown by ${shows})` : at}: ${message}`;
};
export const refused = (problems) => refusal('INVALID', `Nothing was changed. ${problems.length === 1 ? 'There is a problem' : `There are ${problems.length} problems`}:\n${problems.map((p) => `- ${problemLine(p)}${p.frame ? `\n${p.frame}` : ''}`).join('\n')}`, { problems: problems.map(({ frame: _, ...p }) => p) });
