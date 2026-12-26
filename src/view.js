// The state of a surface as a page gets it.
import { hash } from './items.js';
import { DECIDED } from './open.js';

export function createView({ store, updates, link, tracked, finished, open }) {
  const { allKeys, keysNow, entriesNow, planProblem, needs } = open;
  function view(s) {
    const surface = store.read(s); const st = store.state(s); const t = tracked.get(s); const row = t?.row ?? null; const keys = allKeys(s);
    const done = finished(s); const plans = {};
    for (const [item, key] of Object.entries(st.plan?.items ?? {})) plans[item] = { toolUseId: st.plan.toolUseId, text: st.plan.text, onlyText: st.plan.onlyText, key, decided: !!st.plan.decided,
      problem: done ? DECIDED[st.plan.decided] ?? 'This plan was not decided here.' : t?.live || !row ? planProblem(st, keys, row, t?.ask, { toolUseId: st.plan.toolUseId, item }) : 'Connecting to the conductor.' };
    const problem = done ? null
      : !link.isOpen() ? 'Reconnecting to code-conductor.'
      : !t ? (st.openedAt ? 'Another surface is following this session.' : null)
      : !row ? `The conductor session of this surface is not running. To go on, ask a conductor to continue the surface "${s}".` : null;
    return {
      name: s, title: surface.title, session: surface.session, order: surface.order,
      items: Object.fromEntries(Object.entries(surface.items).map(([n, i]) => [n, shown(s, n, i)])),
      // When each item was sent, beside the items: in them it would draw an item again that is still the same.
      sentAt: Object.fromEntries([...store.records(s)].map(([n, r]) => [n, r.at])), needs: needs(s),
      answered: st.answered ?? {}, plans, finished: done, proposals: store.proposals(s).map(proposalView), problem, css: updates.ready(s),
      sent: done ? null : st.sent ?? null, notice: st.notice ?? null,
    };
  }
  /** What a page draws of an item. `keys[name]` changes whenever it must be drawn again. */
  function shown(s, name, item) {
    const { kind, title, data, waiting, absent, sources } = item;
    return { kind, title, data, keys: keysNow(s, name, item), entries: entriesNow(s, name, item), components: store.record(s, name).components, ...(waiting ? { waiting, absent } : {}), ...(sources.length ? { sources } : {}) };
  }
  /** A template's example items are drawn as the parts of one page. */
  function proposalView(p) {
    const spec = !p.example ? null : p.type === 'component' ? p.example : { kind: 'page', data: { parts: p.order.map((n) => ({ id: n, ...p.example[n] })) } };
    return { id: p.id, hash: p.hash, type: p.type, name: p.name, description: p.description, guide: p.guide, scope: p.project ? `the project ${p.project}` : 'all projects',
      parts: p.parts, drawn: spec && { kind: spec.kind, title: spec.title, data: spec.data ?? {}, keys: { [`proposal:${p.id}`]: hash([p.hash]) }, entries: {}, components: p.components } };
  }
  return view;
}
