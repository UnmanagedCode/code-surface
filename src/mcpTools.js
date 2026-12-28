// The tools a conductor session calls. Each answers `{structured, text}`; refusals carry a code.
import fs from 'node:fs';
import { componentOf, isBuiltIn, NAME_RE } from '../shared/names.js';
import { NO_ASK } from './ask.js';
import { CHANGES } from './blocks.js';
import { at as contextAt, fileLabel, lies, isObject, outline as outlineOf, stepsOf } from './context.js';
import { unfilled } from './layout.js';
import { formOf, idLists, isOwn, keyedEntries } from './template.js';
import { problemLine } from './updates.js';
import { refusal } from './refusals.js';

/** Tool → the names of its fields, as the manifest gives them to agents. */
const FIELDS = Object.fromEntries(JSON.parse(fs.readFileSync(new URL('../conductor.plugin.json', import.meta.url), 'utf8')).mcp.tools.map((t) => [t.name, Object.keys(t.inputSchema.properties)]));
/** Refuses fields that a tool does not have: what they hold would be lost without a word. */
function checkFields(tool, a) {
  const unknown = Object.keys(a).filter((k) => !FIELDS[tool].includes(k)); const list = (names) => names.map((k) => `"${k}"`).join(', ');
  if (unknown.length) throw refusal('INVALID', `Nothing was done. ${tool} has no field ${list(unknown)}. It has ${list(FIELDS[tool])}.${tool === 'update_surface' && unknown.includes('context') ? ' Data goes into the context with "set".' : ''}`);
}

/** An address that cc turns into its own, of a surface or of the list. */
const linkOf = (s) => `http://cc.internal/#plugin/code-surface/${s ? `?s=${s}` : ''}`;

