// The core: follows each open surface's session, applies its blocks, reminds it, and sends the user's submits.
import { EventEmitter } from 'node:events';
import { NAME_RE, parseMarkdown } from './blocks.js';
import { askFor, askState, matters, pendingAsk, pendingPlan, writtenAfter } from './asks.js';
import { approveText, ccAnswer, plainParts, rejectText } from './message.js';
import { hash, plansOf, questionsOf } from './store.js';
import { isEcho, isPlan, isQuestion, isReplayMark, isTurnEnd, isUserMessage, MARKER, messageText, readTurn, startsTurn, turnEvents, whyStale } from './turns.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const questionHash = (d) => hash(JSON.stringify([d.prompt, !!d.multi, d.options.map((o) => [o.id, o.label])]));
export const refusal = (code, message) => Object.assign(new Error(message), { code });
const itemOf = (ref) => ref.split('/')[0];
const LOOK_BACK_PAGES = 20;
/** When a turn ended that is known only to be long over, in ms: before any file was written. */
const LONG_AGO = 1;

export function createSurfaces({ store, link, ccUrl, graceMs = 800, pollMs = 400, guide = 'docs/authoring.md' }) {
  const bus = new EventEmitter();
  const tracked = new Map(); // surface name → tracker
  const locks = new Map();
  const timers = new Set(); // of the checks still to come
  let rows = [];
  let pollTimer = null;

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
  const save = (s, state) => { store.saveState(s, state); changed(s); };
  const update = (s, fn) => { const st = store.state(s); fn(st); save(s, st); return st; };
  const rowOf = (sid) => rows.find((r) => r.sessionId === sid && r.status !== 'exited' && r.status !== 'crashed') ?? null;

  // ── Which surfaces to follow ──
  /**
   * Forgets what was read of the session: another process, or a history that cc numbers from 0 again. What the turns so far
   * did to the files is settled with it, and `epoch` stops every check and read of older events still under way.
   */
  function startOver(t, { live = false, liveAfter = Infinity } = {}) {
    const stamps = store.ownStamps(t.name);
    Object.assign(t, { events: [], lastSeq: -1, from: 0, history: null, live, liveAfter, base: stamps, left: stamps, touched: false, epoch: t.epoch + 1 });
  }
  async function refresh() {
    rows = await get('/api/instances');
    const bySession = new Map();
    for (const s of store.list()) {
      const st = store.state(s); const { session } = store.read(s);
      if (!session || !st.openedAt || st.closedFor === session) continue;
      const other = bySession.get(session);
      if (!other || store.state(other).openedAt < st.openedAt) bySession.set(session, s);
    }
    for (const [name, t] of tracked) if (bySession.get(t.sid) !== name) { tracked.delete(name); if (t.instId) link.post({ t: 'unsubscribe', id: t.instId }); }
    for (const [sid, name] of bySession) {
      const row = rowOf(sid);
      let t = tracked.get(name);
      if (!t) { t = { name, sid, row: null, instId: null, blockError: null, epoch: 0, seenStamps: store.ownStamps(name) }; startOver(t); tracked.set(name, t); }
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
    const text = messageText(ev);
    if (text) applyMarkdown(t, text, `${ev.msgId}:${ev.blockIdx}`, endedAt());
    if (isPlan(ev)) { applyMarkdown(t, ev.plan ?? '', `plan:${ev.toolUseId}`, endedAt(), ev); changed(t.name); }
    if (isQuestion(ev) || isEcho(ev)) changed(t.name);
    if (!late && isUserMessage(ev)) { const { asked, notice } = store.state(t.name); if (asked || notice?.asked) update(t.name, (st) => { st.asked = null; if (notice?.asked) st.notice = null; }); }
    // A turn that ended while nobody watched is a baseline, never a reason to remind.
    if (isTurnEnd(ev)) {
      const stamps = watched ? store.ownStamps(t.name) : null;
      // Noted here as well as in the check, which may find that the next turn wrote the files again.
      if (readTurn(t.events, ev, t.from).invites) update(t.name, (st) => noteTextAsk(t, st, store.read(t.name), ev, stamps, t.left));
      if (watched) turnEnded(t, ev, stamps);
    }
    // What the app itself wrote while it caught up is no later turn's work.
    if (!watched && (isTurnEnd(ev) || isReplayMark(ev))) { const now = store.ownStamps(t.name); Object.assign(t, { base: now, left: now, touched: false }); }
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

  function applyMarkdown(t, text, key, endedAt, plan = null) {
    const { blocks, noChange } = parseMarkdown(text);
    if (!blocks.length && !noChange) return;
    const st = store.state(t.name);
    if (st.applied?.includes(key)) return;
    remember(st, key);
    const old = endedAt !== null && st.sent && endedAt < st.sent.at;
    if (noChange && !old) conductorSpoke(st, false);
    const planItems = {};
    for (const b of blocks) {
      const error = b.error ?? (b.value.surface && b.value.surface !== t.name ? `it names the surface "${b.value.surface}", but this session's surface is "${t.name}"` : null);
      if (error) { st.blockError = { message: error, raw: b.raw }; t.blockError = error; continue; }
      try {
        const written = store.applyBlock(t.name, b.value, { endedAt });
        const now = store.read(t.name).items;
        for (const n of written) if (now[n]) for (const ref of plansOf(n, now[n])) planItems[ref] = now[n].stamp;
      } catch (e) { st.blockError = { message: e.message, raw: b.raw }; t.blockError = e.message; continue; }
      st.blockError = null; t.blockError = null; t.touched = true;
      if (!old) conductorSpoke(st);
    }
    if (plan && Object.keys(planItems).length) st.plan = { toolUseId: plan.toolUseId, items: planItems, text: plan.plan ?? '' };
    t.seenStamps = store.ownStamps(t.name);
    save(t.name, st);
  }

  // ── Questions and plans: what is still open ──
  function planProblem(st, surface, row, events, { toolUseId, item }) {
    const p = st.plan;
    if (!p || p.toolUseId !== toolUseId) return 'This plan was replaced by a newer one.';
    if (!p.items[item] || surface.items[itemOf(item)]?.stamp !== p.items[item]) return 'What the surface shows is no longer the plan the conductor submitted.';
    if (!row) return 'The conductor session is not running.';
    if (pendingPlan(row, events)?.toolUseId === toolUseId) return null;
    return whyStale(events, toolUseId, 'plan') ?? 'The conductor is no longer waiting for a decision on this plan: a new turn started.';
  }

  function questionProblem(st, surface, t, row, events, ref, seenHash) {
    const item = surface.items[itemOf(ref)];
    const data = item && questionsOf(itemOf(ref), item)[ref];
    if (!data) return 'This question is no longer on the surface.';
    if (seenHash !== undefined && questionHash(data) !== seenHash) return `The question "${data.prompt}" changed after you answered it.`;
    if (st.answered?.[ref] === item.stamp) return `The question "${data.prompt}" was already answered.`;
    return stateOf(st, surface, t, row, events, ref, data.prompt).problem;
  }

  const stateOf = (st, surface, t, row, events, ref, prompt) => askState({ surface: surface.name, name: itemOf(ref), item: surface.items[itemOf(ref)], prompt }, { events, from: t.from, row, letGo: st.letGo, slack: graceMs });
  const allQuestions = (surface) => Object.entries(surface.items).flatMap(([n, i]) => Object.entries(questionsOf(n, i)));

  const openQuestions = (t, st, surface) => allQuestions(surface)
    .filter(([ref]) => !questionProblem(st, surface, t, t.row, t.events, ref));

  /** Whether the user has said nothing since the message with this hash; one that lies before the events read counts so. */
  const unanswered = (t, after) => { const said = lastSaid(t.events); return said === after || (said === null && t.events[0]?._seq > 0); };
  const lastSaid = (events) => { const ev = events.findLast(isUserMessage); return ev ? hash(String(ev.text)) : null; };

  /**
   * The choices that show the plain-text question on which the turn `end` closes: those the turn itself put up and that are
   * still open. Kept in `st.asked` with the user's last message, since the next one settles the question. `stamps` and `left`:
   * the files as this turn and the one before it left them, when the app watched it.
   */
  function noteTextAsk(t, st, surface, end, stamps, left) {
    const events = t.events.filter((e) => e._seq <= end._seq);
    const start = turnEvents(events, end, t.from)[0]._seq - 1;
    const before = events.findLast((e) => isTurnEnd(e) && e._seq <= start)?.endedAt;
    const refs = openQuestions(t, st, surface).map(([ref]) => ref).filter((ref) => {
      const name = itemOf(ref); const item = surface.items[name];
      if (stamps && stamps[name] !== left[name] && stamps[name] !== t.base[name]) return true;
      return writtenAfter({ surface: t.name, name, item }, events, start) || (item.own && !!before && item.mtime > before + graceMs && item.mtime <= end.endedAt + graceMs);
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
    if (gone()) return;
    const started = () => t.events.some((e) => e._seq > end._seq && startsTurn(e));
    const stamps = started() ? endStamps : store.ownStamps(t.name);
    const turn = readTurn(t.events, end, t.from);
    const updated = t.touched || !same(t.base, stamps);
    const st = store.state(t.name);
    if (updated || turn.noChange) conductorSpoke(st, updated);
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
    const problem = unshown ?? (!updated && !turn.noChange ? 'nothing' : null);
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

    await locked(t.sid, async () => {
      rows = await get('/api/instances');
      const row = rowOf(t.sid);
      if (gone() || store.state(t.name).closedFor === t.sid) return;
      if (!row || row.status !== 'idle' || started()) return;
      if (shownAskWaits(t, row) || (waiting && unshown && !toolAsk(row))) return;
      if (row.overageStoppedUnarmed || row.overageActive) return void giveUp(what);
      const text = [
        MARKER,
        problem === 'nothing'
          ? `Your last turn ended without updating the surface "${t.name}", which is where the user is looking.`
          : `Your last turn ended on a ${problem} that the surface "${t.name}" does not show, so the user cannot see it. This message is NOT the user's answer${problem === 'plan' ? ' or approval' : ''}.`,
        ...(blockError ? [`Your surface block could not be read: ${blockError}`] : []),
        problem === 'nothing'
          ? 'Update the surface now, or reply with only this line: [surface: no change]'
          : problem === 'plan'
            ? 'Present the plan again: call ExitPlanMode with a ```surface block holding a "plan" item inside the plan text.'
            : 'Present the question again on the surface as a "choice", with the same question text if you also call AskUserQuestion, then end your turn and wait.',
        'Do nothing else for this message.',
      ].join('\n');
      try { await link.request({ t: 'prompt', id: row.id, text }); } catch (e) { giveUp(`${what} The reminder could not be sent: ${e.message}`); }
    });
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
    const unsent = (list = []) => list.filter((x) => !gone.has(x.rev));
    const answers = unsent(body.answers);
    const rest = { text: gone.has(body.textRev) ? '' : body.text, comments: unsent(body.comments), ticks: unsent(body.ticks), fields: unsent(body.fields) };
    const drafts = [...answers, ...rest.comments, ...rest.ticks, ...rest.fields];
    const had = ['answers', 'comments', 'ticks', 'fields'].reduce((n, k) => n + (body[k]?.length ?? 0), 0);
    if (!plan && !drafts.length && !rest.text?.trim() && (had || gone.has(body.textRev))) return { ok: true, repeated: true };
    const t = tracked.get(s);
    if (!t) throw refusal('SESSION', store.state(s).closedFor === sid ? 'This surface is closed. Reopen it to send.' : 'Another surface is following this session. Reload this page to use this one.');

    if (answers.length) {
      // Whether a question was answered in chat shows only in the session's events.
      if (t.row && !t.row.conducted && !t.live) throw refusal('OFFLINE', 'Nothing was sent: still reading the session. Try again in a moment. What you wrote is still here.');
      await t.history?.catch(() => readBack(t)).catch((e) => { throw refusal('OFFLINE', `Nothing was sent: the session's history could not be read: ${e.message}. What you wrote is still here.`); });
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
      const problems = answers.map((a) => questionProblem(st, surface, t, row, events, String(a.ref), a.hash)).filter(Boolean);
      if (plan) { const p = planProblem(st, surface, row, events, plan); if (p) problems.unshift(p); }
      if (problems.length) throw refusal('STALE', `Nothing was sent. ${[...new Set(problems)].join(' ')} What you wrote is still here.`);
      return surface;
    };

    let now = await look();
    const ask = pendingAsk(now.row, now.events);
    const surface = check(now);

    const full = answers.map((a) => {
      const d = questionsOf(itemOf(a.ref), surface.items[itemOf(a.ref)])[a.ref];
      return { ref: a.ref, prompt: d.prompt, labels: d.options.filter((o) => a.picks?.includes(o.id)).map((o) => o.label), other: a.other?.trim(), note: a.note?.trim() };
    });
    const cc = ask && !plan ? ccAnswer(ask.questions, full) : { text: null, left: full };
    const plain = plainParts({ ...rest, answers: cc.left });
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
    t.seenStamps = sentStamps;
    update(s, (st) => {
      const items = store.read(s).items;
      for (const a of full) {
        (st.answered ??= {})[a.ref] = surface.items[itemOf(a.ref)].stamp;
        (st.said ??= {})[a.ref] = [...a.labels, ...(a.other ? [a.other] : [])].join(', ') + (a.note ? ` (${a.note})` : '');
      }
      // Any message from the user settles the AskUserQuestion in cc; a choice it left unanswered stays open.
      if (ask) st.letGo = ask.toolUseId;
      for (const ref of Object.keys(st.answered ?? {})) if (!items[itemOf(ref)]) { delete st.answered[ref]; delete st.said?.[ref]; }
      st.sentDrafts = [...(st.sentDrafts ?? []), ...drafts.map((x) => x.rev), body.textRev].filter(Boolean).slice(-1000);
      st.submits = [...(st.submits ?? []), submitId].slice(-50);
      st.sent = { at: Date.now(), text };
      st.notice = null;
    });
    refreshSoon();
    return { ok: true, text };
  }

  // ── For the page ──
  function view(s) {
    const surface = store.read(s); const st = store.state(s); const t = tracked.get(s); const row = t?.row ?? null; const events = t?.events ?? [];
    const questions = {};
    for (const [ref, d] of allQuestions(surface)) {
      const here = st.answered?.[ref] === surface.items[itemOf(ref)].stamp;
      const chat = !here && t?.live ? stateOf(st, surface, t, row, events, ref, d.prompt) : null;
      questions[ref] = { hash: questionHash(d), answered: here || !!chat?.answered, said: here ? st.said?.[ref] ?? null : null, problem: here ? `The question "${d.prompt}" was already answered.` : chat?.problem ?? null };
    }
    const plans = {};
    for (const item of Object.keys(st.plan?.items ?? {})) plans[item] = { toolUseId: st.plan.toolUseId, text: st.plan.text, problem: t?.live ? planProblem(st, surface, row, events, { toolUseId: st.plan.toolUseId, item }) : 'Connecting to the conductor.' };
    const closed = !!surface.session && st.closedFor === surface.session;
    const problem = !surface.session ? 'No conductor session is named for this surface.'
      : closed ? null
      : !link.isOpen() ? 'Reconnecting to code-conductor.'
      : !t ? 'Another surface is following this session.'
      : !row ? `Session ${surface.session} is not running.`
      : row.conducted ? `Session ${surface.session} is a worker. A surface works with a top-level conductor.` : null;
    return {
      name: s, title: surface.title, session: surface.session, order: surface.order, error: surface.error,
      items: Object.fromEntries(Object.entries(surface.items).map(([n, { kind, version, title, data, error, raw, stamp }]) => [n, error ? { error, raw, stamp } : { kind, version, title, data, stamp }])),
      questions, plans, components: store.components(), closed, problem,
      sent: st.sent ?? null, notice: st.notice ?? null, blockError: st.blockError ?? null,
    };
  }

  function poll() {
    for (const [s, t] of tracked) {
      const now = store.ownStamps(s);
      if (!same(now, t.seenStamps)) { t.seenStamps = now; if (store.state(s).sent) update(s, conductorSpoke); }
    }
    bus.emit('poll');
  }

  return {
    bus, view, submit, tracked,
    async open(s, session) {
      if (!NAME_RE.test(s)) throw refusal('INVALID', 'That is not a surface name.');
      if (!store.exists(s)) {
        if (!session) throw refusal('UNKNOWN', `There is no surface called "${s}".`);
      }
      if (session && !store.read(s).session) store.patchMeta(s, { session });
      update(s, (st) => { st.openedAt = Date.now(); });
      await refreshSoon();
      if (!tracked.has(s)) await refreshSoon();
    },
    async setClosed(s, closed) {
      if (!store.exists(s)) throw refusal('UNKNOWN', `There is no surface called "${s}".`);
      update(s, (st) => { st.closedFor = closed ? store.read(s).session : null; st.openedAt = Date.now(); st.notice = null; });
      await refresh();
    },
    start() { link.start(); pollTimer = setInterval(poll, pollMs); },
    stop() { clearInterval(pollTimer); for (const timer of timers) clearTimeout(timer); link.stop(); },
  };
}
