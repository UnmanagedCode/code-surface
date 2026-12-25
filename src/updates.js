// Applies a change to a surface: all of it or none, and only after the workshop has drawn what it touches.
import fs from 'node:fs';
import path from 'node:path';
import { COMPONENT_RE, componentOf, isBuiltIn, NAME_RE, taken, usesOf } from '../shared/names.js';
import { componentsIn, eachPart, formProblems, hash, plansOf } from './items.js';
import { refsOf } from './files.js';
import { refusal } from './refusals.js';

const NO_LIBRARY = { component: () => null };
const NO_FILES = { read: async () => null, live: () => null, adopt() {} };

export function createUpdates({ store, workshop, cacheDir, files = NO_FILES, library = NO_LIBRARY }) {
  const cached = (name, version, ext) => fs.existsSync(path.join(cacheDir, `${name}.${version}.${ext}`));

  /** The versions that draw this item: of each component its kinds name, and of those that these use. */
  function versionsOf(spec, components, sourceOf) {
    const out = {};
    const add = (name) => { if (out[name] || !components[name]) return; out[name] = components[name]; usesOf(sourceOf(name) ?? '').forEach(add); };
    componentsIn(spec).forEach(add);
    return out;
  }
  /** Whether only a browser can show that this works: it runs an agent's effects, or mermaid. */
  const needsBrowser = (spec, versions) => { let v = Object.keys(versions).length > 0; eachPart('', spec, (_, p) => { if (p.kind === 'diagram') v = true; }); return v; };

  /**
   * `change`: `{title, items, order, components, template}`, as in the tool; `remove` lists items as in a plan block.
   * `endedAt`: when the turn ended that a change seen late belongs to; what is newer than that stays.
   * `lenient`: a field that a built-in kind does not know is told in `notes`, not refused.
   * Resolves to `{written, removed, plans, notes}`: `plans` is address → stamp, `notes` are problems that did not stop it.
   */
  async function apply(s, change, { endedAt = null, lenient = false } = {}) {
    const problems = []; const notes = [];
    const meta = store.meta(s);
    const keep = (name) => store.isNewer(s, name, endedAt);
    const wanted = Object.entries({ ...Object.fromEntries((change.remove ?? []).map((n) => [n, null])), ...change.items });
    for (const [name] of wanted) if (!NAME_RE.test(name)) problems.push({ at: name, message: 'An item name is lower-case letters, digits and dashes.' });
    const items = wanted.filter(([name]) => !keep(name));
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
      else if (taken(name, others)) problems.push({ at: `${name}.tsx`, message: `The name is taken by the component ${taken(name, others)}. Choose another.` });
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
      if (specs.has(name) || JSON.stringify(old?.components ?? {}) !== JSON.stringify(versions)) redraw.push({ name, item: v, spec, versions, waiting: !!filledOf(name, v)?.waiting });
    }
    const build = {};
    for (const name of new Set([...sources.keys(), ...redraw.flatMap((r) => Object.keys(r.versions))])) if (components[name]) build[name] = { hash: components[name], source: sourceOf(name) };
    const draw = redraw.filter((r) => !r.waiting);
    const { hung = [] } = store.state(s);
    const stopped = draw.filter((r) => hung.includes(hash([r.item, r.versions])));
    if (stopped.length) {
      // Refused once: the browser may have been stopped for another reason, which nothing here can tell from a loop.
      const again = stopped.map((r) => hash([r.item, r.versions]));
      store.saveState(s, { ...store.state(s), hung: hung.filter((h) => !again.includes(h)) });
      for (const r of stopped) problems.push({ at: r.name, message: 'This exact version did not finish drawing in the user\'s browser. Look for a loop that never ends. If there is none, send it again and it gets another try.' });
    }
    if (problems.length) throw refused(problems);
    if (draw.length || Object.keys(build).length) {
      const tried = await workshop.tryOut({ components: build, known: Object.keys(components), items: draw.map((r) => ({ address: r.name, spec: r.spec, versions: r.versions, lenient: lenient || isWorkers(r.item) })) });
      problems.push(...tried.problems);
      notes.push(...tried.notes.filter((n) => specs.has(n.at.split('/')[0])));
    }
    if (problems.length) throw refused(problems);

    // ── Write ──
    const at = endedAt || Date.now(); const before = store.read(s).order;
    for (const [name, source] of sources) if (components[name]) store.putComponent(s, name, components[name], source);
    for (const { name, item, spec, versions } of redraw) {
      const old = store.record(s, name);
      const good = old && !old.unconfirmed ? { item: old.item, components: old.components, at: old.at } : old?.last;
      const check = needsBrowser(spec, versions) ? { unconfirmed: hash([item, versions, at, Math.random()]), ...(good ? { last: good } : {}) } : {};
      if (!specs.has(name) && old?.item !== item) continue; // it fell back to an earlier version meanwhile
      if (contents.has(name)) files.adopt(s, name, item, contents.get(name));
      if (specs.has(name)) store.putItem(s, name, { item, components: versions, ...check }, { at });
      else store.putRecord(s, name, { format: old.format, at: old.at, own: old.own, item, components: versions, ...check });
    }
    for (const name of removed) store.removeItem(s, name, at);
    const patch = {};
    // In the order sent: after the items that are there, and after the template's, which keep their places until they come.
    const dated = endedAt === null || meta.at <= endedAt + 1; // the title and order it was sent with are not replaced by older ones
    const order = (dated && (change.order ?? change.templateOrder)) || meta.order.filter((n) => !removed.includes(n));
    const all = [...new Set([...order, ...before.filter((n) => !removed.includes(n)), ...written.map(([n]) => n)])];
    if (dated && change.order) patch.order = all;
    else if (JSON.stringify(all) !== JSON.stringify(meta.order)) store.patchMeta(s, { order: all });
    if (typeof change.title === 'string') patch.title = change.title;
    if (JSON.stringify(components) !== JSON.stringify(meta.components)) patch.components = components;
    for (const k of ['template', 'project', 'session']) if (change[k] !== undefined) patch[k] = change[k];
    if (Object.keys(patch).length && dated) store.patchMeta(s, patch, { own: 'title' in patch || !!change.order || 'components' in patch, at });
    store.dropUnused(s);
    await prepare(s);
    const shown = store.read(s).items;
    const plans = Object.fromEntries(written.flatMap(([n]) => (shown[n] ? plansOf(n, shown[n]).map((ref) => [ref, shown[n].stamp]) : [])));
    return { written: written.map(([n]) => n), removed, plans, notes, unconfirmed: redraw.map((r) => store.record(s, r.name)?.unconfirmed).filter(Boolean) };
  }

  /** The page's stylesheet file for the components in use, or null when there are none. */
  function sheetOf(s) {
    const inUse = store.versionsInUse(s).map((e) => e.join('.')).sort();
    return inUse.length ? `page-${hash(inUse)}.css` : null;
  }
  /** Makes what the page needs of this surface, if the cache does not hold it. */
  async function prepare(s) {
    const missing = store.versionsInUse(s).filter(([n, v]) => !cached(n, v, 'js'));
    while (missing.length) {
      const now = new Map();
      for (const e of [...missing]) if (!now.has(e[0])) { now.set(e[0], e[1]); missing.splice(missing.indexOf(e), 1); }
      const components = Object.fromEntries([...now].map(([n, v]) => [n, { hash: v, source: store.componentSource(s, n, v) ?? '' }]));
      await workshop.tryOut({ components, known: store.versionsInUse(s).map(([n]) => n) });
    }
    const sheet = sheetOf(s);
    if (sheet && !fs.existsSync(path.join(cacheDir, sheet))) await workshop.styles({ file: sheet, sources: store.versionsInUse(s).map(([n, v]) => store.componentSource(s, n, v) ?? '') });
  }
  return { apply, prepare, sheetOf, versionsOf, needsBrowser, ready: (s) => { const f = sheetOf(s); return f && fs.existsSync(path.join(cacheDir, f)) ? f : null; } };
}

/** Whether a file holds this item, or a part of it, as a whole. Its writer never sees a refusal, so what it says too much is told. */
export const isWorkers = (item) => refsOf(item).some((r) => !r.key);

/** One line per problem, with its place. */
export const problemLine = (p) => `${p.where ?? p.at}: ${p.message}${p.where && p.at && !p.where.startsWith(p.at) ? ` (drawing "${p.at}")` : ''}`;
export const refused = (problems) => refusal('INVALID', `Nothing was changed. ${problems.length === 1 ? 'There is a problem' : `There are ${problems.length} problems`}:\n${problems.map((p) => `- ${problemLine(p)}${p.frame ? `\n${p.frame}` : ''}`).join('\n')}`, { problems: problems.map(({ at, message, where }) => ({ at, message, ...(where ? { where } : {}) })) });
