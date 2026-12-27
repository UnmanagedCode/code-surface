// The tools a conductor session calls. Each answers `{structured, text}`; refusals carry a code.
import { NAME_RE } from '../shared/names.js';
import { CHANGES } from './blocks.js';
import { at as contextAt, outline as outlineOf, stepsOf } from './context.js';
import { problemLine } from './updates.js';
import { refusal } from './refusals.js';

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
  /** What stands on the surface without data yet, such as `work (board)`. */
  const waitingOn = (s) => [...store.made(s).values()].flatMap((r) => r.waits.map(({ at, kind }) => (kind ? `${at} (${kind})` : at)));
  const report = (s, notes = []) => {
    const problems = [...notes, ...surfaces.takeProblems(s)].map(problemLine);
    const outcomes = library.takeOutcomes(s);
    return { surface: s, link: linkOf(s), state: surfaces.finished(s) ? 'finished' : 'active', page: pages.isOpen(s) ? 'open' : 'closed', problems, waiting: waitingOn(s), library: outcomes };
  };
  const text = (r) => [`Surface "${r.surface}" (${r.state}, page ${r.page}): ${r.link}`, ...r.problems.map((p) => `Problem: ${p}`), ...(r.waiting.length ? [`Waiting for data: ${r.waiting.join(', ')}`] : []), ...r.library.map((l) => `Library: ${l}`)].join('\n');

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
      if (active && active !== s) throw refusal('HAS_SURFACE', `This session is working on the surface "${active}". Finish it first, with finished: true.`, { surface: active });
      if (exists && session === sid && surfaces.finished(s)) throw refusal('FINISHED', `The surface "${s}" is finished. The user can reopen it in the list of surfaces: ${linkOf()}`);
      if (exists && session !== sid && surfaces.isLive(session) && !surfaces.finished(s)) throw refusal('OTHER_SESSION', `Another running session works on the surface "${s}".`, { session });
      if (!exists && !a.title?.trim()) throw refusal('NO_SURFACE', `There is no surface "${s}". Give a "title" to create it.`);
      if (a.project !== undefined) await library.checkProject(a.project);
      if (a.template !== undefined && !library.find('template', a.template, a.project ?? (exists ? store.meta(s).project : null))) throw refusal('INVALID', `There is no template "${a.template}".`);
      const changes = [...CHANGES, 'components', 'template', 'project'].some((k) => a[k] !== undefined);
      if (exists && session === sid && !changes && !a.no_change && !a.finished) throw refusal('INVALID', 'This call changes nothing. Send what changed, or no_change: true.');
      const place = await surfaces.place(sid);
      return surfaces.locked(s, async () => {
        const fresh = !store.exists(s);
        if (fresh) store.create(s, { title: a.title, session: sid, project: a.project ?? null });
        let notes = []; let broken = [];
        try {
          if (changes) ({ notes, broken } = await updates.apply(s, { ...a, ...(a.template && !a.order && !store.meta(s).order.length ? { templateOrder: library.find('template', a.template, a.project ?? store.meta(s).project).order } : {}) }));
        } catch (e) { if (fresh) store.remove(s); throw e; }
        if (session !== sid) {
          store.save(s, { session: sid, at: Math.max(Date.now(), store.meta(s).at + 1) });
          if (!fresh) surfaces.update(s, (st) => { for (const k of ['sent', 'notice', 'finishedFor', 'toldVersions']) delete st[k]; });
        }
        surfaces.tell(s, broken);
        surfaces.spoke(s, place);
        if (a.finished) await surfaces.setFinished(s, true);
        else if (session !== sid) await surfaces.refresh();
        const r = report(s, notes);
        return { structured: r, text: text(r) };
      });
    },
    async read_surface(a, caller) {
      const sid = await conductor(caller);
      const s = a.surface ?? surfaces.activeOf(sid);
      if (!s) throw refusal('NO_SURFACE', `This session has no active surface. ${store.list().length ? `There are: ${store.list().join(', ')}.` : 'There are none yet.'}`);
      if (!named(s)) throw refusal('NO_SURFACE', `There is no surface "${s}".`);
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
        unwritten: Object.entries(surfaces.unwritten(s)).map(([ref, { label, value }]) => ({ ref, label, value })),
        questions: surfaces.questions(s).map(({ ref, said }) => ({ ref, answer: said ?? '' })),
        plan: Object.entries(view.plans).map(([ref, p]) => ({ ref, open: !p.problem })), proposals: store.proposals(s).map((p) => `${p.type} ${p.name}`),
      };
      const full = { context: Object.fromEntries(Object.entries(pieces).map(([p, v]) => [p, JSON.stringify(v)])), components: Object.fromEntries((a.components ?? []).map((n) => [n, store.componentSource(s, n, meta.components[n])])) };
      const lines = [text(outline), `Title: ${meta.title}`, ...(meta.template ? [`Template: ${meta.template}`] : []),
        `Items in order: ${outline.order.map((i) => (i.kind ? `${i.name} (${i.kind})` : i.name)).join(', ') || 'none'}`,
        ...(outline.components.length ? [`Components: ${outline.components.join(', ')}`] : []),
        ...Object.entries(outline.layout).map(([n, v]) => `Layout ${n}: ${v}`), ...outline.context.map((c) => `Context ${c.path}: ${c.holds}${c.source ? `, from ${c.source}` : ''}`),
        ...outline.unwritten.map((u) => `Sent by the user and not written yet: ${u.label} (${u.ref}): ${u.value}`),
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
      return surfaces.locked(s, async () => { const r = await library.propose(s, a); surfaces.changed(s); return r; });
    },
  };
  return tools;
}
