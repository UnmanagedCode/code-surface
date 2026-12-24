// The core: follows each open surface's session, applies its blocks, reminds it, and sends the user's submits.
import { EventEmitter } from 'node:events';
import { NAME_RE, parseMarkdown } from './blocks.js';
import { approveText, ccAnswer, plainParts, rejectText, sameQuestion } from './message.js';
import { hash, plansOf, questionsOf } from './store.js';
import { isEcho, isPlan, isQuestion, isTurnEnd, MARKER, messageText, readTurn, startsTurn, turnEvents, whyStale } from './turns.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const questionHash = (d) => hash(JSON.stringify([d.prompt, !!d.multi, d.options.map((o) => [o.id, o.label])]));
export const refusal = (code, message) => Object.assign(new Error(message), { code });
const itemOf = (ref) => ref.split('/')[0];
const LOOK_BACK_PAGES = 20;
const latest = (events, test) => events.findLast(test) ?? null;

export function createSurfaces({ store, link, ccUrl, graceMs = 800, pollMs = 400, guide = 'docs/authoring.md' }) {
  const bus = new EventEmitter();
  const tracked = new Map(); // surface name → tracker
  const locks = new Map();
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
  async function refresh() {
    rows = await get('/api/instances');
    const bySession = new Map();
    for (const s of store.list()) {
      const st = store.state(s); const { session } = store.read(s);
      if (!session || !st.openedAt || st.closedFor === session) continue;
      const other = bySession.get(session);
      if (!other || store.state(other).openedAt < st.openedAt) bySession.set(session, s);
    }
    for (const [name, t] of tracked) if (bySession.get(t.sid) !== name) { clearTimeout(t.timer); tracked.delete(name); if (t.instId) link.post({ t: 'unsubscribe', id: t.instId }); }
    for (const [sid, name] of bySession) {
      const row = rowOf(sid);
      let t = tracked.get(name);
      if (!t) { t = { name, sid, row: null, instId: null, events: [], lastSeq: -1, live: false, base: store.ownStamps(name), touched: false, blockError: null, timer: null, seenStamps: store.ownStamps(name) }; tracked.set(name, t); }
      t.row = row;
      if (row && !row.conducted && (row.id !== t.instId || t.resubscribe)) {
        if (row.id !== t.instId) Object.assign(t, { instId: row.id, events: [], lastSeq: -1, live: false });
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
    else if (f.t === 'reset_snapshot') Object.assign(t, { events: [], lastSeq: -1, live: false });
    else if (f.t === 'snapshot') {
      const wasLive = t.live;
      const evs = (f.events ?? []).filter((e) => typeof e._seq === 'number');
      const fresh = evs.filter((e) => e._seq > t.lastSeq);
      t.events = [...t.events.filter((e) => !evs.length || e._seq < evs[0]._seq), ...evs];
      for (const ev of fresh) handle(t, ev, { late: true, watched: wasLive });
      t.live = true;
      t.history = lookBack(t).catch((e) => console.error('could not read older events:', e.message));
      changed(t.name);
    } else if (f.t === 'event' && typeof f.ev?._seq === 'number' && t.live) {
      if (f.ev._seq <= t.lastSeq) return;
      if (!/_delta$/.test(f.ev.kind)) t.events.push(f.ev);
      if (t.events.length > 6000) t.events.splice(0, 2000);
      handle(t, f.ev, { late: false, watched: true });
    }
  });

  function handle(t, ev, { late, watched }) {
    t.lastSeq = Math.max(t.lastSeq, ev._seq);
    const endedAt = () => {
      if (!late) return null;
      const end = t.events.find((e) => isTurnEnd(e) && e._seq > ev._seq);
      return end ? end.endedAt ?? 0 : null;
    };
    const text = messageText(ev);
    if (text) applyMarkdown(t, text, `${ev.msgId}:${ev.blockIdx}`, endedAt());
    if (isPlan(ev)) { applyMarkdown(t, ev.plan ?? '', `plan:${ev.toolUseId}`, endedAt(), ev); changed(t.name); }
    followAsk(t, ev, { late, endedAt: endedAt() });
    // A turn that ended while nobody watched is a baseline, never a reason to remind.
    if (isTurnEnd(ev) && watched) turnEnded(t, ev);
  }

  /** What one event does to the questions tied to an AskUserQuestion. The same for an event seen live, late or by looking back. */
  function followAsk(t, ev, { late, endedAt }) {
    if (isQuestion(ev)) {
      const key = `ask:${ev.toolUseId}`;
      if (!store.state(t.name).applied?.includes(key)) update(t.name, (st) => { remember(st, key); linkAsk(t, st, ev, endedAt); });
    }
    if (isEcho(ev) && ev.questionAnswer) update(t.name, (st) => {
      for (const [ref, a] of Object.entries(st.asks ?? {})) if (a.toolUseId === ev.questionAnswer.toolUseId) { (st.answered ??= {})[ref] = a.stamp; delete st.said?.[ref]; }
    });
    if (late && isTurnEnd(ev) && Object.keys(store.state(t.name).asks ?? {}).length) update(t.name, (st) => { reopenAsks(t, st, ev); });
  }

  /** cc's snapshot holds only its latest events. Reads further back for the AskUserQuestion of a choice that is still open. */
  async function lookBack(t) {
    const { instId } = t;
    let before = t.events[0]?._seq ?? 0;
    if (!before) return;
    const st = store.state(t.name);
    let prompts = Object.entries(store.read(t.name).items).flatMap(([n, item]) => Object.entries(questionsOf(n, item))
      .filter(([ref]) => st.answered?.[ref] !== item.stamp && !st.asks?.[ref]).map(([, d]) => d.prompt));
    const drop = (events) => { prompts = prompts.filter((p) => !events.some((e) => isQuestion(e) && e.questions.some((x) => sameQuestion(x?.question, p)))); };
    drop(t.events);
    const older = [];
    for (let i = 0; i < LOOK_BACK_PAGES && prompts.length && before > 0; i++) {
      const page = await get(`/api/instances/${instId}/events?before=${before}&limit=500`);
      const events = page.events.filter((e) => typeof e._seq === 'number' && e._seq < before);
      older.unshift(...events);
      drop(events);
      if (!page.hasMore || !(page.nextBefore < before)) break;
      before = page.nextBefore;
    }
    if (!older.some(isQuestion) || tracked.get(t.name) !== t || t.instId !== instId) return;
    t.events = [...older.filter((e) => e._seq < (t.events[0]?._seq ?? Infinity)), ...t.events];
    const ends = t.events.filter(isTurnEnd);
    for (const ev of [...t.events]) followAsk(t, ev, { late: true, endedAt: ends.find((e) => e._seq > ev._seq)?.endedAt ?? null });
  }

  const remember = (st, key) => { st.applied = [...(st.applied ?? []), key].slice(-1000); };
  function conductorSpoke(st) { st.sent = null; st.notice = null; }

  function applyMarkdown(t, text, key, endedAt, plan = null) {
    const { blocks, noChange } = parseMarkdown(text);
    if (!blocks.length && !noChange) return;
    const st = store.state(t.name);
    if (st.applied?.includes(key)) return;
    remember(st, key);
    const old = endedAt !== null && st.sent && endedAt < st.sent.at;
    if (noChange && !old) conductorSpoke(st);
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
  const pendingAsk = (row, events) => (row?.awaitingUser === 'question' && row.awaitingUserSource === 'tool' ? latest(events, isQuestion) : null);

  function planProblem(st, surface, row, events, { toolUseId, item }) {
    const p = st.plan;
    if (!p || p.toolUseId !== toolUseId) return 'This plan was replaced by a newer one.';
    if (!p.items[item] || surface.items[itemOf(item)]?.stamp !== p.items[item]) return 'What the surface shows is no longer the plan the conductor submitted.';
    if (!row) return 'The conductor session is not running.';
    if (latest(events, isPlan)?.toolUseId === toolUseId && row.awaitingUser === 'plan' && row.awaitingUserSource === 'tool') return null;
    return whyStale(events, toolUseId, 'plan') ?? 'The conductor is no longer waiting for a decision on this plan: a new turn started.';
  }

  function questionProblem(st, surface, row, events, ref, seenHash) {
    const item = surface.items[itemOf(ref)];
    const data = item && questionsOf(itemOf(ref), item)[ref];
    if (!data) return 'This question is no longer on the surface.';
    if (seenHash !== undefined && questionHash(data) !== seenHash) return `The question "${data.prompt}" changed after you answered it.`;
    if (st.answered?.[ref] === item.stamp) return `The question "${data.prompt}" was already answered.`;
    const ask = st.asks?.[ref];
    if (ask?.stamp === item.stamp && pendingAsk(row, events)?.toolUseId !== ask.toolUseId) {
      return whyStale(events, ask.toolUseId, 'question') ?? 'The conductor is no longer waiting for this answer: a new turn started.';
    }
    return null;
  }

  /**
   * Ties each open choice that asks one of an AskUserQuestion's questions, in the same words, to it, so that answering it
   * elsewhere closes the choice. `endedAt`, for a turn seen late, leaves out what was put up after that turn. True if any is shown.
   */
  function linkAsk(t, st, ask, endedAt = null) {
    let shown = false;
    for (const [n, item] of Object.entries(store.read(t.name).items)) {
      if (endedAt && item.mtime > endedAt + 1) continue;
      for (const [ref, d] of Object.entries(questionsOf(n, item))) {
        if (st.answered?.[ref] === item.stamp || !ask.questions.some((x) => sameQuestion(x?.question, d.prompt))) continue;
        (st.asks ??= {})[ref] = { toolUseId: ask.toolUseId, stamp: item.stamp };
        shown = true;
      }
    }
    return shown;
  }

  /** At the end of a later turn, a choice whose AskUserQuestion was overtaken unanswered, and which still stands, is open again. */
  function reopenAsks(t, st, end) {
    const inTurn = new Set(turnEvents(t.events, end).filter(isQuestion).map((e) => e.toolUseId));
    const pending = pendingAsk(t.row, t.events)?.toolUseId;
    for (const [ref, a] of Object.entries(st.asks ?? {})) {
      const later = t.events.some((e) => isQuestion(e) && e.toolUseId === a.toolUseId && e._seq > end._seq);
      if (!inTurn.has(a.toolUseId) && !later && a.toolUseId !== pending) delete st.asks[ref];
    }
  }

  const openQuestions = (t, st, surface) => Object.entries(surface.items).flatMap(([n, i]) => Object.keys(questionsOf(n, i)))
    .filter((ref) => !questionProblem(st, surface, t.row, t.events, ref));

  // ── The end of a turn ──
  function turnEnded(t, end) {
    const endStamps = store.ownStamps(t.name);
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { evaluate(t, end, endStamps).catch((e) => console.error('turn check failed:', e)); }, graceMs);
  }

  async function evaluate(t, end, endStamps) {
    if (tracked.get(t.name) !== t) return;
    await refreshSoon();
    const started = () => t.events.some((e) => e._seq > end._seq && startsTurn(e));
    const stamps = started() ? endStamps : store.ownStamps(t.name);
    const turn = readTurn(t.events, end);
    const updated = t.touched || !same(t.base, stamps);
    const st = store.state(t.name);
    const askShown = turn.question && !started() ? linkAsk(t, st, turn.question) : false;
    reopenAsks(t, st, end);
    if (updated || turn.noChange) conductorSpoke(st);
    const surface = store.read(t.name);
    const planShown = turn.plan && st.plan?.toolUseId === turn.plan.toolUseId;
    const unshown = turn.plan && !planShown ? 'plan'
      : turn.question && !askShown ? 'question'
      : turn.textAsk && !openQuestions(t, st, surface).length ? 'question' : null;
    const problem = unshown ?? (!updated && !turn.noChange ? 'nothing' : null);
    const { blockError } = t;
    Object.assign(t, { base: stamps, touched: false, blockError: null });
    save(t.name, st);
    if (!problem || started()) return;
    const giveUp = (why) => update(t.name, (s) => { s.notice = { at: Date.now(), message: why }; });
    const what = problem === 'nothing' ? 'The last turn ended without an update here.' : `The conductor asked a ${problem} that is not shown here.`;
    if (turn.failed) return void giveUp('The last turn failed or was interrupted.');
    if (turn.reminded) return void giveUp(what);

    await locked(t.sid, async () => {
      rows = await get('/api/instances');
      const row = rowOf(t.sid);
      if (tracked.get(t.name) !== t || store.state(t.name).closedFor === t.sid) return;
      if (!row || row.status !== 'idle' || started()) return;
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

    await t.history;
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
      const problems = answers.map((a) => questionProblem(st, surface, row, events, String(a.ref), a.hash)).filter(Boolean);
      if (plan) { const p = planProblem(st, surface, row, events, plan); if (p) problems.unshift(p); }
      if (problems.length) throw refusal('STALE', `Nothing was sent. ${[...new Set(problems)].join(' ')} What you wrote is still here.`);
      return surface;
    };

    let now = await look();
    const ask = pendingAsk(now.row, now.events);
    if (ask) update(s, (st) => { linkAsk(t, st, ask); });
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
      // Any message from the user settles the AskUserQuestion in cc; a question left unanswered stays open on its own.
      if (ask) for (const [ref, a] of Object.entries(st.asks ?? {})) if (a.toolUseId === ask.toolUseId) delete st.asks[ref];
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
    for (const [n, item] of Object.entries(surface.items)) for (const [ref, d] of Object.entries(questionsOf(n, item))) {
      questions[ref] = { hash: questionHash(d), answered: st.answered?.[ref] === item.stamp, said: st.said?.[ref] ?? null, problem: t?.live ? questionProblem(st, surface, row, events, ref) : null };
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
    stop() { clearInterval(pollTimer); for (const t of tracked.values()) clearTimeout(t.timer); link.stop(); },
  };
}
