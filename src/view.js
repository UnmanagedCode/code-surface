// The state of a surface as a page gets it.
import { NO_ASK } from './ask.js';
import { fileLabel } from './context.js';
import { storedId } from './files.js';
import { hash } from './items.js';
import { resolve } from './layout.js';
import { DECIDED } from './open.js';
import { fixedTexts } from './template.js';

export function createView({ store, updates, files, link, tracked, finished, open, older }) {
  const { allKeys, keysNow, entriesNow, planProblem, askAt, marked, needs } = open;
  function view(s) {
    const surface = store.read(s); const st = store.state(s); const t = tracked.get(s); const row = t?.row ?? null; const keys = allKeys(s);
    const done = finished(s); const plans = {};
    for (const [item, key] of Object.entries(st.plan?.items ?? {})) plans[item] = { toolUseId: st.plan.toolUseId, text: st.plan.text, onlyText: st.plan.onlyText, key, decided: !!st.plan.decided,
      problem: done ? DECIDED[st.plan.decided] ?? 'This plan was not decided here.' : t?.live || !row ? planProblem(st, keys, row, t?.ask, { toolUseId: st.plan.toolUseId, item }) : 'Connecting to the conductor.' };
    const problem = done ? null
      : !link.isOpen() ? 'Reconnecting to code-conductor.'
      : !t ? (st.openedAt ? 'Another surface is following this session.' : null)
      : !row ? `The conductor session of this surface is not running. To go on, ask a conductor to continue the surface "${s}".` : null;
    const { $ask: ask = NO_ASK.$ask, $answer: answer = NO_ASK.$answer } = store.meta(s).context;
    return {
      name: s, title: surface.title, session: surface.session, order: surface.order,
      items: Object.fromEntries(Object.entries(surface.items).map(([n, i]) => [n, shown(s, n, i, done)])),
      // When the conductor last sent anything, each entry, and each mark. Beside the items: in them it would draw an item again that is still the same.
      at: store.meta(s).at, sentAt: store.times(s), askedAt: Object.fromEntries(marked(s).map(({ ref, at }) => [ref, at])), needs: needs(s),
      // The AskUserQuestion, whether cc waits on it, and where it is shown: address → question ids.
      ask: { id: ask.id, questions: ask.questions, waits: !done && !!t && answer.waits, said: answer.said, at: askAt(s) },
      answered: st.answered ?? {}, plans, finished: done, proposals: store.proposals(s).map(proposalView), problem, css: updates.ready(s),
      sent: done ? null : st.sent ?? null, notice: st.notice ?? null,
    };
  }
  /** What a page draws of an item. `keys[name]` changes whenever it must be drawn again. */
  function shown(s, name, item, done) {
    const { kind, title, data, waiting } = item; const sources = sourcesOf(s, name); const old = done ? [] : oldOf(s, name);
    return { kind, title, data, keys: keysNow(s, name, item), entries: entriesNow(s, name, item), components: store.record(s, name).components, ...(waiting ? { waiting } : {}), ...(sources.length ? { sources } : {}), ...(old.length ? { older: old } : {}) };
  }
  /** The files of this item whose last content that worked it still holds, by their labels. */
  function oldOf(s, name) {
    const { shows } = store.made(s).get(name); const { sources } = store.meta(s);
    const still = (older.get(s) ?? []).filter(([path, stored]) => sources[path] && storedId(sources[path]) === stored && shows(path));
    return [...new Set(still.map(([path]) => fileLabel(sources[path].file)))];
  }
  /** The projects on other systems that this item's files come from: `[{project, system, at, unreachable}]`, with `at` of the file read longest ago. */
  function sourcesOf(s, name) {
    const { shows } = store.made(s).get(name); const out = new Map();
    for (const [path, { file }] of Object.entries(store.meta(s).sources)) {
      const is = shows(path) && files.status(file);
      if (!is) continue;
      const id = `${is.project}@${is.system}`; const had = out.get(id);
      out.set(id, { ...is, at: Math.min(had?.at ?? Infinity, is.at), unreachable: is.unreachable || !!had?.unreachable });
    }
    return [...out.values()];
  }
  /** What a template lays out is drawn as the parts of one page, but not an `ask`: with no question it draws nothing, and would leave a gap. */
  function proposalView(p) {
    const partOf = (n) => { const { item, waiting } = resolve(n, p.layout[n], { context: { ...p.context, ...NO_ASK }, sources: {} }); return { id: n, ...item, ...(waiting ? { kind: 'waiting', data: { for: waiting } } : {}) }; };
    const spec = p.type === 'component' ? p.example : { kind: 'page', data: { parts: Object.keys(p.layout).map(partOf).filter((x) => x.kind !== 'ask') } };
    const asks = (node) => node.kind === 'ask' || (node.parts ?? []).some(asks);
    return { id: p.id, hash: p.hash, type: p.type, name: p.name, description: p.description, guide: p.guide, ...(p.type === 'template' ? { fixed: fixedTexts(p.layout), asks: Object.values(p.layout).some(asks) } : {}), scope: p.project ? `the project ${p.project}` : 'all projects',
      parts: p.parts, drawn: spec && { kind: spec.kind, title: spec.title, data: spec.data ?? {}, keys: { [`proposal:${p.id}`]: hash([p.hash]) }, entries: {}, components: p.components } };
  }
  return view;
}
