// Criteria 3, 10, 11 and 12: what goes out in the user's name is what they meant, once, and only while it is wanted.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, rig, settle, sleep, text, until } from '../rig.mjs';

const QUESTION = { question: 'Which store?', multiSelect: false, options: [{ label: 'SQLite' }, { label: 'Files' }] };

test('a message goes out as the user typed it, once per submit id, and is marked sent until the conductor updates', async (t) => {
  const r = await rig(t);
  await r.put({ w: r.file('w.json', text('worker')) });
  await r.post('submit', { submitId: 'x', text: 'hello' });
  const again = await r.post('submit', { submitId: 'x', text: 'hello' });
  assert.equal(again.repeated, true);
  assert.deepEqual(r.cc.prompts(), ['hello']);
  assert.ok(r.view().sent);
  r.file('w.json', text('later')); await until('the file', () => r.view().items.w.data.text === 'later');
  assert.ok(r.view().sent, "a worker's file does not clear it");
  await r.put({ a: text('answer') });
  await until('the mark to clear', () => !r.view().sent);
});

test('"no change" also clears the sent mark', async (t) => {
  const r = await rig(t);
  await r.submit({ text: 'hello' });
  await r.quiet();
  await until('the mark to clear', () => !r.view().sent);
});

test('comments, answers, ticks and fields go out as one message that names each element', async (t) => {
  const r = await rig(t, { items: { q: choice(), f: { kind: 'comment', data: { prompt: 'Name' } }, tbl: { kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Risk' }], rows: [{ id: 'l', name: 'Lock-in' }] } } } });
  const res = await r.submit({ text: 'Overall fine.', answers: [{ ref: 'q', seen: r.seen('q'), picks: ['sqlite'], note: 'for now' }],
    comments: [{ ref: 'opts/a', label: 'Option A', text: 'too slow' }, { ref: 'opts', label: 'Options', quote: 'third row', text: 'why?' }],
    ticks: [{ ref: 'tbl', label: 'Risks', rows: ['Lock-in'], ids: ['l'], seen: r.seen('tbl', ['l']) }], fields: [{ ref: 'f', label: 'Name', value: 'Bob', seen: r.seen('f') }] });
  assert.equal(res.ok, true);
  assert.equal(r.cc.prompts().length, 1);
  const m = r.cc.prompts()[0];
  for (const part of ['Overall fine.', 'My answer to "Which store?" (q): SQLite. Note: for now', 'On "Option A" (opts/a): too slow', 'On "third row" in Options (opts): why?', 'Ticked in "Risks" (tbl): Lock-in', '"Name" (f): Bob']) assert.ok(m.includes(part), part);
});

test('a refused or lost send says so; one that arrived unconfirmed counts as sent', async (t) => {
  const r = await rig(t);
  r.cc.hooks.prompt = () => 'refuse';
  assert.match((await r.submit({ text: 'a' })).error, /Nothing was sent: .*not now/);
  assert.equal(r.view().sent, null);
  r.cc.hooks.prompt = () => 'arrive-unconfirmed';
  assert.equal((await r.submit({ text: 'b' })).ok, true);
  await until('reconnect', () => r.cc.sockets.size === 1);
  r.cc.hooks.prompt = () => 'vanish';
  const lost = await r.submit({ text: 'c' });
  assert.equal(lost.code, 'UNSURE');
  assert.match(lost.error, /may or may not/);
});

test('with an AskUserQuestion pending the answer is in cc\'s own format, whatever else goes with it', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() }), () => r.cc.ask([QUESTION])); await settle();
  await r.submit({ text: 'Thanks', answers: [{ ref: 'q', seen: r.seen('q'), picks: ['sqlite'], note: 'for now' }] });
  assert.equal(r.cc.prompts()[0], 'Answer to "Which store?": "SQLite" (note: "for now")\n\nThanks');
});

