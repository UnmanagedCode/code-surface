// The core: follows each open surface's session, applies its plan blocks, and holds what submits, reminders and the page's state share.
import { EventEmitter } from 'node:events';
import { answersIn, askOf, NO_ASK, written } from './ask.js';
import { background } from './background.js';
import { readBlocks } from './blocks.js';
import { stamp } from './context.js';
import { createOpen, isAsk, isPlan, pending } from './open.js';
import { refusal } from './refusals.js';
import { createReminders } from './reminders.js';
import { createSubmit } from './submit.js';
import { createView } from './view.js';

const isTurnEnd = (ev) => ev.kind === 'turn_end' && !ev.parentToolUseId;
/** A message that cc pairs with a question. */
const isAnswer = (ev) => ev.kind === 'user_echo' && !!ev.questionAnswer && !ev.parentToolUseId;
/** What of an event never changes once it has its place in cc's events: a slot of streamed text grows. */
const identity = (ev) => JSON.stringify([ev.kind, ev.subtype, ev.msgId, ev.blockIdx, ev.toolUseId, ev.parentToolUseId, ev.kind === 'user_echo' && ev.text, ev.endedAt]);
/** What names an event for good: cc numbers its events anew after a restart or a rewind. Those of a subagent may not be replayed. */
const markOf = (ev) => {
  if (ev.parentToolUseId || !(ev.toolUseId || ev.msgId)) return null;
  return ev.toolUseId ? `${ev.kind}:${ev.toolUseId}` : `${ev.kind}:${ev.msgId}:${ev.blockIdx ?? ''}`;
};
/** A point in the history, as the latest events up to it: what comes after it is new, however cc has numbered or cut the events. */
const marksOf = (events) => events.flatMap((ev) => markOf(ev) ?? []).slice(-200);
/** Whether `events`, read just now, join on to `last`, the last one seen: they hold it where it was, and nothing from there
 *  on says that some are missing or that cc replayed its history. */
