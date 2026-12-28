// What is open on a surface: its questions, the plans that can be decided, and what the conductor marked as waiting on the user.
import { itemOf, keyAt, waitsAt } from '../shared/names.js';
import { at as contextAt, lies } from './context.js';
import { askOf } from './ask.js';
import { entryKeysOf, keysOf, markedOf, questionsOf } from './items.js';

export const DECIDED = { approve: 'You approved this plan.', reject: 'You sent this plan back.' };
export const isAsk = (ev) => (ev.kind === 'plan_request' || (ev.kind === 'user_question' && Array.isArray(ev.questions))) && !ev.parentToolUseId;
export const isPlan = (ev) => ev.kind === 'plan_request';
/** The plan or question that cc is waiting on, when the session's latest one is `ask`. */
export const pending = (row, ask) => (row?.awaitingUserSource === 'tool' && ask && (row.awaitingUser === 'plan') === isPlan(ask) ? ask : null);

export function createOpen({ store, tracked, finished }) {
  const keysNow = (s, name, item) => (item.waiting ? {} : keysOf(name, item, store.record(s, name).components));
  const entriesNow = (s, name, item) => (item.waiting ? {} : entryKeysOf(name, item, store.record(s, name).components));
  const all = (now) => (s) => Object.assign({}, ...Object.entries(store.read(s).items).map(([n, i]) => now(s, n, i)));
  /** Address → content key, of everything the surface shows now: what decisions go by, and what words go by. */
  const allKeys = all(keysNow); const allEntries = all(entriesNow);
  /** Why the plan cannot be decided from here, and what to do about it; or null. */
  function planProblem(st, keys, row, ask, { toolUseId, item }) {
    const p = st.plan;
    if (p?.toolUseId !== toolUseId) return 'This plan was replaced by a newer one.';
    if (pending(row, ask)?.toolUseId !== toolUseId) return DECIDED[p.decided] ?? (row ? 'The conductor is no longer waiting for a decision on this plan. To go on, send it a message.' : 'The conductor session is not running.');
    return p.items[item] && p.items[item] === keys[item] ? null : 'This is no longer the plan that the conductor submitted. Send it a message to get the plan again.';
  }
  /** Every question on the surface: `[{ref, data, key, said}]`; `said` is null while it is open. */
  function questions(s) {
    const { answered = {} } = store.state(s); const keys = allKeys(s);
    return Object.entries(store.read(s).items).flatMap(([n, i]) => Object.entries(questionsOf(n, i))).filter(([ref]) => keys[ref])
      .map(([ref, data]) => ({ ref, data, key: keys[ref], said: answered[ref]?.key === keys[ref] ? answered[ref].said : null }));
  }
  /** Where the latest AskUserQuestion is shown: address → the ids of its questions there. An address is the innermost item or part that shows a question. */
  function askAt(s, questions = store.meta(s).context.$ask?.questions ?? []) {
    const { items } = store.read(s); const out = {};
    for (const { id } of questions) for (const r of store.made(s).values()) {
      const all = [...r.places].filter(([, p]) => p.shows(`$ask/questions/${id}`)).map(([ref]) => ref);
      for (const ref of all) if (!all.some((o) => o !== ref && lies(o, ref)) && !waitsAt(items, ref)) (out[ref] ??= []).push(id);
    }
    return out;
  }
  /** The addresses of the plans that can be decided now. */
  const openPlans = (s, row, ask) => { const st = store.state(s); const keys = allKeys(s); return Object.keys(st.plan?.items ?? {}).filter((item) => !planProblem(st, keys, row, ask, { toolUseId: st.plan.toolUseId, item })); };
  /** Every address that the conductor marked, with when it asked: `[{ref, at}]`. */
  const marked = (s) => Object.entries(store.read(s).items).flatMap(([n, i]) => { const record = store.record(s, n); return i.waiting ? [] : markedOf(n, record).map((ref) => ({ ref, at: record.askedAt })); });
  /** Those of them that still wait: nothing about them was sent since. */
  const markedOpen = (s) => { const { replied = {} } = store.state(s); return finished(s) ? [] : marked(s).filter((x) => replied[x.ref] !== x.at).map((x) => x.ref); };
  /** What waits on the user: open questions, the AskUserQuestion where it is shown, plans to decide, and what the conductor marked, until something about it was sent. */
  function needs(s) {
    if (finished(s)) return [];
    const t = tracked.get(s);
    const asked = t && store.meta(s).context.$answer?.waits ? Object.keys(askAt(s)) : [];
    return [...new Set([...questions(s).filter((x) => x.said === null).map((x) => x.ref), ...asked, ...openPlans(s, t?.row, t?.ask), ...markedOpen(s)])];
  }
  /** Whether what stands at the path of a sent value was taken out, or written since: at or around it, or in it as far as the item or part shows that. This tells also while that waits. */
  function isWritten(s, ref, { path, at }) {
    if (!path) return false;
    const { context, written } = store.meta(s); const { places } = store.made(s).get(itemOf(ref)); const { shows } = keyAt(Object.fromEntries(places), ref);
    return contextAt(context, path.split('/')) === undefined || Object.entries(written).some(([p, time]) => time > at && (lies(path, p) || (lies(p, path) && shows(p.replace(/\/$/, '')))));
  }
  /** The values that the user sent and the conductor has not written since: address → `{label, value, start, at, key, path}`. One whose item or part waits stays until it is shown again, unless that was bound in another way since. */
  function unwritten(s) {
    const { values = {} } = store.state(s); const times = store.times(s); const entries = allEntries(s); const { items } = store.read(s);
    return Object.fromEntries(Object.entries(values).filter(([ref, v]) => items[itemOf(ref)] && !isWritten(s, ref, v) && (waitsAt(items, ref) ? store.record(s, itemOf(ref)).boundAt <= v.at : keyAt(times, ref) === v.at && keyAt(entries, ref) === v.key)));
  }
  /** Whether the surface shows the plan or question that cc waits on. A question goes by the layout: what is in `$ask` by now makes no difference. */
  const isShown = (s, row, ask) => (isPlan(ask) ? openPlans(s, row, ask).length > 0 : Object.keys(askAt(s, askOf(ask)?.questions ?? [])).length > 0);
  return { allKeys, allEntries, keysNow, entriesNow, planProblem, openPlans, questions, askAt, marked, markedOpen, unwritten, needs, isShown };
}
