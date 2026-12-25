// The core: follows each open surface's session, applies its plan blocks, and holds what submits, reminders and the page's state share.
import { EventEmitter } from 'node:events';
import { background } from './background.js';
import { readBlocks } from './blocks.js';
import { createOpen, isAsk, isPlan, pending } from './open.js';
import { refusal } from './refusals.js';
import { createReminders } from './reminders.js';
import { createSubmit } from './submit.js';
import { createView } from './view.js';

const isTurnEnd = (ev) => ev.kind === 'turn_end' && !ev.parentToolUseId;
export function createSurfaces({ store, updates, link, cc, cacheDir, graceMs }) {
  const bus = new EventEmitter();
  /** Surface name → `{name, sid, row, instId, live, lastSeq, ask, lastEnd, interrupted, reminded, applying}`. `ask` is the session's latest plan or question. */
  const tracked = new Map();
  const locks = new Map();
  let rows = [];

  const locked = (key, fn) => {
    const run = (locks.get(key) ?? Promise.resolve()).then(fn);
    locks.set(key, run.catch(() => {}));
    return run;
  };
  const changed = (s) => bus.emit('change', s);
  const update = (s, fn) => { const st = store.state(s); fn(st); store.saveState(s, st); changed(s); };
  const rowOf = (sid) => rows.find((r) => r.sessionId === sid && r.status !== 'exited' && r.status !== 'crashed') ?? null;
  const finished = (s) => { const { session } = store.meta(s); return !!session && store.state(s).finishedFor === session; };
  const open = createOpen({ store, tracked, finished });
  const { allKeys, questions, needs } = open;
  const view = createView({ store, updates, link, tracked, finished, open });
  /** What the conductor should hear and has not: it goes with the next tool answer. A problem of a component's `version` is told once. */
  const tell = (s, all) => {
    const { toldVersions = [] } = store.state(s); const problems = all.filter((p) => !toldVersions.includes(p.version));
    if (problems.length) update(s, (st) => {
      st.problems = [...(st.problems ?? []).filter((p) => !problems.some((n) => n.at === p.at && n.message === p.message)), ...problems].slice(-50);
      st.toldVersions = [...toldVersions, ...problems.flatMap((p) => p.version ?? [])].slice(-50);
    });
  };
  /** The conductor called the tool or presented a block, `at` this place in cc's events, `{id, seq}`: the one fact that the check at a turn's end looks at. */
  const spoke = (s, at) => update(s, (st) => { st.spoke = at; st.sent = null; st.notice = null; });

  // ── Which surfaces to follow ──
  /** Another process, or a history that cc numbers from 0 again. */
  const startOver = (t, live) => Object.assign(t, { live, lastSeq: -1, ask: null, lastEnd: null, interrupted: -1, reminded: false });
  /** Where the conductor spoke says nothing in events that are numbered anew. */
  const renumbered = (t, live) => { startOver(t, live); update(t.name, (st) => { delete st.spoke; }); };
  async function refresh() {
    rows = await cc.sessions();
    const bySession = new Map();
    for (const s of store.list()) {
      const st = store.state(s); const { session } = store.meta(s);
      if (!session || !st.openedAt || st.finishedFor === session) continue;
      const other = bySession.get(session);
      if (!other || store.state(other).openedAt < st.openedAt) bySession.set(session, s);
    }
    for (const [name, t] of tracked) if (bySession.get(t.sid) !== name) { tracked.delete(name); if (t.instId) link.post({ t: 'unsubscribe', id: t.instId }); }
    for (const [sid, name] of bySession) {
      const row = rowOf(sid);
      if (!tracked.has(name)) tracked.set(name, startOver({ name, sid, instId: null, applying: null }, false));
      const t = tracked.get(name);
      t.row = row;
      if (row && (row.id !== t.instId || t.resubscribe)) {
        if (row.id !== t.instId) startOver(t, false);
        t.instId = row.id; t.resubscribe = false;
        link.post({ t: 'subscribe', id: row.id });
      }
      if (!row) t.instId = null;
      changed(name);
    }
  }
  let refreshing = null; let again = false;
  const refreshSoon = () => {
    if (refreshing) { again = true; return refreshing; }
    refreshing = background('following the sessions', refresh).finally(() => { refreshing = null; if (again) { again = false; refreshSoon(); } });
    return refreshing;
  };

  // ── Events in ──
  link.on('open', () => { for (const t of tracked.values()) t.resubscribe = true; refreshSoon(); });
  link.on('close', () => { for (const s of tracked.keys()) changed(s); });
  link.on('frame', (f) => void background('an event of code-conductor', () => heard(f)));
  function heard(f) {
    if (f.t === 'instances') return void refreshSoon();
    const t = [...tracked.values()].find((x) => x.instId === f.id && f.id);
    if (!t) return;
    if (f.t === 'status' && t.row) t.row = { ...t.row, status: f.status, mode: f.mode };
    else if (f.t === 'reset_snapshot') renumbered(t, true); // a rewind; the subscription stands
    else if (f.t === 'event' && f.ev?.kind === 'system' && f.ev.subtype === 'history_replayed') {
      // cc sends replayed events to nobody. This mark says that they are there to be read, with a new subscription.
      renumbered(t, false); t.resubscribe = true; refreshSoon();
    } else if (f.t === 'snapshot') {
      for (const ev of f.events ?? []) note(t, ev);
      t.live = true;
      const plan = pending(t.row, t.ask);
      if (plan && isPlan(plan)) applyPlan(t, plan); // missed, and still waiting
    } else if (f.t === 'event' && t.live) {
      const before = t.lastEnd;
      if (!note(t, f.ev)) return;
      if (isPlan(f.ev) && t.ask === f.ev) applyPlan(t, f.ev);
      if (t.lastEnd === f.ev) turnEnded(t, before);
      if (!isAsk(f.ev)) return;
    } else return;
    changed(t.name);
  }
  /** Keeps what counts of an event. False when it was seen before. */
  function note(t, ev) {
    if (typeof ev?._seq !== 'number' || ev._seq <= t.lastSeq) return false;
    t.lastSeq = ev._seq;
    if (isAsk(ev)) t.ask = ev;
    if (isTurnEnd(ev)) t.lastEnd = ev;
    if (ev.kind === 'system' && ev.subtype === 'soft_interrupted') t.interrupted = ev._seq;
    return true;
  }

  /** Applies a plan's surface blocks, once. */
  function applyPlan(t, ev) {
    const s = t.name; const blocks = readBlocks(ev.plan);
    if (!blocks.length || store.state(s).applied === ev.toolUseId) return;
    spoke(s, { id: t.instId, seq: ev._seq });
    t.applying = background(`a plan for ${s}`, () => locked(`surface:${s}`, async () => {
      if (store.state(s).applied === ev.toolUseId) return;
      const plans = []; const problems = []; const refused = [];
      for (const b of blocks) {
        const error = b.error ?? (b.value.surface && b.value.surface !== s ? `it names the surface "${b.value.surface}", but this session's surface is "${s}"` : null);
        try {
          if (error) throw new Error(error);
          const r = await updates.apply(s, b.value);
          plans.push(...r.plans); problems.push(...r.notes, ...r.broken);
        } catch (e) { refused.push({ at: 'plan', message: e.message, due: true }); }
      }
      if (problems.length || refused.length) tell(s, [...problems, ...refused]);
      if (refused.length) void remind(t); // for a plan that was missed, no turn end follows
      const keys = allKeys(s);
      update(s, (st) => {
        st.applied = ev.toolUseId;
        if (!plans.length) return;
        const items = Object.fromEntries(plans.map((ref) => [ref, keys[ref]])); const text = ev.plan ?? '';
        st.plan = { toolUseId: ev.toolUseId, items, text, onlyText: !!st.plan && st.plan.text !== text && plans.every((ref) => st.plan.items[ref] === keys[ref]) };
      });
    }));
  }

  /** The row of a live session, read afresh. */
  const session = async (sid) => { rows = await cc.sessions(); return rowOf(sid); };
  const { remind, turnEnded, failed, noted } = createReminders({ store, link, cc, cacheDir, graceMs, tracked, update, tell, locked, open, session });
  const submit = createSubmit({ store, link, cc, tracked, finished, update, open, session, refresh: refreshSoon });

  const known = (s) => { if (!store.exists(s)) throw refusal('NO_SURFACE', `There is no surface called "${s}".`); };
  return {
    bus, view, questions, tracked, tell, finished, changed, failed, noted, update, spoke, refresh: refreshSoon,
    locked: (s, fn) => locked(`surface:${s}`, fn),
    async submit(s, body) {
      const sid = store.read(s).session;
      if (!sid) throw refusal('SESSION', 'This surface has no conductor session.');
      return locked(sid, () => submit(s, sid, body));
    },
    session,
    /** The place in cc's events that a tool call of this session has now: not before the end of the last turn, and before the end of its own. */
    async place(sid) { const { id } = rowOf(sid); return { id, seq: (await cc.events(id, 1)).at(-1)?._seq ?? -1 }; },
    isLive: (sid) => !!rowOf(sid),
    /** The surface this session works on now, or null. */
    activeOf: (sid) => store.list().find((s) => store.meta(s).session === sid && !finished(s)) ?? null,
    takeProblems(s) { const { problems = [] } = store.state(s); if (problems.length) update(s, (st) => { st.problems = []; }); return problems; },
    /** Every surface for the list of them, the one changed last first. `waits`: the session is idle and something here is for the user to decide. */
    list: () => store.list().map((s) => ({ name: s, title: store.meta(s).title, finished: finished(s), waits: tracked.get(s)?.row?.status === 'idle' && needs(s).length > 0, running: !!rowOf(store.meta(s).session),
      at: Math.max(store.meta(s).at, ...[...store.records(s).values()].map((r) => r.at)) })).sort((a, b) => b.at - a.at),
    async open(s) {
      known(s);
      update(s, (st) => { st.openedAt = Date.now(); });
      await refreshSoon();
      if (!tracked.has(s)) await refreshSoon();
    },
    async setFinished(s, done) {
      known(s);
      const { session } = store.meta(s);
      const other = !done && store.list().find((o) => o !== s && store.meta(o).session === session && !finished(o));
      if (other) throw refusal('HAS_SURFACE', `This session is working on the surface "${other}". Finish that one first.`);
      update(s, (st) => { st.finishedFor = done ? session : null; if (!done) st.openedAt = Date.now(); st.notice = null; });
      await refreshSoon(); await refreshSoon();
    },
    start() { link.start(); },
    stop() { link.stop(); },
  };
}