function joins(events, last) {
  if (!last) return true;
  const from = events.findIndex((e) => e._seq === last._seq);
  return from >= 0 && identity(events[from]) === identity(last) && !events.slice(from + 1).some((e) => e.kind === 'history_gap' || e.subtype === 'history_replayed');
}
export function createSurfaces({ store, updates, files, link, cc, cacheDir, graceMs }) {
  const bus = new EventEmitter();
  /** Surface name → `{name, sid, row, instId, live, lastSeq, last, whole, ask, question, passed, stamp, closed, had, lastEnd, interrupted, reminded, applying}`. `ask` is the session's latest plan or question,
   *  `question` its latest question, `passed` the id of the latest one that is from before the surface got the session, `stamp` `{toolUseId, text}` of its latest message that answers one, `closed` the id of a question that is known to be over.
   *  `whole`: what was read of the history goes back to its start. `had`: the question that it held when cc last rewound it. */
  const tracked = new Map();
  const locks = new Map();
  const older = new Map(); // surface → `[path, storedId]` of each source whose content is old, as the follower last saw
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
  const { allKeys, questions, needs, markedOpen, unwritten } = open;
  const view = createView({ store, updates, files, link, tracked, finished, open, older });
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
  const startOver = (t, live) => Object.assign(t, { live, lastSeq: -1, last: null, whole: false, ask: null, question: null, passed: null, stamp: null, closed: null, lastEnd: null, interrupted: -1, reminded: false });
  /** Where the conductor spoke says nothing in events that are numbered anew. */
  const renumbered = (t, live) => { startOver(t, live); update(t.name, (st) => { delete st.spoke; }); };
  /**
   * What was kept of the session's asks (`ask`, `question`, `stamp`) counts only while every event since is known. Once
   * events were missed, or cc rewound unheard, it is forgotten: a question that cannot be found then reads as over, and none
   * is guessed.
   */
  const forget = (t) => Object.assign(t, { had: t.question?.toolUseId ?? t.had, lastSeq: -1, last: null, whole: false, ask: null, question: null, passed: null, stamp: null, lastEnd: null, interrupted: -1 });
  /** The latest events of the running session `row`, as many as cc hands out, and what was kept that counts beside them. */
  async function read(t, row) {
    const same = t.instId === row.id; const last = same ? t.last : null; // before the read: what is heard during it may be newer
    const events = await cc.events(row.id, 500);
    if (same && !joins(events, last)) { forget(t); refreshSoon(); }
    return { events, kept: same ? t : null };
  }
  /**
   * What cc says of the session's latest question goes into the context. It takes no lock: an update holds that of the surface while it waits for a refresh.
   * `before`: `t.question` before the rows were read. One that came in while they were has a refresh of its own, and these rows may be older than it.
   */
  function take(t, before) {
    if ((t.row && !t.live) || t.question !== before) return;
    const s = t.name; const meta = store.meta(s); const was = meta.context.$ask;
    // A question is shown when cc waits on it or it came after the surface got the session; the one it holds is followed on.
    const q = t.question?.toolUseId;
    const passed = !!q && q === t.passed && q !== was?.id && !(t.closed !== q && pending(t.row, t.ask) === t.question);
    if (passed && t.row) t.closed = q;
    const asked = passed ? null : askOf(t.question);
    const ask = asked ?? was ?? NO_ASK.$ask; const stamped = !!asked && t.stamp?.toolUseId === ask.id;
    // cc says that it waits just before it sends the next question, so `closed` keeps one that is over from opening again.
    const waits = !!asked && !stamped && t.closed !== ask.id && pending(t.row, t.ask) === t.question;
    if (asked && (stamped || (t.row && !waits))) t.closed = ask.id;
    // An answer follows its question: what was read with the question holds it too. A question that is not in what was read
    // may only be older than that; a rewind took it away when all that is left was read.
    const rewound = !asked && t.whole && !!t.had && t.had === was?.id;
    if (asked) t.had = null;
    const kept = was?.id === ask.id && !rewound ? meta.context.$answer?.said ?? {} : {};
    // What was sent from the surface is kept as it was there: of two options with one label the message cannot tell which.
    const sent = stamped && written(ask.questions, kept);
    const said = waits ? {} : stamped ? (sent && `${t.stamp.text}\n\n`.startsWith(`${sent}\n\n`) ? kept : answersIn(ask.questions, t.stamp.text)) : asked ? {} : kept;
    const answer = { waits, said };
    if (JSON.stringify([was, meta.context.$answer]) === JSON.stringify([ask, answer])) return;
    const isNew = ask.id !== (was?.id ?? ''); const at = Math.max(Date.now(), meta.at + 1);
    store.save(s, { context: { ...meta.context, $ask: ask, $answer: answer }, ...(isNew ? { at, written: stamp(meta.written, [{ path: '$ask', as: '$ask' }], at) } : {}) });
    if (isNew && waits && Object.keys(open.askAt(s)).length) spoke(s, { id: t.instId, seq: t.question._seq });
  }
  /**
   * The events of the running session `row` from its latest ones back, oldest first: until `enough` says so, and as far as the
   * plan that cc says it waits on, however far back that is.
   */
  async function back(row, enough = () => true) {
    let events = []; let before;
    for (;;) {
      const page = await cc.page(row.id, before); events = [...page.events, ...events];
      // One event before the plan too: the point before it is named by it.
      const short = row.awaitingUser === 'plan' && row.awaitingUserSource === 'tool' && events.findLastIndex(isAsk) < 1;
      if (!page.hasMore || !(page.nextBefore < (before ?? Infinity)) || (!short && enough(events))) return events;
      before = page.nextBefore;
    }
  }
  /**
   * What a surface that gets the session now, or gets it again, goes by. `waiting` is what cc waits on; `point` is where the
   * session stands, before that: what is over by now never reaches the surface. null when the session is not running.
   */
  async function look(sid) {
    const row = await session(sid);
    if (!row) return null;
    const events = await back(row);
    const waits = pending(row, events.findLast(isAsk));
    const waiting = events.some((e) => isAnswer(e) && e.questionAnswer.toolUseId === waits?.toolUseId) ? null : waits;
    return { waiting, point: marksOf(waiting ? events.slice(0, events.indexOf(waiting)) : events) };
  }
  /**
   * Applies what the session of `s` has submitted as plans since the surface last saw its events, and then `ev`, a plan that an
   * event has just brought. It reads back as far as what was seen; a surface for which that is not there gets only what cc waits
   * on. All of cc is read before the surface is written. For a caller that holds the lock of the surface.
   * Gives `refused`, and `approvable()`: the addresses of the plan items that the user can approve as the surface then stands.
   */
  async function catchUp(s, sid, ev) {
    const row = await session(sid);
    if (!row) return { refused: false, approvable: () => [] };
    const { seen } = store.state(s); const known = new Set(seen); const isKnown = (e) => known.has(markOf(e));
    const events = await back(row, (all) => !seen || all.some(isKnown));
    const from = events.findLastIndex(isKnown);
    const ask = events.findLast(isAsk); const waits = pending(row, ask);
    // Nothing to see when it looked (`[]`): all there is came after. What it saw is gone, after a rewind or a renewal: only what waits.
    const since = from >= 0 ? events.slice(from + 1) : seen?.length === 0 ? events : [waits].filter(Boolean);
    const plans = since.filter((e) => isAsk(e) && isPlan(e));
    if (ev && !plans.some((e) => e.toolUseId === ev.toolUseId)) plans.push(ev);
    let refused = false;
    for (const plan of plans) if (readBlocks(plan.plan).length && await applyBlocks(s, plan)) refused = true;
    update(s, (st) => { st.seen = marksOf(events); });
    return { refused, approvable: () => (row.awaitingUser === 'plan' ? open.openPlans(s, row, ask) : []) };
  }
  /** The surface has got the session, and `now` is what `look` gave: a plan that cc waits on goes on it. */
  async function begin(s, now) {
    update(s, (st) => { st.since = now.point; st.seen = now.point; });
    if (now.waiting && isPlan(now.waiting) && readBlocks(now.waiting.plan).length) await applyBlocks(s, now.waiting);
  }
  /** An answer from the page was delivered: that question is over, before cc's echo of it tells. */
  function closeAsk(s, id, message, said) {
    const t = tracked.get(s); const { context } = store.meta(s);
    if (t) { t.closed = id; t.stamp = { toolUseId: id, text: message }; } // cc's echo may still be on its way
    if (context.$ask.id !== id) return; // a newer one has come meanwhile
    store.save(s, { context: { ...context, $answer: { waits: false, said } } });
    changed(s);
  }
  async function refresh() {
    const before = new Map([...tracked.values()].map((t) => [t, t.question]));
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
      take(t, before.get(t) ?? null);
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
    else if (f.t === 'reset_snapshot') { t.had = t.question?.toolUseId ?? t.had; renumbered(t, true); } // a rewind; the subscription stands
    else if (f.t === 'event' && f.ev?.kind === 'system' && f.ev.subtype === 'history_replayed') {
      // cc sends replayed events to nobody. This mark says that they are there to be read, with a new subscription.
      renumbered(t, false); t.resubscribe = true; refreshSoon();
    } else if (f.t === 'snapshot') {
      if (!joins(f.events ?? [], t.last)) forget(t); // on reconnecting
      const since = new Set(store.state(t.name).since);
      for (const ev of f.events ?? []) if (note(t, ev) && since.has(markOf(ev))) t.passed = t.question?.toolUseId ?? null;
      t.whole = (f.tailStartSeq ?? f.events?.[0]?._seq ?? 0) === 0;
      t.live = true;
      const plan = pending(t.row, t.ask);
      if (plan && isPlan(plan)) applyPlan(t, plan); // missed, and still waiting
      refreshSoon();
    } else if (f.t === 'event' && t.live) {
      const before = t.lastEnd;
      if (!note(t, f.ev)) return;
      if (isPlan(f.ev) && t.ask === f.ev) applyPlan(t, f.ev);
      if (t.lastEnd === f.ev) turnEnded(t, before);
      if (t.question === f.ev || isAnswer(f.ev)) refreshSoon();
      if (!isAsk(f.ev)) return;
    } else return;
    changed(t.name);
  }
  /** Keeps what counts of an event. False when it was seen before. */
  function note(t, ev) {
    if (typeof ev?._seq !== 'number' || ev._seq <= t.lastSeq) return false;
    t.lastSeq = ev._seq; t.last = ev;
    if (ev._seq === 0) t.whole = true; // of a history that was rewound to nothing, cc sends no replay
    if (isAsk(ev)) t.ask = ev;
    if (askOf(ev)) t.question = ev;
    if (isAnswer(ev)) t.stamp = { toolUseId: ev.questionAnswer.toolUseId, text: ev.text };
    if (isTurnEnd(ev)) t.lastEnd = ev;
    if (ev.kind === 'system' && ev.subtype === 'soft_interrupted') t.interrupted = ev._seq;
    return true;
  }

  /** Whether the plan has been had: by this surface, or by another, and then it goes to no second one. */
  const isDone = (s, toolUseId) => store.list().some((o) => { const { applied, had = [] } = store.state(o); return applied === toolUseId || had.includes(toolUseId); });
  /** Applies the surface blocks of a plan, unless that is done. True when one was refused. For a caller that holds the lock. */
  async function applyBlocks(s, ev) {
    if (isDone(s, ev.toolUseId)) return false;
    const plans = []; const problems = []; const refused = [];
    for (const b of readBlocks(ev.plan)) {
      const error = b.error ?? (b.value.surface && b.value.surface !== s ? `it names the surface "${b.value.surface}", but this session's surface is "${s}"` : null);
      try {
        if (error) throw new Error(error);
        const r = await updates.apply(s, b.value);
        plans.push(...r.plans); problems.push(...r.notes, ...r.broken);
      } catch (e) { refused.push({ at: 'plan', message: e.message, due: true }); }
    }
    if (problems.length || refused.length) tell(s, [...problems, ...refused]);
    const keys = allKeys(s);
    update(s, (st) => {
      if (st.applied) st.had = [...(st.had ?? []), st.applied].slice(-50);
      st.applied = ev.toolUseId;
      if (!plans.length) return;
      const items = Object.fromEntries(plans.map((ref) => [ref, keys[ref]])); const text = ev.plan ?? '';
      st.plan = { toolUseId: ev.toolUseId, items, text, onlyText: !!st.plan && st.plan.text !== text && plans.every((ref) => st.plan.items[ref] === keys[ref]) };
    });
    return refused.length > 0;
  }
  /** Applies a plan of a followed session, once. */
  function applyPlan(t, ev) {
    const s = t.name;
    if (!readBlocks(ev.plan).length || isDone(s, ev.toolUseId)) return;
    spoke(s, { id: t.instId, seq: ev._seq });
    t.applying = background(`a plan for ${s}`, () => locked(`surface:${s}`, async () => {
      if ((await catchUp(s, t.sid, ev)).refused) void remind(t); // for a plan that was missed, no turn end follows
    }));
  }

  /** The row of a live session, read afresh. */
  const session = async (sid) => { rows = await cc.sessions(); return rowOf(sid); };
  const { remind, turnEnded, failed, noted } = createReminders({ store, link, cc, cacheDir, graceMs, tracked, update, tell, locked, open, session });
  const submit = createSubmit({ store, link, tracked, finished, update, open, session, read, closeAsk, refresh: refreshSoon });

  const known = (s) => { if (!store.exists(s)) throw refusal('NO_SURFACE', `There is no surface called "${s}".`); };
  return {
    bus, view, questions, markedOpen, unwritten, tracked, tell, finished, changed, failed, noted, update, spoke, refresh: refreshSoon,
    locked: (s, fn) => locked(`surface:${s}`, fn),
    async submit(s, body) {
      const sid = store.read(s).session;
      if (!sid) throw refusal('SESSION', 'This surface has no conductor session.');
      return locked(sid, () => submit(s, sid, body));
    },
    session, look, begin, catchUp,
    setOlder(s, old) { if (String(older.get(s) ?? []) === String(old)) return; older.set(s, old); changed(s); },
    /** The place in cc's events that a tool call of this session has now: not before the end of the last turn, and before the end of its own. */
    async place(sid) { const { id } = rowOf(sid); return { id, seq: (await cc.events(id, 1)).at(-1)?._seq ?? -1 }; },
    isLive: (sid) => !!rowOf(sid),
    /** The surface this session works on now, or null. */
    activeOf: (sid) => store.list().find((s) => store.meta(s).session === sid && !finished(s)) ?? null,
    takeProblems(s) { const { problems = [] } = store.state(s); if (problems.length) update(s, (st) => { st.problems = []; }); return problems; },
    /** Every surface for the list of them, the one changed last first. `waits`: the session is idle and something here is for the user to decide. */
    list: () => store.list().map((s) => ({ name: s, title: store.meta(s).title, finished: finished(s), waits: tracked.get(s)?.row?.status === 'idle' && needs(s).length > 0, running: !!rowOf(store.meta(s).session), at: store.meta(s).at })).sort((a, b) => b.at - a.at),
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
      // What was asked or planned while the surface was finished belongs to other work, except what cc still waits on.
      const now = done || !session ? null : await look(session);
      // Opened again while the session is not running, it does not know what has come meanwhile.
      update(s, (st) => { st.finishedFor = done ? session : null; if (!done) { st.openedAt = Date.now(); st.since = now?.point ?? st.since; st.seen = now?.point; } st.notice = null; });
      await refreshSoon(); await refreshSoon();
    },
    start() { link.start(); },
    stop() { link.stop(); },
  };
}
