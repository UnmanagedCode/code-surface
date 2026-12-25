// The core: follows each open surface's session, applies its updates, reminds it, and sends the user's submits.
import { EventEmitter } from 'node:events';
import { readBlocks } from './blocks.js';
import { askFor, askState, matters, pendingAsk, pendingPlan, writtenAfter } from './asks.js';
import { approveText, ccAnswer, plainParts, rejectText } from './message.js';
import { hash, questionsOf } from './items.js';
import { isWords, itemOf, judge, seenAt, tidy } from '../shared/seen.js';
import { refusal } from './refusals.js';
import { decisionOn, isEcho, isPlan, isQuestion, isReplayMark, isTurnEnd, isUserMessage, MARKER, readTurn, startsTurn, turnEvents, whyStale } from './turns.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Whether two readings of what the conductor wrote are equal, apart from when it last said that nothing needs to change. */
const sameStamps = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => k === 'said' || a[k] === b[k]);
const LOOK_BACK_PAGES = 20;
const ENDS = { approve: 'You approved this plan.', reject: 'You sent this plan back.' };
const STOP_MS = 2000;
/** When a turn ended that is known only to be long over, in ms: before anything was written. */
const LONG_AGO = 1;

export function createSurfaces({ store, updates, link, ccUrl, graceMs = 800 }) {
  const bus = new EventEmitter();
  const tracked = new Map(); // surface name → tracker
  const locks = new Map();
  const underWay = new Set(); // plans being applied
  const timers = new Set(); // of the checks still to come
  let rows = [];

  const get = async (p) => {
    const r = await fetch(`${ccUrl}${p}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw refusal('OFFLINE', `code-conductor answered ${r.status}`);
    return r.json();
  };
  const locked = (key, fn) => {
    const run = (locks.get(key) ?? Promise.resolve()).then(fn);
    locks.set(key, run.catch(() => {}));
    return run;
  };
  const changed = (s) => bus.emit('change', s);
  let stopped = false; // what is still under way then must not write any more
  const save = (s, state) => { if (stopped) return; store.saveState(s, state); changed(s); };
  const update = (s, fn) => { const st = store.state(s); fn(st); save(s, st); return st; };
  const rowOf = (sid) => rows.find((r) => r.sessionId === sid && r.status !== 'exited' && r.status !== 'crashed') ?? null;

  const finished = (s) => { const { session } = store.meta(s); return !!session && store.state(s).finishedFor === session; };
  /** What the agent should hear and has not: it goes with the next tool answer. */
  const tell = (s, problems) => update(s, (st) => { st.problems = [...(st.problems ?? []).filter((p) => !problems.some((q) => same(p, q))), ...problems].slice(-50); });

  /**
   * What the conductor has written so far. A plan's block takes a moment to apply; what it writes then still belongs to
   * every reading taken meanwhile, so those are kept in `readings` and completed.
   */
  function stampsOf(t) {
    const stamps = { ...store.ownStamps(t.name), said: store.state(t.name).saidAt ?? 0 };
    if (t.applying) t.readings.push(stamps);
    return stamps;
  }

  // ── Which surfaces to follow ──
  /**
   * Forgets what was read of the session: another process, or a history that cc numbers from 0 again. What the turns so far
   * did to the surface is settled with it, and `epoch` stops every check and read of older events still under way.
   */
  function startOver(t, { live = false, liveAfter = Infinity } = {}) {
    const stamps = stampsOf(t);
    Object.assign(t, { turn: {}, events: [], lastSeq: -1, from: 0, history: null, live, liveAfter, base: stamps, left: stamps, touched: false, lastEnd: null, remindedAfter: null, joined: live ? -1 : liveAfter < Infinity ? liveAfter : null, epoch: t.epoch + 1 });
  }
  async function refresh() {
    rows = await get('/api/instances');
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
      let t = tracked.get(name);
      if (!t) { t = { name, sid, row: null, instId: null, blockError: null, epoch: 0, applying: null, readings: [] }; startOver(t); tracked.set(name, t); }
      t.row = row;
      if (row && !row.conducted && (row.id !== t.instId || t.resubscribe)) {
        if (row.id !== t.instId) { startOver(t); t.instId = row.id; }
        t.resubscribe = false;
        link.post({ t: 'subscribe', id: row.id });
      }
      if (!row) t.instId = null;
      changed(name);
    }
  }
  let refreshing = null; let again = false;
  const refreshSoon = () => {
    if (refreshing) { again = true; return refreshing; }
    refreshing = refresh().catch((e) => console.error('refresh failed:', e.message)).finally(() => { refreshing = null; if (again) { again = false; refreshSoon(); } });
    return refreshing;
  };

  // ── Events in ──
  link.on('open', () => { for (const t of tracked.values()) t.resubscribe = true; refreshSoon(); });
  link.on('close', () => { for (const s of tracked.keys()) changed(s); });
  link.on('frame', (f) => {
    if (f.t === 'instances') return void refreshSoon();
    const t = [...tracked.values()].find((x) => x.instId === f.id && f.id);
    if (!t) return;
    if (f.t === 'status' && t.row) { t.row = { ...t.row, status: f.status, mode: f.mode }; changed(t.name); }
    else if (f.t === 'reset_snapshot') { startOver(t, { live: true }); changed(t.name); } // a rewind; the subscription stands
    else if (f.t === 'event' && isReplayMark(f.ev)) {
      // cc sends replayed events to nobody. This mark says that they are there to be read, with a new subscription.
      startOver(t, { liveAfter: f.ev._seq });
      t.resubscribe = true;
      refreshSoon();
    }
    else if (f.t === 'snapshot') {
      const wasLive = t.live;
      const evs = (f.events ?? []).filter((e) => typeof e._seq === 'number');
      const fresh = evs.filter((e) => e._seq > t.lastSeq);
      // Events missed while disconnected may have left the snapshot too: then start again from it and read back.
      if (evs.length && evs[0]._seq > t.lastSeq + 1) Object.assign(t, { events: [], from: evs[0]._seq });
      t.events = [...t.events.filter((e) => !evs.length || e._seq < evs[0]._seq), ...evs];
      for (const ev of fresh) handle(t, ev, { late: true, watched: wasLive || ev._seq > t.liveAfter });
      t.live = true;
      t.joined ??= t.lastSeq;
      if (lastSaid(t.events) !== null && store.state(t.name).notice?.asked && !unanswered(t, store.state(t.name).notice.after)) update(t.name, (st) => { st.notice = null; });
      readBack(t);
      changed(t.name);
    } else if (f.t === 'event' && typeof f.ev?._seq === 'number' && t.live) {
      if (f.ev._seq <= t.lastSeq) return;
      if (!/_delta$/.test(f.ev.kind)) t.events.push(f.ev);
      if (t.events.length > 6000) t.events = t.events.filter((e, i) => i >= 2000 || matters(e));
      handle(t, f.ev, { late: false, watched: true });
    }
  });

  function handle(t, ev, { late, watched }) {
    t.lastSeq = Math.max(t.lastSeq, ev._seq);
    const endedAt = () => {
      if (!late) return null;
      // Replayed history has no turn ends. Only the plan cc still waits on is known to be current.
      if (t.events.some((e) => isReplayMark(e) && e._seq > ev._seq)) return pendingPlan(t.row, t.events) === ev ? null : LONG_AGO;
      const end = t.events.find((e) => isTurnEnd(e) && e._seq > ev._seq);
      return end ? end.endedAt ?? 0 : null;
    };
    if (isPlan(ev)) { applyPlan(t, ev, endedAt()); changed(t.name); }
    if (isQuestion(ev) || isEcho(ev)) changed(t.name);
    if (!late && isUserMessage(ev)) { const { asked, notice } = store.state(t.name); if (asked || notice?.asked) update(t.name, (st) => { st.asked = null; if (notice?.asked) st.notice = null; }); }
    // A turn that ended while nobody watched is a baseline, never a reason to remind.
    if (isTurnEnd(ev)) {
      const stamps = watched ? stampsOf(t) : null;
      // Noted here as well as in the check, which may find that the next turn wrote again.
      if (readTurn(t.events, ev, t.from).invites) update(t.name, (st) => noteTextAsk(t, st, store.read(t.name), ev, stamps, t.left));
      t.lastEnd = ev;
      if (watched) turnEnded(t, ev, stamps);
    }
    // What the app itself wrote while it caught up is no later turn's work.
    if (!watched && (isTurnEnd(ev) || isReplayMark(ev))) { const now = stampsOf(t); Object.assign(t, { base: now, left: now, touched: false, turn: {} }); }
  }

  /**
   * cc's snapshot holds only its latest events. Reads further back, across context renewals, for the AskUserQuestion of a
   * choice that has none there. Events of an earlier transcript count from 0 again, so they are numbered on downwards.
   */
  async function lookBack(t) {
    const { instId, epoch } = t;
    const first = t.events[0]?._seq ?? 0;
    if (first < 0) return; // already read back past the start of this transcript
    const st = store.state(t.name); const surface = store.read(t.name);
    let older = [];
    const unmatched = () => allQuestions(surface).some(([ref, d]) => st.answered?.[ref] !== surface.items[itemOf(ref)].stamp && !askFor(t.events, d.prompt) && !askFor(older, d.prompt));
    let cursor = new URLSearchParams({ limit: 500, before: first });
    for (let i = 0; i < LOOK_BACK_PAGES && cursor && unmatched(); i++) {
      const page = await get(`/api/instances/${instId}/lineage-events?${cursor}`);
      let below = older[0]?._seq ?? first;
      for (const ev of page.events.filter((e) => typeof e._seq === 'number').reverse()) { below = Math.min(ev._seq, below - 1); older.unshift({ ...ev, _seq: below }); }
      cursor = page.hasMore ? new URLSearchParams({ limit: 500, ...(page.segment ? { segment: page.segment } : {}), ...(page.nextBefore === null ? {} : { before: page.nextBefore }) }) : null;
    }
    older = older.filter(matters);
    if (!older.length || tracked.get(t.name) !== t || t.instId !== instId || t.epoch !== epoch) return;
    t.events = [...older.filter((e) => e._seq < (t.events[0]?._seq ?? Infinity)), ...t.events];
    changed(t.name);
  }
  function readBack(t) {
    t.history = lookBack(t);
    t.history.catch((e) => console.error('could not read older events:', e.message));
    return t.history;
  }

  const remember = (st, key) => { st.applied = [...(st.applied ?? []), key].slice(-1000); };
  /** A question asked in chat stays announced until the surface is updated: "no change" does not answer it. */
  function conductorSpoke(st, updated = true) { st.sent = null; if (updated || !st.notice?.asked) st.notice = null; }

  /**
   * When the turn that `end` closes began, if that was before the app followed the session: the end of the turn before it,
   * or 0 when that is not known. Null for a turn that was followed from its start, for which the stamps tell what it wrote.
   */
  function joinedIn(t, end) {
    // `t.joined`: the last event that was there already when the app began to follow; what is newer it saw happen.
    const first = turnEvents(t.events, end, t.from)[0]._seq;
    if (t.joined === null || first > t.joined) return null;
    return t.events.findLast((e) => isTurnEnd(e) && e._seq < first)?.endedAt ?? 0;
  }

  /** Applies a plan's surface block. `evaluate` waits for `t.applying`. */
  function applyPlan(t, ev, endedAt) {
    const blocks = readBlocks(ev.plan);
    const key = `plan:${ev.toolUseId}`;
    if (!blocks.length || store.state(t.name).applied?.includes(key) || underWay.has(`${t.name} ${key}`)) return;
    underWay.add(`${t.name} ${key}`);
    const { turn } = t;
    const job = locked(`surface:${t.name}`, async () => {
      const before = store.ownStamps(t.name);
      const plans = {}; const problems = []; let done = 0;
      for (const b of blocks) {
        const error = b.error ?? (b.value.surface && b.value.surface !== t.name ? `it names the surface "${b.value.surface}", but this session's surface is "${t.name}"` : null);
        if (error) { problems.push({ at: 'plan', message: error }); continue; }
        try {
          const r = await updates.apply(t.name, b.value, { endedAt });
          Object.assign(plans, r.plans); problems.push(...r.notes); done++;
        } catch (e) { problems.push({ at: 'plan', message: e.message }); }
      }
      const after = store.ownStamps(t.name);
      for (const reading of t.readings) for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[k] !== after[k]) { if (after[k] === undefined) delete reading[k]; else reading[k] = after[k]; }
      if (done && t.turn === turn) t.touched = true;
      t.blockError = problems.length ? problems.map((p) => p.message).join('\n') : null;
      if (problems.length) tell(t.name, problems);
      update(t.name, (st) => {
        remember(st, key);
        if (done && endedAt === null) st.wroteAt = Date.now();
        if (done && !(endedAt !== null && st.sent && endedAt < st.sent.at)) conductorSpoke(st);
        if (Object.keys(plans).length) {
          const { items } = store.read(t.name);
          st.plan = { toolUseId: ev.toolUseId, items: plans, seen: Object.fromEntries(Object.keys(plans).filter((ref) => items[itemOf(ref)]).map((ref) => [ref, wholeOf(t.name, itemOf(ref), items[itemOf(ref)])])), text: ev.plan ?? '' };
        }
      });
    }).catch((e) => console.error('a plan could not be applied:', e)).finally(() => underWay.delete(`${t.name} ${key}`));
    t.applying = job;
    job.then(() => { if (t.applying === job) { t.applying = null; t.readings = []; } });
  }

  // ── Questions and plans: what is still open ──
  function planProblem(st, surface, row, events, { toolUseId, item }) {
    const p = st.plan;
    if (!p || p.toolUseId !== toolUseId) return 'This plan was replaced by a newer one.';
    const now = surface.items[itemOf(item)];
    // The same content sent again, or put back, is still that plan.
    if (!p.items[item] || !now || now.gap || (now.stamp !== p.items[item] && (!p.seen?.[item] || wholeOf(surface.name, itemOf(item), now) !== p.seen[item]))) return 'What the surface shows is no longer the plan the conductor submitted.';
    if (!row) return 'The conductor session is not running.';
    if (pendingPlan(row, events)?.toolUseId === toolUseId) return null;
    return whyStale(events, toolUseId, 'plan') ?? 'The conductor is no longer waiting for a decision on this plan: a new turn started.';
  }

  /** The stamp of everything in an item, as it is shown now. */
  const wholeOf = (s, name, item) => seenAt('comments', { ref: name }, shown(s, name, item));

  function questionProblem(st, surface, t, row, events, ref) {
    const item = surface.items[itemOf(ref)];
    const data = item && !item.gap && questionsOf(itemOf(ref), item)[ref];
    if (!data) return 'This question is no longer on the surface.';
    if (st.answered?.[ref] === item.stamp) return `The question "${data.prompt}" was already answered.`;
    return stateOf(st, surface, t, row, events, ref, data.prompt).problem ?? null;
  }

  /**
   * Sorts the drafts of a submit by the rules in shared/seen.js: `held` are those that keep it from being sent, with the
   * reason; the others are in `ready`, by section, each with `became` where words are about something that is not as it was.
   * `drawn` on a draft is the stamp of its element on the screen from which it was sent.
   */
  function sorted(st, surface, t, row, events, drafts) {
    const held = []; const ready = {};
    const why = (section, d, item) => {
      const became = judge(section, d, item);
      const gone = became === 'gone';
      if (isWords(section, d) && became !== 'same') { d.became = became; return null; }
      delete d.became;
      const problem = section === 'answers' ? questionProblem(st, surface, t, row, events, d.ref) : null;
      if (problem || isWords(section, d)) return problem;
      const label = d.label || d.ref;
      if (became !== 'same') {
        return section === 'answers' ? `The question "${d.prompt ?? questionsOf(itemOf(d.ref), surface.items[itemOf(d.ref)])[d.ref].prompt}" changed after you answered it.`
          : section === 'ticks' ? `What you ticked in "${label}" (${d.rows.join(', ')}) ${gone ? 'was removed' : 'has changed'} since.`
          : `What you entered at "${label}" was for ${gone ? 'something that was removed' : 'an earlier version of it'}.`;
      }
      return JSON.stringify(seenAt(section, d, item)) === JSON.stringify(d.drawn) ? null : `"${item.title ?? d.item ?? itemOf(d.ref)}" has a newer version than the one that was on your screen. Look at that first.`;
    };
    for (const [section, list] of Object.entries(drafts)) {
      ready[section] = list.filter((d) => {
        const name = d.item ?? itemOf(d.ref); const item = surface.items[name];
        const problem = why(section, d, item ? { ...shown(surface.name, name, item), gap: item.gap || !!item.waiting } : null);
        if (problem) held.push({ section, key: d.key ?? d.ref, why: problem });
        return !problem;
      });
    }
    return { held, ready };
  }

  const stateOf = (st, surface, t, row, events, ref, prompt) => askState({ surface: surface.name, name: itemOf(ref), item: surface.items[itemOf(ref)], prompt }, { events, from: t.from, row, letGo: st.letGo, slack: graceMs });
  const allQuestions = (surface) => Object.entries(surface.items).flatMap(([n, i]) => (i.gap ? [] : Object.entries(questionsOf(n, i))));

  const openQuestions = (t, st, surface) => allQuestions(surface)
    .filter(([ref]) => !questionProblem(st, surface, t, t.row, t.events, ref));

  /** Whether the user has said nothing since the message with this hash; one that lies before the events read counts so. */
  const unanswered = (t, after) => { const said = lastSaid(t.events); return said === after || (said === null && t.events[0]?._seq > 0); };
  const lastSaid = (events) => { const ev = events.findLast(isUserMessage); return ev ? hash(String(ev.text)) : null; };

  /**
   * The choices that show the plain-text question on which the turn `end` closes: those the turn itself put up and that are
   * still open. Kept in `st.asked` with the user's last message, since the next one settles the question. `stamps` and `left`:
   * what this turn and the one before it left written, when the app watched it.
   */
  function noteTextAsk(t, st, surface, end, stamps, left) {
    const events = t.events.filter((e) => e._seq <= end._seq);
    const start = turnEvents(events, end, t.from)[0]._seq - 1;
    const before = events.findLast((e) => isTurnEnd(e) && e._seq <= start)?.endedAt;
    const refs = openQuestions(t, st, surface).map(([ref]) => ref).filter((ref) => {
      const name = itemOf(ref); const item = surface.items[name];
      if (stamps && stamps[name] !== left[name] && stamps[name] !== t.base[name]) return true;
      return writtenAfter({ surface: t.name, name, item }, events, start) || (item.own && (before ? item.mtime > before + graceMs : joinedIn(t, end) !== null) && item.mtime <= end.endedAt + graceMs);
    });
    const after = lastSaid(events);
    if (refs.length && after === lastSaid(t.events)) st.asked = { after, refs: [...new Set([...(st.asked?.after === after ? st.asked.refs : []), ...refs])] };
    return refs;
  }

  /**
   * Whether the conductor waits on a plan or question that the surface shows. Any message from the app would settle it.
   * For a tool call cc says so. For a question in plain text the app's own record does: cc keeps no text and misses some.
   */
  function shownAskWaits(t, row) {
    const st = store.state(t.name); const surface = store.read(t.name);
    if (row?.awaitingUser === 'plan') return Object.keys(st.plan?.items ?? {}).some((item) => !planProblem(st, surface, row, t.events, { toolUseId: st.plan.toolUseId, item }));
    const open = openQuestions(t, st, surface);
    if (row?.awaitingUserSource === 'tool') { const ask = pendingAsk(row, t.events); return !!ask && open.some(([, d]) => askFor(t.events, d.prompt) === ask); }
    return !!st.asked && unanswered(t, st.asked.after) && open.some(([ref]) => st.asked.refs.includes(ref));
  }

  // ── The end of a turn ──
  function turnEnded(t, end, endStamps) {
    const { left } = t;
    t.left = endStamps;
    const { epoch } = t;
    const timer = setTimeout(() => { timers.delete(timer); evaluate(t, end, endStamps, left, epoch).catch((e) => console.error('turn check failed:', e)); }, graceMs);
    timers.add(timer);
  }

  async function evaluate(t, end, endStamps, left, epoch) {
    const gone = () => tracked.get(t.name) !== t || t.epoch !== epoch;
    if (gone()) return;
    await refreshSoon();
    await t.history?.catch(() => {});
    while (t.applying) await t.applying;
    if (gone()) return;
    const started = () => t.events.some((e) => e._seq > end._seq && startsTurn(e));
    const stamps = started() ? endStamps : stampsOf(t);
    const turn = readTurn(t.events, end, t.from);
    const st = store.state(t.name);
    const since = joinedIn(t, end); const inTurn = (at) => since !== null && at > since;
    const updated = t.touched || !sameStamps(t.base, stamps) || inTurn(st.wroteAt);
    const noChange = t.base.said !== stamps.said || inTurn(st.saidAt);
    if (updated || noChange) conductorSpoke(st, updated);
    const surface = store.read(t.name);
    // cc says whether a tool's ask still waits: one that was settled within its own turn needs no reminder.
    const toolAsk = (row) => (turn.plan && pendingPlan(row, t.events) === turn.plan ? 'plan' : turn.question && pendingAsk(row, t.events) === turn.question ? 'question' : null);
    const waiting = toolAsk(t.row);
    const textShown = turn.invites && noteTextAsk(t, st, surface, end, stamps, left).length > 0;
    const askShown = turn.question && openQuestions(t, st, surface).some(([, d]) => askFor(t.events, d.prompt) === turn.question);
    const planShown = turn.plan && st.plan?.toolUseId === turn.plan.toolUseId;
    const unshown = waiting === 'plan' ? (planShown ? null : 'plan')
      : waiting === 'question' ? (askShown ? null : 'question')
      : turn.textAsk && !textShown ? 'question' : null;
    const problem = unshown ?? (!updated && !noChange ? 'nothing' : null);
    const { blockError } = t;
    Object.assign(t, { base: stamps, touched: false, blockError: null });
    save(t.name, st);
    const giveUp = (why, extra = {}) => update(t.name, (s) => { if (!s.notice?.asked || extra.asked) s.notice = { at: Date.now(), message: why, ...extra }; });
    // A message would settle the shown ask, so a question asked on top of it, in plain text, is only announced to the user.
    const announce = () => giveUp('The session asked something in chat that is not shown here. What is open here can still be decided.', { asked: true, after: lastSaid(t.events) });
    if (unshown && shownAskWaits(t, t.row)) return void announce();
    if (!problem || started()) return;
    const what = problem === 'nothing' ? 'The last turn ended without an update here.' : `The conductor asked a ${problem} that is not shown here.`;
    if (turn.failed) return void giveUp('The last turn failed or was interrupted.');
    if (shownAskWaits(t, t.row)) return;
    if (turn.reminded) return void giveUp(what);

    await remind(t, {
      still: () => !gone() && !started() && !(waiting && unshown && !toolAsk(rowOf(t.sid))),
      giveUp: (why) => giveUp(why ? `${what} ${why}` : what),
      lines: [
        problem === 'nothing'
          ? `Your last turn ended without updating the surface "${t.name}", which is where the user is looking.`
          : `Your last turn ended on a ${problem} that the surface "${t.name}" does not show, so the user cannot see it. This message is NOT the user's answer${problem === 'plan' ? ' or approval' : ''}.`,
        ...(blockError ? [`The surface block in your plan could not be used: ${blockError}`] : []),
        ...(turn.replyBlock ? ['A surface block in a reply is not read: blocks count in plans only.'] : []),
        problem === 'nothing'
          ? 'Call update_surface now with what changed, or with no_change: true.'
          : problem === 'plan'
            ? 'Present the plan again: call ExitPlanMode with a ```surface block holding a "plan" item inside the plan text.'
            : 'Present the question again on the surface as a "choice", with the same question text if you also call AskUserQuestion, then end your turn and wait.',
      ],
    });
  }

  /** The one place that sends a reminder. A turn gets one at most: `t.remindedAfter` is the end of the last turn that had it. */
  async function remind(t, { still, giveUp, lines }) {
    await locked(t.sid, async () => {
      rows = await get('/api/instances');
      const row = rowOf(t.sid);
      if (!still() || (t.lastEnd && t.remindedAfter === t.lastEnd) || tracked.get(t.name) !== t || finished(t.name)) return;
      if (!row || row.status !== 'idle' || shownAskWaits(t, row)) return;
      if (row.overageStoppedUnarmed || row.overageActive) return void giveUp();
      t.remindedAfter = t.lastEnd;
      const text = [MARKER, ...lines, 'Do nothing else for this message.'].join('\n');
      try { await link.request({ t: 'prompt', id: row.id, text }); } catch (e) { giveUp(`The reminder could not be sent: ${e.message}`); }
    });
  }

  /** Something the conductor sent turned out not to work once a page drew it, and nothing of it can be shown. */
  async function remindLate(s, lines) {
    const t = tracked.get(s); const end = t?.lastEnd;
    if (!t || !end || t.events.some((e) => e._seq > end._seq && startsTurn(e))) return;
    const turn = readTurn(t.events, end, t.from);
    if (turn.reminded || turn.failed) return;
    const { epoch } = t;
    await remind(t, { still: () => t.epoch === epoch && !t.events.some((e) => e._seq > end._seq && startsTurn(e)), giveUp: () => {}, lines });
  }

  // ── The user's submit ──
  async function submit(s, body) {
    const sid = store.read(s).session;
    if (!sid) throw refusal('SESSION', 'This surface has no conductor session.');
    return locked(sid, () => submitLocked(s, sid, body));
  }

  async function submitLocked(s, sid, body) {
    const { submitId, plan } = body;
    if (typeof submitId !== 'string' || !submitId) throw refusal('INVALID', 'submitId is missing');
    if (store.state(s).submits?.includes(submitId)) return { ok: true, repeated: true };
    // Every draft carries the id of its last edit. One that already went out, from another tab or before a lost reply, is left out.
    const gone = new Set(store.state(s).sentDrafts);
    const given = Object.fromEntries(['answers', 'comments', 'ticks', 'fields'].map((k) => [k, (body[k] ?? []).filter((x) => !gone.has(x?.rev)).map((x) => tidy(k, x)).filter(Boolean)]));
    const { answers } = given; const words = gone.has(body.textRev) ? '' : String(body.text ?? '');
    const drafts = Object.values(given).flat();
    const had = Object.keys(given).reduce((n, k) => n + (body[k]?.length ?? 0), 0);
    if (!plan && !drafts.length && !words.trim() && (had || gone.has(body.textRev))) return { ok: true, repeated: true };
    const t = tracked.get(s);
    if (!t) throw refusal('SESSION', finished(s) ? 'This surface is finished. Reopen it to send.' : 'Another surface is following this session. Reload this page to use this one.');

    if (answers.length) {
      // Whether a question was answered in chat shows only in the session's events.
      if (t.row && !t.row.conducted && !t.live) throw refusal('OFFLINE', 'Nothing was sent: still reading the session. Try again in a moment. What you wrote is still here.');
      await t.history?.catch(() => readBack(t)).catch((e) => { throw refusal('OFFLINE', `Nothing was sent: the session's history could not be read: ${e.message}. What you wrote is still here.`, { held: answers.map((a) => ({ section: 'answers', key: a.key ?? a.ref })) }); });
    }
    // Read afresh from code-conductor, which does not check any of this itself.
    const look = async () => {
      rows = await get('/api/instances');
      const row = rowOf(sid);
      if (!row) throw refusal('SESSION', 'The conductor session is not running.');
      if (row.conducted) throw refusal('SESSION', 'This session is a worker. A surface works with a top-level conductor.');
      const page = await get(`/api/instances/${row.id}/events`);
      const known = new Set(t.events.map((e) => e._seq));
      const events = [...t.events, ...page.events.filter((e) => typeof e._seq === 'number' && !known.has(e._seq))].sort((a, b) => a._seq - b._seq);
      return { row, events };
    };
    const check = ({ row, events }) => {
      const st = store.state(s); const surface = store.read(s);
      const { held, ready } = sorted(st, surface, t, row, events, given);
      const problems = held.map((h) => h.why);
      if (plan) {
        const name = itemOf(plan.item); const item = surface.items[name];
        const p = planProblem(st, surface, row, events, plan) ?? (body.drawn?.[name] === shown(s, name, item).key ? null : `"${item.title ?? name}" has a newer version than the one that was on your screen. Look at that first.`);
        if (p) { problems.unshift(p); held.length = 0; } // without the rest it would be refused just the same
      }
      if (problems.length) throw refusal('STALE', `Nothing was sent. ${[...new Set(problems)].join(' ')} What you wrote is still here.`, { held: held.map(({ section, key }) => ({ section, key })) });
      return { surface, ready };
    };

    let now = await look();
    const ask = pendingAsk(now.row, now.events);
    const { surface, ready } = check(now);

    const full = ready.answers.filter((a) => !a.became).map((a) => {
      const d = questionsOf(itemOf(a.ref), surface.items[itemOf(a.ref)])[a.ref];
      return { ref: a.ref, prompt: d.prompt, labels: d.options.filter((o) => a.picks.includes(o.id)).map((o) => o.label), other: a.other.trim(), note: a.note.trim() };
    });
    // Their question is not the one they were written for, so they settle nothing.
    const loose = ready.answers.filter((a) => a.became).map((a) => ({ ...a, prompt: a.prompt ?? a.ref, labels: [], other: a.other.trim(), note: a.note.trim() }));
    const cc = ask && !plan ? ccAnswer(ask.questions, full) : { text: null, left: full };
    const plain = plainParts({ ...ready, text: words, answers: [...cc.left, ...loose] });
    let text = [cc.text, plain].filter(Boolean).join('\n\n');
    if (plan) {
      if (plan.action !== 'approve' && plan.action !== 'reject') throw refusal('INVALID', 'unknown plan action');
      text = plan.action === 'approve' ? approveText(plain) : rejectText(plain);
    }
    if (!text) throw refusal('INVALID', 'There is nothing to send.');

    const leavePlan = plan?.action === 'approve' && now.row.mode === 'plan';
    const restore = () => (leavePlan ? link.request({ t: 'mode', id: now.row.id, mode: 'plan' }) : null);
    if (leavePlan) {
      try { await link.request({ t: 'mode', id: now.row.id, mode: 'bypassPermissions' }); } catch (e) {
        await restore().catch(() => {});
        throw refusal(e.code, `Nothing was approved: ${e.message}`);
      }
      try { now = await look(); check(now); } catch (e) { await restore().catch((x) => console.error('could not restore plan mode:', x.message)); throw e; }
    }
    const lastSeq = now.events.at(-1)?._seq ?? -1;
    const sentStamps = store.ownStamps(s);
    try { await link.request({ t: 'prompt', id: now.row.id, text }); } catch (e) {
      // Unconfirmed is not undelivered: the session's own record decides.
      const arrived = e.code === 'UNSURE' && await look().then(({ events }) => events.some((x) => isEcho(x) && x._seq > lastSeq && x.text === text), () => null);
      if (!arrived) {
        await Promise.resolve(restore()).catch((x) => console.error('could not restore plan mode:', x.message));
        if (e.code === 'UNSURE') throw refusal('UNSURE', 'This may or may not have reached the conductor. Check the session before you send it again. What you wrote is still here.');
        throw refusal(e.code, `Nothing was sent: ${e.message}. What you wrote is still here.`);
      }
    }
    update(s, (st) => {
      const items = store.read(s).items;
      for (const a of full) {
        (st.answered ??= {})[a.ref] = surface.items[itemOf(a.ref)].stamp;
        (st.said ??= {})[a.ref] = [...a.labels, ...(a.other ? [a.other] : [])].join(', ') + (a.note ? ` (${a.note})` : '');
      }
      if (plan && st.plan?.toolUseId === plan.toolUseId) st.plan.decided = plan.action;
      // Any message from the user settles the AskUserQuestion in cc; a choice it left unanswered stays open.
      if (ask) st.letGo = ask.toolUseId;
      for (const ref of Object.keys(st.answered ?? {})) if (!items[itemOf(ref)]) { delete st.answered[ref]; delete st.said?.[ref]; }
      st.sentDrafts = [...(st.sentDrafts ?? []), ...drafts.map((x) => x.rev), body.textRev].filter(Boolean).slice(-1000);
      st.submits = [...(st.submits ?? []), submitId].slice(-50);
      // The conductor may have updated the surface before the message was confirmed: then it is not waiting to be read.
      st.sent = sameStamps(store.ownStamps(s), sentStamps) ? { at: Date.now(), text } : null;
      st.notice = null;
    });
    refreshSoon();
    return { ok: true, text };
  }

  // ── For the page ──
  /** What a finished surface says of its plan and questions: `{plan, answered}`. */
  function howItEnded(s) {
    const st = store.state(s); const t = tracked.get(s);
    if (!t?.live) return { plan: ENDS[st.plan?.decided] ?? null, answered: [] };
    return { plan: ENDS[st.plan && (st.plan.decided ?? decisionOn(t.events, st.plan.toolUseId))] ?? null, answered: Object.entries(view(s).questions).filter(([, q]) => q.answered).map(([ref]) => ref) };
  }
  function view(s) {
    const surface = store.read(s); const st = store.state(s); const t = tracked.get(s); const row = t?.row ?? null; const events = t?.events ?? [];
    const done = finished(s); const questions = {};
    for (const [ref, d] of allQuestions(surface)) {
      const here = st.answered?.[ref] === surface.items[itemOf(ref)].stamp;
      const chat = !here && t?.live ? stateOf(st, surface, t, row, events, ref, d.prompt) : null;
      if (done) { questions[ref] = { answered: here || !!st.ended?.answered?.includes(ref), said: here ? st.said?.[ref] ?? null : null, problem: null }; continue; }
      questions[ref] = { answered: here || !!chat?.answered, said: here ? st.said?.[ref] ?? null : null, problem: here ? `The question "${d.prompt}" was already answered.` : chat?.problem ?? null };
    }
    const plans = {};
    for (const item of Object.keys(st.plan?.items ?? {})) plans[item] = { toolUseId: st.plan.toolUseId, text: st.plan.text, ended: done ? st.ended?.plan ?? null : null, problem: done ? null : t?.live ? planProblem(st, surface, row, events, { toolUseId: st.plan.toolUseId, item }) : 'Connecting to the conductor.' };
    const problem = done ? null
      : !link.isOpen() ? 'Reconnecting to code-conductor.'
      : !t ? (st.openedAt ? 'Another surface is following this session.' : null)
      : !row ? `The conductor session of this surface is not running. To go on, ask a conductor to continue the surface "${s}".`
      : row.conducted ? 'The session of this surface is a worker. A surface works with a top-level conductor.' : null;
    return {
      name: s, title: surface.title, session: surface.session, order: surface.order,
      items: Object.fromEntries(Object.entries(surface.items).map(([n, i]) => [n, shown(s, n, i)])),
      questions, plans, finished: done, proposals: store.proposals(s).map((p) => proposalView(s, p)), problem, css: updates.ready(s),
      sent: done ? null : st.sent ?? null, notice: st.notice ? { message: st.notice.message } : null,
    };
  }
  /** A template's example items are drawn as the parts of one page. */
  function proposalView(s, p) {
    const spec = p.type === 'component' ? p.example : { kind: 'page', data: { parts: p.order.map((n) => ({ id: n, ...p.example[n] })) } };
    return { id: p.id, hash: p.hash, type: p.type, name: p.name, description: p.description, scope: p.project ? `the project ${p.project}` : 'all projects',
      drawn: { key: p.hash, kind: spec.kind, version: spec.version ?? 1, title: spec.title, data: spec.data ?? {}, components: p.components, ...(p.unconfirmed ? { unconfirmed: p.unconfirmed } : {}) } };
  }
  /** What a page draws of an item. `key` changes whenever it must be drawn again. */
  function shown(s, name, item) {
    const r = store.record(s, name);
    const drawn = ({ kind, version = 1, title, data = {} }, components, key) => ({ key: hash([key, components]), kind, version, title, data, components });
    return { ...drawn(item, r.components ?? {}, item.stamp),
      ...(r.unconfirmed ? { unconfirmed: r.unconfirmed } : {}), ...(item.gap ? { gap: true } : {}), ...(item.waiting ? { waiting: item.waiting } : {}), ...(item.sources.length ? { sources: item.sources } : {}),
      ...(r.last ? { last: (({ item: was, stamp }) => drawn(was, r.last.components ?? {}, stamp))(store.last(s, name)) } : {}) };
  }

  const known = (s) => { if (!store.exists(s)) throw refusal('NO_SURFACE', `There is no surface called "${s}".`); };
  return {
    bus, view, submit, tracked, tell, finished, changed, remindLate, update, refresh: refreshSoon,
    locked: (s, fn) => locked(`surface:${s}`, fn),
    /** The row of a live session, read afresh. */
    async session(sid) { rows = await get('/api/instances'); return rowOf(sid); },
    isLive: (sid) => !!rowOf(sid),
    /** The surface this session works on now, or null. */
    activeOf: (sid) => store.list().find((s) => store.meta(s).session === sid && !finished(s)) ?? null,
    /** The conductor called the tool: it wrote something, or said that nothing needs to change. */
    spoke(s, { updated }) { update(s, (st) => { if (updated) st.wroteAt = Date.now(); else st.saidAt = Math.max(Date.now(), (st.saidAt ?? 0) + 1); conductorSpoke(st, updated); }); },
    takeProblems(s) { const { problems = [] } = store.state(s); if (problems.length) update(s, (st) => { st.problems = []; }); return problems; },
    waitsForUser(s) { const t = tracked.get(s); return !!t?.row && t.row.status === 'idle' && shownAskWaits(t, t.row); },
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
      const ended = done ? howItEnded(s) : null; // while the session's events are still at hand
      update(s, (st) => { st.finishedFor = done ? session : null; if (done) st.ended = ended; else { st.openedAt = Date.now(); delete st.ended; } st.notice = null; });
      await refreshSoon(); await refreshSoon();
    },
    start() { link.start(); },
    /** Lets what is being written finish, but does not wait long for it: the next start picks up a plan that was not applied. */
    async stop() {
      for (const timer of timers) clearTimeout(timer);
      link.stop();
      let timer;
      await Promise.race([Promise.allSettled([...locks.values()]), new Promise((r) => { timer = setTimeout(r, STOP_MS); })]);
      clearTimeout(timer); stopped = true;
    },
  };
}
