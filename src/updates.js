// Applies a change to a surface: all of it or none, and only after the workshop has drawn what it touches.
import fs from 'node:fs';
import path from 'node:path';
import { COMPONENT_RE, isBuiltIn, NAME_RE, taken } from '../shared/names.js';
import { background } from './background.js';
import { componentsIn, formProblems, hash, plansOf } from './items.js';
import { refusal } from './refusals.js';
import { usesOf } from './workshop/compile.js';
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
   * `change`: `{title, items, order, components, template}`, as in the tool; `remove` lists items as in a plan block.
   * `at`: when the conductor sent it.
   * Resolves to `{plans, notes, broken}`: the addresses of the plans in it, problems that did not stop it, and those of `prepare`.
   */
  async function apply(s, change, { at = Date.now() } = {}) {
    const problems = []; const notes = [];
    const meta = store.meta(s);
    const items = Object.entries({ ...Object.fromEntries((change.remove ?? []).map((n) => [n, null])), ...change.items });
    for (const [name] of items) if (!NAME_RE.test(name)) problems.push({ at: name, message: 'An item name is lower-case letters, digits and dashes.' });
    const removed = items.filter(([, v]) => v === null).map(([n]) => n);
    const written = items.filter(([, v]) => v !== null);
    for (const [name, v] of written) problems.push(...formProblems(name, v));
    if (change.order !== undefined && !(Array.isArray(change.order) && change.order.every((n) => typeof n === 'string'))) problems.push({ at: 'order', message: '"order" must be a list of item names.' });
    else for (const n of change.order ?? []) if (change.items?.[n] === null || (!change.items?.[n] && (!store.record(s, n) || removed.includes(n)))) problems.push({ at: 'order', message: `There is no item "${n}".` });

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
    const sourceOf = (name) => sources.get(name) ?? (components[name] ? store.componentSource(s, name, components[name]) : null);
    const fetchFor = (name) => {
      if (components[name] || isBuiltIn(name) || change.components?.[name] === null) return;
      const found = library.component(name, change.project ?? meta.project, change.template ?? meta.template);
      if (!found) return;
      // What it uses comes along; a component the surface has of that name stays.
      const take = (n) => { if (components[n] || !found[n]) return; sources.set(n, found[n]); components[n] = hash(found[n]); usesOf(found[n]).forEach((m) => { take(m); fetchFor(m); }); };
      take(name);
    };
    for (const source of [...sources.values()]) usesOf(source).forEach(fetchFor);
    if (problems.length) throw refused(problems);

    // ── What to draw: every item written, and every item that a changed component draws ──
    const specs = new Map();
    for (const [name, v] of written) specs.set(name, v);
    const contents = new Map();
    for (const [name, v] of specs) {
      const filled = await files.read(s, name, v);
      if (!filled) continue;
      contents.set(name, filled);
      problems.push(...filled.problems.map((message) => ({ at: name, message })));
      if (filled.waiting) notes.push({ at: name, message: `${filled.waiting} The page shows that it is waiting for this file.` });
    }
    const filledOf = (name, v) => contents.get(name) ?? files.live(s, name, v);
    const shownSpec = (name, v) => filledOf(name, v)?.item ?? v;
    for (const [name, v] of specs) componentsIn(shownSpec(name, v)).forEach(fetchFor);
    const next = new Map([...store.records(s)].filter(([n]) => !removed.includes(n)).map(([n, r]) => [n, r.item]));
    for (const [n, v] of specs) next.set(n, v);
    const redraw = [];
    for (const [name, v] of next) {
      const spec = shownSpec(name, v);
      const versions = versionsOf(spec, components, sourceOf);
      const old = store.record(s, name);
      const gone = Object.keys(old?.components ?? {}).filter((n) => !components[n]);
      if (gone.length && !specs.has(name)) problems.push({ at: `${gone[0]}.tsx`, message: `The item "${name}" still uses this component.` });
      // What its file holds is not known now: the follower sees to its components once it is.
      if (!specs.has(name) && filledOf(name, v)?.waiting) continue;
      if (specs.has(name) || JSON.stringify(old?.components ?? {}) !== JSON.stringify(versions)) redraw.push({ name, item: v, spec, versions, waiting: !!filledOf(name, v)?.waiting });
    }
    const build = toBuild(Object.fromEntries([...sources.keys(), ...redraw.flatMap((r) => Object.keys(r.versions))].filter((n) => components[n]).map((n) => [n, components[n]])), sourceOf);
    const draw = redraw.filter((r) => !r.waiting);
    if (problems.length) throw refused(problems);
    if (draw.length || Object.keys(build).length) {
      const tried = await workshop.tryOut({ components: build, known: Object.keys(components), items: draw.map((r) => ({ address: r.name, spec: r.spec, versions: r.versions, lenient: !!filledOf(r.name, r.item)?.whole })) });
      problems.push(...tried.problems);
    }
    if (problems.length) throw refused(problems);

    // ── Write ──
    const before = store.read(s).order;
    for (const [name, source] of sources) if (components[name]) store.putComponent(s, name, components[name], source);
    for (const { name, item, versions } of redraw) {
      if (contents.has(name)) files.adopt(s, name, item, contents.get(name));
      const { at: was, failed } = store.record(s, name) ?? {};
      store.putRecord(s, name, { at: specs.has(name) ? at : was, item, components: versions, ...(failed ? { failed } : {}) });
    }
    for (const name of removed) store.removeItem(s, name);
    // In the order sent: after the items that are there, and after the template's, which keep their places until they come.
    const first = change.order ?? change.templateOrder ?? meta.order.filter((n) => !removed.includes(n));
    const patch = { components, order: [...new Set([...first, ...before.filter((n) => !removed.includes(n)), ...written.map(([n]) => n)])] };
    for (const k of ['title', 'template', 'project']) if (change[k] !== undefined) patch[k] = change[k];
    store.patchMeta(s, patch);
    void background(`clearing old components of ${s}`, () => store.dropUnused(s)); // the update holds without it
    const broken = await prepare(s);
    const shown = store.read(s).items;
    return { plans: written.flatMap(([n]) => plansOf(n, shown[n])), notes, broken };
  }

  /** Whether the spec names a kind that the library has and the surface does not have yet. */
  function lacks(s, spec) {
    const { components, project, template } = store.meta(s);
    return componentsIn(spec).some((n) => !components[n] && !isBuiltIn(n) && !!library.component(n, project, template));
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
  return { apply, lacks, prepare, sheetOf, versionsOf, ready: (s) => { const f = sheetOf(s); return f && fs.existsSync(path.join(cacheDir, f)) ? f : null; } };
}

/** One line per problem, with its place. */
export const problemLine = (p) => `${p.where ?? p.at}: ${p.message}${p.where && p.at && !p.where.startsWith(p.at) ? ` (drawing "${p.at}")` : ''}`;
export const refused = (problems) => refusal('INVALID', `Nothing was changed. ${problems.length === 1 ? 'There is a problem' : `There are ${problems.length} problems`}:\n${problems.map((p) => `- ${problemLine(p)}${p.frame ? `\n${p.frame}` : ''}`).join('\n')}`, { problems: problems.map(({ at, message, where }) => ({ at, message, ...(where ? { where } : {}) })) });
