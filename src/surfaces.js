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
/** Whether `events`, read just now, join on to `last`, the last one seen: they hold it where it was, and nothing from there
 *  on says that some are missing or that cc replayed its history. */
function joins(events, last) {
  if (!last) return true;
  const from = events.findIndex((e) => e._seq === last._seq);
  return from >= 0 && identity(events[from]) === identity(last) && !events.slice(from + 1).some((e) => e.kind === 'history_gap' || e.subtype === 'history_replayed');
}
export function createSurfaces({ store, updates, files, link, cc, cacheDir, graceMs }) {
  const bus = new EventEmitter();
  /** Surface name → `{name, sid, row, instId, live, lastSeq, last, whole, ask, question, stamp, closed, had, lastEnd, interrupted, reminded, applying}`. `ask` is the session's latest plan or question,
   *  `question` its latest question, `stamp` `{toolUseId, text}` of its latest message that answers one, `closed` the id of a question that is known to be over.
   *  `whole`: what was read of the history goes back to its start. `had`: the question that it held when cc last rewound it. */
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
  const { allKeys, questions, needs, markedOpen, unwritten } = open;
  const view = createView({ store, updates, files, link, tracked, finished, open });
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
  const startOver = (t, live) => Object.assign(t, { live, lastSeq: -1, last: null, whole: false, ask: null, question: null, stamp: null, closed: null, lastEnd: null, interrupted: -1, reminded: false });
  /** Where the conductor spoke, and how far the events were read for plans, say nothing in events that are numbered anew. */
  const renumbered = (t, live) => { startOver(t, live); update(t.name, (st) => { delete st.spoke; delete st.looked; }); };
  /**
   * What was kept of the session's asks (`ask`, `question`, `stamp`) counts only while every event since is known. Once
   * events were missed, or cc rewound unheard, it is forgotten: a question that cannot be found then reads as over, and none
   * is guessed.
   */
  const forget = (t) => Object.assign(t, { had: t.question?.toolUseId ?? t.had, lastSeq: -1, last: null, whole: false, ask: null, question: null, stamp: null, lastEnd: null, interrupted: -1 });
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
    const asked = meta.askedBefore?.includes(t.question?.toolUseId) ? null : askOf(t.question);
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
  /** The events of a running session from its latest ones back, oldest first: until `enough` says so of a page, or cc has no more. */
  async function history(id, enough = () => false) {
    let out = []; let before;
    for (;;) {
      const page = await cc.page(id, before); out = [...page.events, ...out];
      if (enough(page) || !page.hasMore || !page.nextBefore || page.nextBefore === before) return out;
      before = page.nextBefore;
    }
  }
  /**
   * The ids of the session's plans and questions that are over by now. A surface that gets the session now never shows such a
   * question nor applies such a plan: only what cc still waits on, and what comes from here on. null when the session is not running.
   */
  async function overBy(sid) {
    const row = await session(sid);
    if (!row) return null;
    const events = await history(row.id);
    const waits = pending(row, events.findLast(isAsk)); const stamped = events.some((e) => isAnswer(e) && e.questionAnswer.toolUseId === waits?.toolUseId);
    return events.flatMap((e) => (isAsk(e) && (e !== waits || stamped) ? [e.toolUseId] : []));
  }
  /**
   * Applies what the session of `s` submitted as plans and no event has brought here, as of a page that nobody opened: the
   * conductor's call then works on the surface with them. For a caller that holds the lock of the surface.
   */
  async function catchUp(s, sid) {
    const row = await session(sid);
    // A surface without `askedBefore` does not know what was before it.
    if (!row || !store.meta(s).askedBefore) return;
    const { looked } = store.state(s);
    const plansIn = (events) => events.filter((e) => isAsk(e) && isPlan(e));
    const events = await history(row.id, (page) => plansIn(page.events).some((e) => isDone(s, e.toolUseId)) || (looked?.id === row.id && page.nextBefore <= looked.seq));
    const plans = plansIn(events);
    for (const ev of plans.slice(plans.findLastIndex((e) => isDone(s, e.toolUseId)) + 1)) {
      if (!readBlocks(ev.plan).length) continue;
      spoke(s, { id: row.id, seq: ev._seq });
      await applyBlocks(s, ev);
    }
    update(s, (st) => { st.looked = { id: row.id, seq: events.at(-1)?._seq ?? -1 }; });
  }
  /** The addresses of the plan items that the user can approve as the surface stands, by what cc says now. */
  async function approvable(s, sid) {
    const plan = store.state(s).plan; const row = plan && await session(sid);
    if (!row || row.awaitingUser !== 'plan') return [];
    return open.openPlans(s, row, (await cc.page(row.id)).events.findLast(isAsk));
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
      for (const ev of f.events ?? []) note(t, ev);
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

  /** Whether the surface has had this plan, or passes it by. */
  const isDone = (s, toolUseId) => {
    const { applied, had = [] } = store.state(s);
    return applied === toolUseId || had.includes(toolUseId) || !!store.meta(s).askedBefore?.includes(toolUseId);
  };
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
      if (await applyBlocks(s, ev)) void remind(t); // for a plan that was missed, no turn end follows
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
    session, overBy, catchUp, approvable,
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
      // What was asked or planned while the surface was finished belongs to other work, except what it holds itself.
      const over = done || !session ? null : await overBy(session);
      if (over) { const { askedBefore = [], context } = store.meta(s); store.save(s, { askedBefore: [...new Set([...askedBefore, ...over])].filter((id) => id !== context.$ask?.id) }); }
      update(s, (st) => { st.finishedFor = done ? session : null; if (!done) st.openedAt = Date.now(); st.notice = null; });
      await refreshSoon(); await refreshSoon();
    },
    start() { link.start(); },
    stop() { link.stop(); },
  };
}