test('several pending questions are answered together; one without an answer says so', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q1: choice(), q2: choice('Which tags?', ['A', 'B'], { multi: true }) }),
    () => r.cc.ask([QUESTION, { question: 'Which tags?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }, { question: 'Other?', options: [] }])); await settle();
  await r.submit({ answers: [{ ref: 'q2', seen: r.seen('q2'), picks: ['a', 'b'] }, { ref: 'q1', seen: r.seen('q1'), picks: [], other: 'Redis' }] });
  assert.equal(r.cc.prompts()[0], 'My answers:\n1. "Which store?": (own answer) "Redis"\n2. "Which tags?": "A", "B"\n3. "Other?": (no answer)');
});

test('without one pending the answer is plain text naming the question, and cannot be given twice', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() })); await settle();
  const answer = { answers: [{ ref: 'q', seen: r.seen('q'), picks: ['files'] }] };
  await r.submit(answer);
  assert.equal(r.cc.prompts()[0], 'My answer to "Which store?" (q): Files');
  const twice = await r.submit(answer);
  assert.equal(twice.code, 'STALE');
  assert.match(twice.error, /already answered/);
  assert.equal(r.cc.prompts().length, 1);
  r.cc.end(); await r.cc.turn(() => r.put({ q: choice() })); await settle();
  assert.equal((await r.submit(answer)).ok, true, 'the same question asked again can be answered again');
});

test('a question that changed, went away or was answered in chat is refused, and nothing in that submit is sent', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() }), () => r.cc.ask([QUESTION])); await settle();
  const seen = r.seen('q');
  const send = () => r.submit({ text: 'also this', answers: [{ ref: 'q', seen, picks: ['files'] }] });
  await r.put({ q: choice('Which store?', ['SQLite', 'Postgres']) });
  assert.match((await send()).error, /changed after you answered it/);
  await r.put({ q: choice() });
  await until('the original question', () => r.seen('q') === seen);
  r.cc.end(); await settle();
  const ask = r.cc.events.find((e) => e.kind === 'user_question').toolUseId;
  r.app.surfaces.bus.emit('change', 'demo');
  await r.cc.turn(() => r.put({ q: choice() }), () => r.cc.ask([QUESTION])); await settle();
  const second = r.cc.events.findLast((e) => e.kind === 'user_question').toolUseId;
  assert.notEqual(ask, second);
  r.cc.echo('Answer to "Which store?": "SQLite"');
  assert.match((await send()).error, /already answered/);
  await r.put({ q: text('gone') });
  assert.match((await send()).error, /no longer on the surface/);
  assert.deepEqual(r.cc.prompts(), []);
});

test('a message without the answer leaves the question open, as plain text', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() }), () => r.cc.ask([QUESTION])); await settle();
  await r.submit({ text: 'What is the difference?' });
  r.cc.say('Speed.'); await r.quiet(); r.cc.end(); await settle();
  await r.submit({ answers: [{ ref: 'q', seen: r.seen('q'), picks: ['files'] }] });
  assert.equal(r.cc.prompts().at(-1), 'My answer to "Which store?" (q): Files');
});

test('cc\'s answer format carries only an answer to that very question; the one left unanswered stays open, as plain text', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ tests: choice('Which tests?', ['Unit', 'E2E']) })); await settle();
  await r.cc.turn(() => r.put({ store: choice() }), () => r.cc.ask([QUESTION])); await settle();
  await r.submit({ answers: [{ ref: 'tests', seen: r.seen('tests'), picks: ['unit'] }] });
  assert.equal(r.cc.prompts().at(-1), 'My answer to "Which tests?" (tests): Unit');
  assert.equal(r.view().questions.store.answered, false);
  assert.equal(r.view().questions.store.problem, null);
  r.cc.end(); await settle();
  await r.submit({ answers: [{ ref: 'store', seen: r.seen('store'), picks: ['files'] }] });
  assert.equal(r.cc.prompts().at(-1), 'My answer to "Which store?" (store): Files');
});

