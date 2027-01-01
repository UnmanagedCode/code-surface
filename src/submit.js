// Sends what the user entered: checks it against what the surface shows and what cc says now, and refuses what no longer holds.
import { isJudged, isOutdated, itemOf, keyAt, pickIs, placed, waitsAt } from '../shared/names.js';
import { written } from './ask.js';
import { PLUGIN_ID } from './cc.js';
import { isObject } from './context.js';
import { titlesOf } from './items.js';
import { approveText, plainParts, rejectText, said, str, unanswered } from './message.js';
import { DECIDED, isAsk, isPlan, pending } from './open.js';
import { refusal } from './refusals.js';

/** What a refusal calls the things it is about; a few are enough to find them. */
const some = (names) => `${names.slice(0, 3).map((n) => `“${n}”`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

/** `session(sid)`: the row of a live session, read afresh. `read(t, row)`: its events, and what was kept of it beside them. */
export function createSubmit({ store, link, tracked, finished, update, open, session, read, closeAsk, refresh }) {
  const { allKeys, allEntries, planProblem, questions, marked, unwritten } = open;
  return async function submit(s, sid, body) {
    const { plan } = body; const gone = new Set(store.state(s).sentDrafts);
    // Every draft carries the id of its last edit. One that already went out, from another tab or before a lost reply, is left out.
    const fresh = (k) => (Array.isArray(body[k]) ? body[k] : []).filter((d) => isObject(d) && d.ref && !gone.has(d.rev)).map((d) => ({ ...d, ref: str(d.ref) }));
    let [picks, ticks] = ['answers', 'ticks'].map(fresh);
    // Among the answers, one with a `question` is to cc's AskUserQuestion, any other a pick on a `choice`.
    const mine = picks.filter((d) => d.question !== undefined).map((d) => ({ ...d, question: str(d.question), picks: Array.isArray(d.picks) ? d.picks : [], words: str(d.words) })).filter((d) => d.picks.length || d.words);
    picks = picks.filter((d) => d.question === undefined);
    const comments = fresh('comments').map((d) => ({ ...d, about: isObject(d.about) ? d.about : undefined, place: d.place === undefined ? undefined : isObject(d.place) && str(d.place.ref) ? { ...d.place, ref: str(d.place.ref) } : null, text: str(d.text) })); let fields = fresh('fields').map((d) => ({ ...d, about: isObject(d.about) ? d.about : undefined, value: str(d.value) }));
    const text = gone.has(body.textRev) ? '' : str(body.text);
    if (!plan && !text && ![picks, mine, ticks, comments, fields].some((l) => l.length)) {
      if ([body.textRev, ...['answers', 'ticks', 'comments', 'fields'].flatMap((k) => (body[k] ?? []).map((d) => d?.rev))].some((rev) => gone.has(rev))) return { ok: true, repeated: true };
      throw refusal('INVALID', 'There is nothing to send.');
    }
    const t = tracked.get(s);
    if (!t) throw refusal('SESSION', finished(s) ? 'This surface is finished. Reopen it to send.' : 'Another surface is following this session. Reload this page to use this one.');

    // Read afresh from code-conductor, which does not check any of this itself.
    const row = await session(sid);
    if (!row) throw refusal('SESSION', 'The conductor session is not running.');
    // cc returns its latest events only, so what was kept of the session counts too.
    const { events, kept: heard } = await read(t, row);
    const latest = [events.findLast(isAsk), heard?.ask].reduce((x, y) => (y && !(x?._seq >= y._seq) ? y : x), undefined);
    // An answer goes only to the very question that cc waits on by what was just read, and only if the page was shown it as open.
    const { $ask: asking, $answer: answering } = store.meta(s).context;
    const stamped = (id) => heard?.stamp?.toolUseId === id || events.some((e) => e.kind === 'user_echo' && e.questionAnswer?.toolUseId === id);
    const waited = latest?.kind === 'user_question' && pending(row, latest) && !stamped(latest.toolUseId) && asking?.id === latest.toolUseId && answering?.waits ? asking : null;
    const questionOf = (d) => waited?.questions.find((x) => x.id === d.question);
    const fits = (d, x) => !!x && d.picks.every((id) => x.options.some((o) => o.id === id)) && (x.multiSelect || d.picks.length < 2);
    const st = store.state(s); const keys = allKeys(s); const asked = new Map(questions(s).map((x) => [x.ref, x]));

    if (plan) {
      const p = planProblem(st, keys, row, latest, plan) ?? (plan.key === keys[plan.item] ? null : 'The plan has a newer version than the one on your screen. Look at that first.');
      if (p) throw refusal('STALE', `Nothing was sent. ${p} What you wrote is still here.`);
      if (!DECIDED[plan.action]) throw refusal('INVALID', 'unknown plan action');
    }
    const shown = { keys, entries: allEntries(s) };
    // What is judged by data that waits is left out, and stays with the page.
    const { items } = store.read(s); const waits = (section) => (d) => isJudged(section, d) && waitsAt(items, d.ref); const kept = Object.entries({ answers: picks, ticks, fields }).flatMap(([section, all]) => all.filter(waits(section)).map((d) => ({ ...d, section })));
    const rest = (section, all) => all.filter((d) => !waits(section)(d)); picks = rest('answers', picks); ticks = rest('ticks', ticks); fields = rest('fields', fields);
    // A pick or tick counts for what it was made on, and a value from a list (`given`) for its field. Anything typed always goes, marked if what it is about has changed.
    const same = (d) => !!d.seen && d.seen === keyAt(keys, d.ref);
    const held = [...mine.filter((d) => !fits(d, questionOf(d))).map((d) => ({ ...d, section: 'answers' })), ...picks.filter((d) => !same(d) || asked.get(d.ref)?.said !== null).map((d) => ({ ...d, section: 'answers' })), ...ticks.filter((d) => !same(d)).map((d) => ({ ...d, section: 'ticks' }))];
    const how = (d) => (isObject(d.given) ? pickIs(d.given, shown.entries) : null); const changed = fields.filter((d) => how(d) === 'changed');
    const named = (l) => some(l.map((d) => str(d.label) || d.ref)); const at = ({ section = 'fields', key, ref }) => ({ section, key: key ?? ref });
    if (held.length || changed.length) throw refusal('STALE', `Nothing was sent: ${[held.length && `${named(held)} changed, was removed or was already answered since you entered it.`,
      changed.length && `${named(changed)} changed since you made your pick there. Open the item it is in, and look at the field again.`].filter(Boolean).join(' ')}`, { held: [...held, ...changed].map(at) });
    // One whose field is gone is left out, and the page is told.
    const lost = fields.filter((d) => how(d) === 'gone'); fields = fields.filter((d) => !lost.includes(d)); const left = [...kept, ...lost];
    if (left.length && !plan && !text && ![picks, mine, ticks, comments, fields].some((l) => l.length)) throw refusal('STALE', `Nothing was sent: ${[lost.length && `${named(lost)} ${lost.length > 1 ? 'are' : 'is'} no longer there.`, kept.length && `${named(kept)} ${kept.length > 1 ? 'wait' : 'waits'} for data.`].filter(Boolean).join(' ')}`, { held: left.map(at) });
    // Own words at a question are an answer: like a pick they go by the question alone, not by what is around it.
    for (const f of fields) if (asked.has(f.ref)) f.about = undefined;
    for (const d of [...comments, ...fields]) d.changed = isOutdated(d, shown);

    const answers = [...asked.values()].filter((x) => x.said === null).map((x) => {
      const chosen = x.data.options.filter((o) => picks.find((p) => p.ref === x.ref)?.picks?.includes(o.id));
      return { ref: x.ref, key: x.key, prompt: x.data.prompt, picks: chosen.map((o) => o.id), labels: chosen.map((o) => o.label), words: fields.find((f) => f.ref === x.ref && !f.changed)?.value ?? '' };
    }).filter((a) => a.labels.length || a.words);
    const order = Object.keys(keys); ticks.sort((a, b) => order.indexOf(a.ref) - order.indexOf(b.ref));
    const titles = Object.assign({}, ...Object.entries(store.read(s).items).map(([n, i]) => titlesOf(n, i)));
    // Question id → `{picks, words}` of what answers it here.
    const replies = Object.fromEntries((waited?.questions ?? []).flatMap((x) => { const d = mine.find((m) => m.question === x.id); return d ? [[x.id, { picks: x.options.filter((o) => d.picks.includes(o.id)).map((o) => o.id), words: d.words }]] : []; }));
    const paired = waited && written(waited.questions, replies);
    const plain = plainParts({ text, answers, comments: comments.filter((c) => c.text).map((c) => placed(c, keys)), ticks: ticks.map((x) => ({ ...x, of: keyAt(titles, x.ref) })), fields: fields.filter((f) => f.value && !answers.some((a) => a.ref === f.ref && !f.changed)) }, asking?.questions);
    if (!plan && !paired && !plain) throw refusal('INVALID', 'There is nothing to send.');
    // Any message ends cc's wait on a question.
    const message = plan ? (plan.action === 'approve' ? approveText : rejectText)(plain) : [paired, plain, waited && !paired && unanswered(waited.questions)].filter(Boolean).join('\n\n');

    // What is sent settles the marks it is about, if it was entered on what the conductor sent last, after it asked: what a file changed since makes no difference.
    const times = store.times(s); const paths = store.paths(s); const isAfter = (d, at) => !d.seen || same(d) || (d.itemAt >= keyAt(times, d.ref) && d.itemAt >= at);
    const about = [...picks, ...mine, ...ticks, ...comments.filter((c) => c.text), ...fields.filter((f) => f.value)];
    const settled = marked(s).filter(({ ref, at }) => [...about.filter((d) => isAfter(d, at)).map((d) => d.ref), ...(plan ? [plan.item] : [])].some((a) => `${a}/`.startsWith(`${ref}/`)));
    // What the user set in place of a value that the data gave: the conductor sees which of these it has not written yet.
    const values = Object.fromEntries(fields.filter((f) => f.start !== undefined).map((f) => [f.ref, { label: str(f.label) || f.ref, value: f.value, start: str(f.start), at: keyAt(times, f.ref), key: keyAt(shown.entries, f.ref), path: keyAt(paths, f.ref) ?? '' }]));

    const leavePlan = plan?.action === 'approve' && row.mode === 'plan';
    try {
      if (leavePlan) await link.request({ t: 'mode', id: row.id, mode: 'bypassPermissions' });
      // cc marks it as sent from this plugin's page. An answer to its question and a plan decision go without.
      await link.request({ t: 'prompt', id: row.id, text: message, ...(plan || paired ? {} : { plugin: PLUGIN_ID }) });
    } catch (e) {
      if (leavePlan) await link.request({ t: 'mode', id: row.id, mode: 'plan' }).catch((x) => console.error('could not restore plan mode:', x.message));
      throw refusal(e.code, e.code === 'UNSURE' ? 'This may or may not have reached the conductor. Check the session before you send it again. What you wrote is still here.' : `Nothing was sent: ${e.message}. What you wrote is still here.`);
    }
    if (paired) closeAsk(s, waited.id, paired, replies);
    // cc is in the turn that the message starts: read that now, or the page would say of the state from before it that it is the one after.
    await session(sid).catch(() => {});
    update(s, (now) => {
      now.answered = Object.fromEntries([...Object.entries(now.answered ?? {}).filter(([ref]) => keys[ref] || waitsAt(store.read(s).items, ref)), ...answers.map((a) => [a.ref, { key: a.key, said: said(a), picks: a.picks }])]);
      now.replied = Object.fromEntries([...Object.entries(now.replied ?? {}).filter(([ref]) => store.record(s, itemOf(ref))), ...settled.map(({ ref, at }) => [ref, at])]);
      now.values = Object.fromEntries(Object.entries({ ...unwritten(s), ...values }).filter(([, v]) => v.value !== v.start));
      if (plan && now.plan?.toolUseId === plan.toolUseId) now.plan.decided = plan.action;
      now.sentDrafts = [...(now.sentDrafts ?? []), ...[...picks, ...mine, ...ticks, ...comments, ...fields].map((d) => d.rev), body.textRev].filter(Boolean).slice(-1000);
      // The conductor may have updated the surface before the message was confirmed: then it is not waiting to be read.
      now.sent = now.spoke?.seq === st.spoke?.seq ? { at: Date.now() } : null;
      now.notice = null;
    });
    refresh();
    return { ok: true, text: message, ...(left.length ? { left: left.map(at) } : {}) };
  };
}
