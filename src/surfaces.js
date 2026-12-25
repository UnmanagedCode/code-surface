// The core: follows each open surface's session, applies its plan blocks, reminds it, and sends the user's submits.
import { EventEmitter } from 'node:events';
import { itemOf, keyAt } from '../shared/names.js';
import { readBlocks } from './blocks.js';
import { hash, isObject, keysOf, markedOf, questionsOf, titlesOf } from './items.js';
import { approveText, ccAnswer, plainParts, questionIndex, rejectText, said } from './message.js';
import { refusal } from './refusals.js';
import { problemLine } from './updates.js';
import { placeIn } from './workshop/positions.js';

export const MARKER = '[Surface app: automatic message, not from the user]';
/** How long cc may take to confirm a reminder. */
export const REMIND_TIMEOUT_MS = 10_000;
const DECIDED = { approve: 'You approved this plan.', reject: 'You sent this plan back.' };
const isAsk = (ev) => (ev.kind === 'plan_request' || (ev.kind === 'user_question' && Array.isArray(ev.questions))) && !ev.parentToolUseId;
const isPlan = (ev) => ev.kind === 'plan_request';
const isTurnEnd = (ev) => ev.kind === 'turn_end' && !ev.parentToolUseId;
/** The plan or question that cc is waiting on, when the session's latest one is `ask`. */
const pending = (row, ask) => (row?.awaitingUserSource === 'tool' && ask && (row.awaitingUser === 'plan') === isPlan(ask) ? ask : null);
const str = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim();
/** What a refusal calls the things it is about; a few are enough to find them. */
const some = (names) => `${names.slice(0, 3).map((n) => `“${n}”`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

export function createSurfaces({ store, updates, link, ccUrl, cacheDir, graceMs = 800 }) {
  const bus = new EventEmitter();
  /** Surface name → `{name, sid, row, instId, live, lastSeq, ask, lastEnd, interrupted, reminded, applying}`. `ask` is the session's latest plan or question. */
  const tracked = new Map();
  const locks = new Map();
  let rows = [];

  const get = async (p) => {
    const r = await fetch(`${ccUrl}${p}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw refusal('OFFLINE', `code-conductor answered ${r.status}`);
    return r.json();
  };
  /** Sends the session a message as this plugin's own. Code `UNSURE`: it may have arrived, so it must not be sent again. */
  const sendAsPlugin = async (sessionId, text) => {
    let r; let out;
    try {
      r = await fetch(`${ccUrl}/mcp/tools/send_prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(REMIND_TIMEOUT_MS), body: JSON.stringify({ sessionId, text, plugin: 'code-surface' }) });
      out = await r.json();
    } catch (e) { throw refusal('UNSURE', `code-conductor did not confirm it: ${e.message}`); }
    if (!r.ok || out?.ok === false) throw refusal('REFUSED', `code-conductor refused: ${out?.reason ?? out?.code ?? r.status}`); // a refusal of the tool itself is a 200
  };
  const locked = (key, fn) => {
    const run = (locks.get(key) ?? Promise.resolve()).then(fn);
    locks.set(key, run.catch(() => {}));
    return run;
  };
  const changed = (s) => bus.emit('change', s);
  const update = (s, fn) => { const st = store.state(s); fn(st); store.saveState(s, st); changed(s); };
  const rowOf = (sid) => rows.find((r) => r.sessionId === sid && r.status !== 'exited' && r.status !== 'crashed') ?? null;
  const finished = (s) => { const { session } = store.meta(s); return !!session && store.state(s).finishedFor === session; };
  /** What the conductor should hear and has not: it goes with the next tool answer. */
  const tell = (s, problems) => update(s, (st) => { st.problems = [...(st.problems ?? []).filter((p) => !problems.some((n) => n.at === p.at && n.message === p.message)), ...problems].slice(-50); });
  /** The conductor called the tool or presented a block, `at` this place in cc's events, `{id, seq}`: the one fact that the check at a turn's end looks at. */
  const spoke = (s, at) => update(s, (st) => { st.spoke = at; st.sent = null; st.notice = null; });

  // ── Which surfaces to follow ──
  /** Another process, or a history that cc numbers from 0 again. */
  const startOver = (t, live) => Object.assign(t, { live, lastSeq: -1, ask: null, lastEnd: null, interrupted: -1, reminded: false });
  /** Where the conductor spoke says nothing in events that are numbered anew. */
  const renumbered = (t, live) => { startOver(t, live); update(t.name, (st) => { delete st.spoke; }); };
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
  });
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
    t.applying = locked(`surface:${s}`, async () => {
      if (store.state(s).applied === ev.toolUseId) return;
      const plans = []; const problems = []; const refused = [];
      for (const b of blocks) {
        const error = b.error ?? (b.value.surface && b.value.surface !== s ? `it names the surface "${b.value.surface}", but this session's surface is "${s}"` : null);
        try {
          if (error) throw new Error(error);
          const r = await updates.apply(s, b.value);
          plans.push(...r.plans); problems.push(...r.notes);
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
    }).catch((e) => console.error('a plan could not be applied:', e));
  }

  // ── What is open ──
  /** Address → content key, of everything the surface shows now. */
  const allKeys = (s) => { const { items } = store.read(s); return Object.assign({}, ...Object.entries(items).map(([n, i]) => keysNow(s, n, i))); };
  const keysNow = (s, name, item) => (item.waiting ? {} : keysOf(name, item, store.record(s, name).components));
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
  /** The addresses of the plans that can be decided now. */
  const openPlans = (s, row, ask) => { const st = store.state(s); const keys = allKeys(s); return Object.keys(st.plan?.items ?? {}).filter((item) => !planProblem(st, keys, row, ask, { toolUseId: st.plan.toolUseId, item })); };
  /** Every address that the conductor marked, with when its item was sent: `[{ref, at}]`. */
  const marked = (s) => Object.entries(store.read(s).items).flatMap(([n, i]) => (i.waiting ? [] : markedOf(n, i).map((ref) => ({ ref, at: store.record(s, n).at }))));
  /** What waits on the user: open questions, plans to decide, and what the conductor marked, until something about it was sent. */
  function needs(s) {
    if (finished(s)) return [];
    const t = tracked.get(s); const { replied = {} } = store.state(s);
    return [...new Set([...questions(s).filter((x) => x.said === null).map((x) => x.ref), ...openPlans(s, t?.row, t?.ask), ...marked(s).filter((x) => replied[x.ref] !== x.at).map((x) => x.ref)])];
  }
  const isShown = (s, row, ask) => (isPlan(ask) ? openPlans(s, row, ask).length > 0 : questions(s).some((x) => x.said === null && questionIndex(ask.questions, x.data.prompt) >= 0));

  // ── Reminders ──
  function turnEnded(t, before) {
    const end = t.lastEnd; const { spoke: spoken } = store.state(t.name);
    const about = { silent: !!before && !(spoken?.id === t.instId && spoken.seq >= before._seq), failed: end.isError === true || (end.subtype ?? 'success') !== 'success' || t.interrupted > (before?._seq ?? -1), reminded: t.reminded };
    t.reminded = false;
    setTimeout(() => remind(t, about), graceMs).unref();
  }
  /**
   * Sends the session what it must hear, if there is something and it is idle: that its last turn was silent, that it waits on
   * something the surface does not show, or that a part failed on the page or a plan's block was refused. Nothing while an ask that is shown
   * waits: the next step is the user's. A reminder leaves cc waiting on the ask it is about, so each ask is reminded about once. A turn that was itself a reminder is followed by a notice instead.
   */
  async function remind(t, { silent = false, failed = false, reminded = false } = {}) {
    const { lastEnd } = t; const s = t.name;
    await t.applying;
    await locked(t.sid, async () => {
      if (!link.isOpen()) return;
      rows = await get('/api/instances');
      const row = rowOf(t.sid);
      if (tracked.get(s) !== t || t.lastEnd !== lastEnd || row?.status !== 'idle' || t.row?.status !== 'idle') return;
      const open = pending(row, t.ask); const broken = (store.state(s).problems ?? []).filter((p) => p.due);
      if (open && isShown(s, row, open)) return;
      const ask = open?.toolUseId === store.state(s).remindedAsk ? null : open;
      if (!ask && !silent && !broken.length) return;
      const what = ask && (isPlan(ask) ? 'plan' : 'question');
      const why = what ? `The conductor ${what === 'plan' ? 'presented' : 'asked'} a ${what} that is not shown here.` : silent ? 'The last turn ended without an update here.' : 'A part of this surface does not work.';
      const giveUp = (message) => update(s, (st) => { st.notice = { message }; });
      if (failed) return void giveUp('The last turn failed or was interrupted.');
      if ((reminded && !broken.length) || row.overageStoppedUnarmed || row.overageActive) return void giveUp(why);
      const faults = broken.length ? [`Something you sent to the surface "${s}" does not work:`, ...broken.map(problemLine)] : [];
      const lines = what ? [
        `Your last turn ended on a ${what} that the surface "${s}" does not show, so the user cannot see it. This message is NOT the user's answer${what === 'plan' ? ' or approval' : ''}.`, ...faults,
        what === 'plan' ? 'Present the plan again: call ExitPlanMode with a ```surface block holding a "plan" item inside the plan text.'
          : 'Present the question again on the surface as a "choice" with the same question text, then end your turn and wait.',
      ] : broken.length ? [...faults, 'Correct it with update_surface now.']
        : [`Your last turn ended without updating the surface "${s}", which is where the user is looking.`, 'Call update_surface now with what changed, or with no_change: true.'];
      t.reminded = true;
      if (broken.length) update(s, (st) => { for (const p of st.problems) delete p.due; });
      try { await sendAsPlugin(t.sid, [MARKER, ...lines, 'Do nothing else for this message.'].join('\n')); } catch (e) {
        giveUp(`${why} ${e.code === 'UNSURE' ? 'The reminder may not have arrived' : 'The reminder could not be sent'}: ${e.message}`);
        if (e.code !== 'UNSURE') { t.reminded = false; return; } // it starts no turn
      }
      if (ask) update(s, (st) => { st.remindedAsk = ask.toolUseId; });
    }).catch((e) => console.error('a reminder failed:', e.message));
  }
  const placeOf = (s, stack) => placeIn(cacheDir, (n, v) => store.componentSource(s, n, v), stack);
  const problemOf = (s, { at, message, stack }) => ({ at: str(at).slice(0, 200) || 'page', message: `In the user's browser: ${str(message).slice(0, 1000)}`, ...placeOf(s, stack) });
  /** A part of the item failed on a page, in the version `key`. The session hears of each version once. */
  function failed(s, body) {
    const name = itemOf(body.at); const r = store.record(s, name);
    if (!r) return tell(s, [problemOf(s, body)]); // the example of a proposal
    if (r.failed === body.key || allKeys(s)[name] !== body.key) return;
    store.putRecord(s, name, { ...r, failed: body.key });
    tell(s, [{ ...problemOf(s, body), due: true }]);
    if (tracked.has(s)) void remind(tracked.get(s));
  }
  /** Something went wrong that leaves the page as it is: an error in a handler, or a download that failed. */
  function noted(s, body) { const p = problemOf(s, body); if (!body.stack || p.where) tell(s, [p]); }

  // ── The user's submit ──
  async function submitLocked(s, sid, body) {
    const { plan } = body; const gone = new Set(store.state(s).sentDrafts);
    // Every draft carries the id of its last edit. One that already went out, from another tab or before a lost reply, is left out.
    const fresh = (k) => (Array.isArray(body[k]) ? body[k] : []).filter((d) => isObject(d) && d.ref && !gone.has(d.rev)).map((d) => ({ ...d, ref: str(d.ref) }));
    const [picks, ticks] = ['answers', 'ticks'].map(fresh);
    const comments = fresh('comments').map((d) => ({ ...d, text: str(d.text) })); const fields = fresh('fields').map((d) => ({ ...d, value: str(d.value) }));
    const text = gone.has(body.textRev) ? '' : str(body.text);
    if (!plan && !text && ![picks, ticks, comments, fields].some((l) => l.length)) {
      if ([body.textRev, ...['answers', 'ticks', 'comments', 'fields'].flatMap((k) => (body[k] ?? []).map((d) => d?.rev))].some((rev) => gone.has(rev))) return { ok: true, repeated: true };
      throw refusal('INVALID', 'There is nothing to send.');
    }
    const t = tracked.get(s);
    if (!t) throw refusal('SESSION', finished(s) ? 'This surface is finished. Reopen it to send.' : 'Another surface is following this session. Reload this page to use this one.');

    // Read afresh from code-conductor, which does not check any of this itself.
    rows = await get('/api/instances');
    const row = rowOf(sid);
    if (!row) throw refusal('SESSION', 'The conductor session is not running.');
    const latest = (await get(`/api/instances/${row.id}/events`)).events.findLast(isAsk) ?? t.ask;
    const st = store.state(s); const keys = allKeys(s); const asked = new Map(questions(s).map((x) => [x.ref, x]));

    if (plan) {
      const p = planProblem(st, keys, row, latest, plan) ?? (plan.key === keys[plan.item] ? null : 'The plan has a newer version than the one on your screen. Look at that first.');
      if (p) throw refusal('STALE', `Nothing was sent. ${p} What you wrote is still here.`);
      if (!DECIDED[plan.action]) throw refusal('INVALID', 'unknown plan action');
    }
    // A pick or tick counts for what it was made on; anything typed always goes, marked if that has changed.
    const same = (d) => !!d.seen && d.seen === keyAt(keys, d.ref);
    const held = [...picks.filter((d) => !same(d) || asked.get(d.ref)?.said !== null).map((d) => ({ ...d, section: 'answers' })), ...ticks.filter((d) => !same(d)).map((d) => ({ ...d, section: 'ticks' }))];
    if (held.length) throw refusal('STALE', `Nothing was sent: ${some(held.map((d) => str(d.label) || d.ref))} changed, was removed or was already answered since you entered it.`, { held: held.map(({ section, key, ref }) => ({ section, key: key ?? ref })) });
    for (const d of [...comments, ...fields]) d.changed = !!d.seen && !same(d);

    const answers = [...asked.values()].filter((x) => x.said === null).map((x) => ({ ref: x.ref, key: x.key, prompt: x.data.prompt,
      labels: x.data.options.filter((o) => picks.find((p) => p.ref === x.ref)?.picks?.includes(o.id)).map((o) => o.label),
      words: fields.find((f) => f.ref === x.ref && !f.changed)?.value ?? '' })).filter((a) => a.labels.length || a.words);
    const order = Object.keys(keys); ticks.sort((a, b) => order.indexOf(a.ref) - order.indexOf(b.ref));
    const ask = pending(row, latest);
    const cc = ask && !isPlan(ask) ? ccAnswer(ask.questions, answers) : { text: null, left: answers };
    const titles = Object.assign({}, ...Object.entries(store.read(s).items).map(([n, i]) => titlesOf(n, i)));
    const plain = plainParts({ text, answers: cc.left, comments: comments.filter((c) => c.text), ticks: ticks.map((x) => ({ ...x, of: keyAt(titles, x.ref) })), fields: fields.filter((f) => f.value && !answers.some((a) => a.ref === f.ref && !f.changed)) });
    const message = plan ? (plan.action === 'approve' ? approveText : rejectText)(plain) : [cc.text, plain].filter(Boolean).join('\n\n');
    if (!message) throw refusal('INVALID', 'There is nothing to send.');

    // What is sent settles the marks it is about, if it was entered on what the conductor sent last: what a file changed since makes no difference.
    const about = [...picks, ...ticks, ...comments.filter((c) => c.text), ...fields.filter((f) => f.value)].filter((d) => !d.changed || d.itemAt === store.record(s, itemOf(d.ref))?.at).map((d) => d.ref).concat(plan ? plan.item : []);
    const settled = marked(s).filter(({ ref }) => about.some((a) => `${a}/`.startsWith(`${ref}/`)));

    const leavePlan = plan?.action === 'approve' && row.mode === 'plan';
    try {
      if (leavePlan) await link.request({ t: 'mode', id: row.id, mode: 'bypassPermissions' });
      await link.request({ t: 'prompt', id: row.id, text: message });
    } catch (e) {
      if (leavePlan) await link.request({ t: 'mode', id: row.id, mode: 'plan' }).catch((x) => console.error('could not restore plan mode:', x.message));
      throw refusal(e.code, e.code === 'UNSURE' ? 'This may or may not have reached the conductor. Check the session before you send it again. What you wrote is still here.' : `Nothing was sent: ${e.message}. What you wrote is still here.`);
    }
    update(s, (now) => {
      now.answered = Object.fromEntries([...Object.entries(now.answered ?? {}).filter(([ref]) => keys[ref]), ...answers.map((a) => [a.ref, { key: a.key, said: said(a) }])]);
      now.replied = Object.fromEntries([...Object.entries(now.replied ?? {}).filter(([ref]) => store.record(s, itemOf(ref))), ...settled.map(({ ref, at }) => [ref, at])]);
      if (plan && now.plan?.toolUseId === plan.toolUseId) now.plan.decided = plan.action;
      now.sentDrafts = [...(now.sentDrafts ?? []), ...[...picks, ...ticks, ...comments, ...fields].map((d) => d.rev), body.textRev].filter(Boolean).slice(-1000);
      // The conductor may have updated the surface before the message was confirmed: then it is not waiting to be read.
      now.sent = now.spoke?.seq === st.spoke?.seq ? { at: Date.now() } : null;
      now.notice = null;
    });
    refreshSoon();
    return { ok: true, text: message };
  }

  // ── For the page ──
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
    return { kind, title, data, keys: keysNow(s, name, item), components: store.record(s, name).components, ...(waiting ? { waiting, absent } : {}), ...(sources.length ? { sources } : {}) };
  }
  /** A template's example items are drawn as the parts of one page. */
  function proposalView(p) {
    const spec = !p.example ? null : p.type === 'component' ? p.example : { kind: 'page', data: { parts: p.order.map((n) => ({ id: n, ...p.example[n] })) } };
    return { id: p.id, hash: p.hash, type: p.type, name: p.name, description: p.description, guide: p.guide, scope: p.project ? `the project ${p.project}` : 'all projects',
      parts: p.parts, drawn: spec && { kind: spec.kind, title: spec.title, data: spec.data ?? {}, keys: { [`proposal:${p.id}`]: hash([p.hash]) }, components: p.components } };
  }

  const known = (s) => { if (!store.exists(s)) throw refusal('NO_SURFACE', `There is no surface called "${s}".`); };
  return {
    bus, view, questions, tracked, tell, finished, changed, failed, noted, update, spoke, refresh: refreshSoon,
    locked: (s, fn) => locked(`surface:${s}`, fn),
    async submit(s, body) {
      const sid = store.read(s).session;
      if (!sid) throw refusal('SESSION', 'This surface has no conductor session.');
      return locked(sid, () => submitLocked(s, sid, body));
    },
    /** The row of a live session, read afresh. */
    async session(sid) { rows = await get('/api/instances'); return rowOf(sid); },
    /** The place in cc's events that a tool call of this session has now: not before the end of the last turn, and before the end of its own. */
    async place(sid) { const { id } = rowOf(sid); return { id, seq: (await get(`/api/instances/${id}/events?limit=1`)).events.at(-1)?._seq ?? -1 }; },
    isLive: (sid) => !!rowOf(sid),
    /** The surface this session works on now, or null. */
    activeOf: (sid) => store.list().find((s) => store.meta(s).session === sid && !finished(s)) ?? null,
    takeProblems(s) { const { problems = [] } = store.state(s); if (problems.length) update(s, (st) => { st.problems = []; }); return problems; },
    /** Whether the session is idle and something here is for the user to decide. */
    waitsForUser: (s) => tracked.get(s)?.row?.status === 'idle' && needs(s).length > 0,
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