test('answers to the pending question and to another one go out together, each under its own question', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ tests: choice('Which tests?', ['Unit', 'E2E']), store: choice() }), () => r.cc.ask([QUESTION])); await settle();
  await r.submit({ answers: [{ ref: 'tests', seen: r.seen('tests'), picks: ['unit'] }, { ref: 'store', seen: r.seen('store'), picks: ['files'] }] });
  assert.equal(r.cc.prompts()[0], 'Answer to "Which store?": "Files"\n\nMy answer to "Which tests?" (tests): Unit');
});

test('a draft that already went out is left out of a later message, whichever tab sends it', async (t) => {
  const r = await rig(t);
  const c = { ref: 'a', label: 'A', text: 'slow', rev: 'r1' };
  const [one, two] = await Promise.all([r.submit({ text: 'hello', textRev: 'r0', comments: [c] }), r.submit({ text: 'hello', textRev: 'r0', comments: [c] })]);
  assert.equal(one.ok && two.ok, true);
  assert.equal(r.cc.prompts().length, 1);
  await r.submit({ text: 'hello', textRev: 'r0', comments: [c, { ref: 'b', label: 'B', text: 'new', rev: 'r2' }] });
  assert.equal(r.cc.prompts()[1], 'On "B" (b): new');
  r.cc.hooks.prompt = () => 'refuse';
  await r.submit({ text: 'later', textRev: 'r3' });
  r.cc.hooks.prompt = null;
  await r.submit({ text: 'later', textRev: 'r3' });
  assert.equal(r.cc.prompts().at(-1), 'later', 'a refused draft has not gone out');
});

async function planned(t) {
  const r = await rig(t);
  r.cc.row.mode = 'plan';
  let id; await r.cc.turn(() => { id = r.cc.plan(`Intro${block({ items: { p: plan() } })}`); });
  await settle();
  return { r, id, decide: (action, more = {}) => r.submit({ plan: { action, toolUseId: id, item: 'p' }, ...more }) };
}

test('approve leaves plan mode, then sends cc\'s approval text with the notes', async (t) => {
  const { r, decide } = await planned(t);
  assert.match(r.view().plans.p.text, /^Intro/, 'the full plan text is there to be shown');
  assert.equal((await decide('approve', { text: 'be quick' })).ok, true);
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
  assert.equal(r.cc.prompts()[0], 'I approve the plan. Additional notes: be quick\n\nPlease proceed with the implementation.');
});

test('sending back stays in plan mode and names each commented item', async (t) => {
  const { r, decide } = await planned(t);
  await decide('reject', { comments: [{ ref: 'p/two', label: 'Step two', text: 'why?' }] });
  assert.deepEqual(r.cc.acts(), ['prompt']);
  assert.equal(r.cc.prompts()[0], "I'd like to revise the plan. Refinement notes:\nOn \"Step two\" (p/two): why?");
});

for (const [why, act, message] of [
  ['replaced by a newer plan', (r) => r.cc.turn(() => r.cc.plan(block({ items: { p: plan('New') } }))), /replaced by a newer/],
  ['replaced by one without a block', (r) => { r.cc.set({ status: 'turn' }); r.cc.plan('bare'); }, /replaced by a newer/],
  ['approved in chat', (r) => r.cc.echo('I approve the plan. Please proceed with the implementation.'), /already approved/],
  ['followed by a chat message', (r) => r.cc.echo('hm, wait'), /new turn started/],
  ['overwritten by a later update', (r) => r.put({ p: plan('Something else') }), /no longer the plan/],
  ['in an ended session', (r) => r.cc.set({ status: 'exited' }), /not running/],
]) {
  test(`a plan ${why} cannot be approved or sent back: nothing is sent and the mode stays`, async (t) => {
    const { r, decide } = await planned(t);
    await act(r);
    for (const action of ['approve', 'reject']) assert.match((await decide(action, { text: 'note' })).error, message);
    assert.deepEqual(r.cc.acts(), []);
    assert.equal(r.cc.row.mode, 'plan');
  });
}