export function createTools({ store, surfaces, updates, library, pages }) {
  /** The caller's session, which must be a top-level conductor. */
  async function conductor(caller) {
    const sid = caller?.sessionId;
    const row = sid ? await surfaces.session(sid) : null;
    if (!row) throw refusal('NOT_CONDUCTOR', 'Only a running conductor session can work with a surface.');
    if (row.conducted) throw refusal('NOT_CONDUCTOR', 'A worker cannot use a surface: report to your conductor, which can name the files you write on its surface.');
    return sid;
  }
  function named(name) {
    if (!NAME_RE.test(name)) throw refusal('INVALID', `"${name}" is no surface name: use lower-case letters, digits and dashes.`);
    if (store.has(name) && !store.exists(name)) throw refusal('INVALID', `The surface "${name}" cannot be read: its files are damaged. Choose another name.`);
    return store.exists(name);
  }
  /** What stands on the surface without data yet, such as `work (board)`, with the files that it is to come from. `example`: the data of a template
   *  that was just named: each of its names with nothing in the context, and that no file fills as a whole, is told once, with its form, where something shows it. */
  function noData(s, example = {}, layout = {}) {
    const { context, sources } = store.meta(s); const made = [...store.made(s)]; const called = (at, kind) => (kind ? `${at} (${kind})` : at);
    const empty = unfilled(context, sources); const from = (p) => `from ${fileLabel(sources[p].file)}`; const told = new Set();
    const open = new Set(Object.keys(example).filter((n) => !Object.hasOwn(context, n) && !Object.hasOwn(sources, n))); const lists = idLists(example); const keyed = keyedEntries(layout, example, library.keyedOf);
    const takes = (names) => ` takes "set": {${names.map((n) => `"${n}": ${formOf([example[n]], lists, false, keyed)}`).join(', ')}}`;
    // What waits for `$ask` or `$answer` alone is no data to set.
    const waits = made.flatMap(([, r]) => r.waits.filter(({ paths }) => !paths.every(isOwn)).map(({ at, kind, paths }) => {
      const files = empty.filter((f) => paths.some((p) => lies(p, f) || lies(f, p))); files.forEach((f) => told.add(f));
      const names = [...open].filter((n) => paths.some((p) => lies(p, n))); names.forEach((n) => open.delete(n));
      return `${[called(at, kind), ...files.map(from)].join(', ')}${names.length ? takes(names) : ''}`;
    }));
    // What is drawn without it: the innermost item or part that would show it.
    const without = (f, r) => { const all = [...r.places].filter(([, p]) => p.shows(f)); return all.filter(([ref]) => !all.some(([o]) => o !== ref && lies(o, ref))); };
    const rest = [...open].flatMap((n) => made.flatMap(([, r]) => without(n, r)).slice(0, 1).map(([ref, { kind }]) => `${called(ref, kind)}${takes([n])}`));
    return [...waits, ...empty.filter((f) => !told.has(f)).flatMap((f) => made.flatMap(([, r]) => without(f, r)).map(([ref, { kind }]) => `${called(ref, kind)}: ${f}, ${from(f)}`)), ...rest];
  }
  /** What the user sent and the conductor has not written, each with the path of the entry that it belongs to. */
  const unwritten = (s) => Object.entries(surfaces.unwritten(s)).map(([ref, { label, value, path }]) => ({ ref, label, value, path }));
  /** What the items with a built-in kind that a call adds take, by name in the context, from the examples of their kinds. */
  function examplesOf(layout) {
    const out = {}; const isName = (path) => typeof path === 'string' && stepsOf(path)?.length === 1;
    for (const { kind, bind } of Object.values(layout)) {
      const data = kind && isBuiltIn(componentOf(kind)) ? structuredClone(library.find('component', componentOf(kind), null)?.example) : null; // a copy for each node: its form goes by its own binding
      if (!data) continue;
      const { parts: _, ...own } = data;
      if (isName(bind)) out[bind] = own;
      else if (isObject(bind)) for (const [key, path] of Object.entries(bind)) if (isName(path) && Object.hasOwn(own, key)) out[path] = own[key];
    }
    return out;
  }
  /** `items` and `stands` of `startFrom`, in one line. */
  const putUp = ({ items, stands }) => [items.join(', ') || 'none', ...Object.entries(stands).map(([of, by]) => `"${by}" stands for its "${of}"`)].join('; ');
  /** `template`: the one that this call named; `started`: what `apply` says of it; `layout`: that of the call. */
  const report = (s, notes = [], template = null, started = null, layout = {}) => {
    const problems = [...notes, ...surfaces.takeProblems(s)].map(problemLine);
    const outcomes = library.takeOutcomes(s);
    // What the call laid out beside the template's items, and the template's.
    const added = Object.fromEntries(Object.entries(layout).filter(([n, node]) => node && !Object.hasOwn(template?.layout ?? {}, n)));
    const example = template ? { ...examplesOf(added), ...template.context } : {};
    return { surface: s, link: linkOf(s), state: surfaces.finished(s) ? 'finished' : 'active', page: pages.isOpen(s) ? 'open' : 'closed', problems, no_data: noData(s, example, { ...added, ...template?.layout }), unwritten: unwritten(s), library: outcomes, ...(template ? { template_items: putUp(started), guide: template.guide } : {}) };
  };
  const text = (r) => [`Surface "${r.surface}" (${r.state}, page ${r.page}): ${r.link}`, ...(r.template_items ? [`The template's items, in order: ${r.template_items}`] : []), ...r.problems.map((p) => `Problem: ${p}`), ...r.no_data.map((n) => `Without data yet: ${n}`),
    ...r.unwritten.map((u) => `Sent by the user and not written yet: ${u.label} (${u.ref}): ${u.value}${u.path ? `, for a field of ${u.path}` : ''}`), ...r.library.map((l) => `Library: ${l}`), ...(r.guide ? [`The template's guide:\n${r.guide}`] : [])].join('\n');

  const tools = {
    async update_surface(a, caller) {
      const sid = await conductor(caller);
      const active = surfaces.activeOf(sid);
      const s = a.surface ?? active;
      if (!s) {
        const done = store.list().findLast((n) => store.meta(n).session === sid && surfaces.finished(n));
        throw done ? refusal('FINISHED', `The surface "${done}" is finished. The user can reopen it in the list of surfaces: ${linkOf()}`)
          : refusal('NO_SURFACE', 'This session has no active surface. Name one in "surface", with a "title" to create it.');
      }
      const exists = named(s);
      const { session } = exists ? store.meta(s) : {};
      if (active && active !== s) throw refusal('HAS_SURFACE', `This session is working on the surface "${active}", and has one active surface at a time. Go on there. Once the user says that its job is done, finish it with finished: true.`, { surface: active });
      if (exists && session === sid && surfaces.finished(s)) throw refusal('FINISHED', `The surface "${s}" is finished. The user can reopen it in the list of surfaces: ${linkOf()}`);
      if (exists && session !== sid && surfaces.isLive(session) && !surfaces.finished(s)) throw refusal('OTHER_SESSION', `Another running session works on the surface "${s}".`, { session });
      if (!exists && !a.title?.trim()) throw refusal('NO_SURFACE', `There is no surface "${s}". Give a "title" to create it.`);
      if (a.project !== undefined) await library.checkProject(a.project);
      const template = a.template === undefined ? null : library.find('template', a.template, a.project ?? (exists ? store.meta(s).project : null));
      if (a.template !== undefined && !template) throw refusal('INVALID', `There is no template "${a.template}". search_library lists those there are.`);
      const changes = [...CHANGES, 'components', 'template', 'project'].some((k) => a[k] !== undefined);
      if (exists && session === sid && !changes && !a.no_change && !a.finished) throw refusal('INVALID', 'This call changes nothing. Send what changed, or no_change: true.');
      const place = await surfaces.place(sid);
      const now = exists && session === sid ? null : await surfaces.look(sid);
      return surfaces.locked(s, async () => {
        const fresh = !store.exists(s);
        if (fresh) store.create(s, { title: a.title, session: sid, project: a.project ?? null });
        let notes = []; let broken = []; let started;
        const mine = exists && session === sid ? await surfaces.catchUp(s, sid) : null; // the call works on the surface with the plans in it
        const could = mine && changes && !a.finished ? mine.approvable() : [];
        try {
          if (changes) ({ notes, broken, started } = await updates.apply(s, a, template));
        } catch (e) { if (fresh) store.remove(s); throw e; }
        if (could.length) {
          const can = mine.approvable();
          notes.push(...could.filter((ref) => !can.includes(ref)).map((at) => ({ at, message: 'This changed the plan that waits for the user\'s approval, so Approve is now off. Call ExitPlanMode again, with a ```surface block in the plan: a `set` of only what changed is enough.' })));
        }
        if (session !== sid) {
          store.save(s, { session: sid, at: Math.max(Date.now(), store.meta(s).at + 1), context: { ...store.meta(s).context, ...NO_ASK } }); // the question of the session before
          if (!fresh) surfaces.update(s, (st) => { for (const k of ['sent', 'notice', 'finishedFor', 'toldVersions']) delete st[k]; });
          if (now) await surfaces.begin(s, now); // a plan that waits goes on top: this call made the surface it is for
        }
        surfaces.tell(s, broken);
        surfaces.spoke(s, place);
        if (a.finished) await surfaces.setFinished(s, true);
        else if (session !== sid) await surfaces.refresh();
        const r = report(s, notes, template, started, a.layout);
        return { structured: r, text: text(r) };
      });
    },
    async read_surface(a, caller) {
      const sid = await conductor(caller);
      const s = a.surface ?? surfaces.activeOf(sid);
      if (!s) throw refusal('NO_SURFACE', `This session has no active surface. ${store.list().length ? `There are: ${store.list().join(', ')}.` : 'There are none yet.'}`);
      if (!named(s)) throw refusal('NO_SURFACE', `There is no surface "${s}".`);
      if (store.meta(s).session === sid && !surfaces.finished(s)) await surfaces.locked(s, () => surfaces.catchUp(s, sid));
      const meta = store.meta(s); const view = surfaces.view(s); const shown = store.read(s);
      const missing = (a.components ?? []).filter((n) => !meta.components[n]);
      if (missing.length) throw refusal('INVALID', `The surface has no component ${missing.map((n) => `"${n}"`).join(', ')}.`);
      const pieces = Object.fromEntries((a.context ?? []).map((p) => { const steps = stepsOf(p, []); return [p, steps && contextAt(meta.context, steps)]; }));
      const nowhere = Object.keys(pieces).filter((p) => !stepsOf(p, []) || pieces[p] === undefined);
      if (nowhere.length) throw refusal('INVALID', nowhere.map((p) => `${p}: There is nothing at this path.`).join('\n'));
      const outline = {
        ...report(s), title: meta.title, session: meta.session, project: meta.project, template: meta.template,
        order: shown.order.map((n) => ({ name: n, kind: shown.items[n].kind ?? '', title: shown.items[n].title ?? '' })), components: Object.keys(meta.components),
        layout: Object.fromEntries(Object.entries(meta.layout).map(([n, { node }]) => [n, JSON.stringify(node)])), context: outlineOf(meta.context, meta.sources),
        needs_you: surfaces.markedOpen(s),
        questions: surfaces.questions(s).map(({ ref, said }) => ({ ref, answer: said ?? '' })),
        plan: Object.entries(view.plans).map(([ref, p]) => ({ ref, open: !p.problem })), proposals: store.proposals(s).map((p) => `${p.type} ${p.name}`),
      };
      const full = { context: Object.fromEntries(Object.entries(pieces).map(([p, v]) => [p, JSON.stringify(v)])), components: Object.fromEntries((a.components ?? []).map((n) => [n, store.componentSource(s, n, meta.components[n])])) };
      const lines = [text(outline), `Title: ${meta.title}`, ...(meta.template ? [`Template: ${meta.template}`] : []),
        `Items in order: ${outline.order.map((i) => (i.kind ? `${i.name} (${i.kind})` : i.name)).join(', ') || 'none'}`,
        ...(outline.components.length ? [`Components: ${outline.components.join(', ')}`] : []),
        ...Object.entries(outline.layout).map(([n, v]) => `Layout ${n}: ${v}`), ...outline.context.map((c) => `Context ${c.path}: ${c.holds}${c.source ? `, from ${c.source}` : ''}`),
        ...(outline.needs_you.length ? [`Marked with needs_you and still waiting for the user: ${outline.needs_you.join(', ')}`] : []),
        ...outline.questions.map((q) => `Question ${q.ref}: ${q.answer || 'open'}`), ...outline.plan.map((p) => `Plan ${p.ref}: ${p.open ? 'waiting for the user' : 'not open'}`),
        ...outline.proposals.map((p) => `Offered for the library: ${p}`),
        ...Object.entries(full.context).map(([n, v]) => `\nContext ${n}:\n${v}`), ...Object.entries(full.components).map(([n, v]) => `\nComponent ${n}:\n${v}`)];
      return { structured: { ...outline, full }, text: lines.join('\n') };
    },
    async search_library(a, caller) { await conductor(caller); return library.search(a, surfaces.activeOf(caller.sessionId)); },
    async propose_save(a, caller) {
      const sid = await conductor(caller);
      const s = surfaces.activeOf(sid);
      if (!s) throw refusal('NO_SURFACE', 'This session has no active surface to show the proposal on.');
      return surfaces.locked(s, async () => { await surfaces.catchUp(s, sid); const r = await library.propose(s, a); surfaces.changed(s); return r; });
    },
  };
  return Object.fromEntries(Object.entries(tools).map(([name, run]) => [name, async (a, caller) => { checkFields(name, a); return run(a, caller); }]));
}