test('a plan that goes stale between leaving plan mode and the approval is refused and plan mode restored', async (t) => {
  const { r, decide } = await planned(t);
  r.cc.hooks.mode = (f) => { if (f.mode !== 'plan') r.cc.echo('stop'); };
  const res = await decide('approve');
  assert.equal(res.code, 'STALE');
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'mode:plan']);
  assert.equal(r.cc.row.mode, 'plan');
});

test('an approval that cannot be delivered restores plan mode', async (t) => {
  const { r, decide } = await planned(t);
  r.cc.hooks.prompt = () => 'refuse';
  assert.match((await decide('approve')).error, /Nothing was sent/);
  assert.equal(r.cc.row.mode, 'plan');
});

test('a plan that is a part of another item is approved and sent back like any other, and refused when stale', async (t) => {
  const part = (title) => block({ items: { p: { kind: 'page', data: { parts: [{ id: 'steps', kind: 'plan', data: plan(title).data }] } } } });
  const r = await rig(t);
  const show = async (title) => { r.cc.row.mode = 'plan'; let id; await r.cc.turn(() => { id = r.cc.plan(part(title)); }); await settle(); return (action) => r.submit({ plan: { action, toolUseId: id, item: 'p/steps' } }); };
  const first = await show('One');
  assert.equal((await first('reject')).ok, true);
  r.cc.end();
  const second = await show('Two');
  assert.match((await first('approve')).error, /replaced by a newer/);
  assert.equal((await second('approve')).ok, true);
  assert.deepEqual(r.cc.acts(), ['prompt', 'mode:bypassPermissions', 'prompt']);
});

test('two approvals at once send one', async (t) => {
  const { r, decide } = await planned(t);
  const res = await Promise.all([decide('approve'), decide('approve')]);
  assert.equal(res.filter((x) => x.ok).length, 1);
  assert.equal(r.cc.prompts().length, 1);
});

test('a worker session, and a request that is not JSON, are refused', async (t) => {
  const r = await rig(t);
  const plainText = await fetch(`${r.url}api/submit`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"surface":"demo","submitId":"z","text":"x"}' });
  assert.equal(plainText.status, 400);
  r.cc.set({ conducted: true });
  assert.match((await r.submit({ text: 'x' })).error, /worker/);
  assert.deepEqual(r.cc.prompts(), []);
});

// Rule: the server itself refuses what was pressed on a version that is not the one open now.
test('an answer, tick, field or plan decision that does not name the open version as the one on screen is refused', async (t) => {
  const table = { kind: 'table', data: { tick: true, columns: [{ id: 'name', label: 'Name' }], rows: [{ id: 'l', name: 'Lock-in' }] } };
  const r = await rig(t, { items: { q: choice(), tbl: table } });
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  const { toolUseId } = r.view().plans.p;
  const inputs = { answers: [{ ref: 'q', picks: ['files'], seen: r.seen('q') }], ticks: [{ ref: 'tbl', label: 'T', rows: ['Lock-in'], ids: ['l'], seen: r.seen('tbl', ['l']) }], fields: [{ ref: 'q', label: 'F', value: 'yes', seen: r.seen('q') }], plan: { action: 'approve', toolUseId, item: 'p' } };
  const old = r.drawn(); await r.put({ q: choice(), tbl: table }); // the same content, sent again
  for (const [k, v] of Object.entries(inputs)) {
    if (k !== 'plan') for (const drawn of [old, {}, undefined]) assert.equal((await r.submit({ [k]: v, drawn })).code, 'STALE', k);
    else assert.equal((await r.submit({ plan: v, drawn: {} })).code, 'STALE');
    if (Array.isArray(v)) assert.equal((await r.submit({ [k]: v.map(({ seen: _, ...x }) => x) })).code, 'STALE', `${k} without the version it was made on`);
  }
  assert.deepEqual(r.cc.acts(), []);
  assert.equal((await r.submit(inputs)).ok, true);
});
