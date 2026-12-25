// Criterion 2: the app speaks to the conductor unasked at most once per turn, and only when it must.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MARKER } from '../../src/turns.js';
import { approvedLongAgo, block, choice, plan, restart, rig, settle, sleep, text, until } from '../rig.mjs';

test('a turn with no update gets one reminder, marked as not from the user; a second silence gets the notice', async (t) => {
  const r = await rig(t);
  await r.cc.turn('All done.');
  await until('the reminder', () => r.cc.prompts().length);
  assert.ok(r.cc.prompts()[0].startsWith(MARKER));
  assert.equal(r.view().notice, null);
  r.cc.say('Hm.'); r.cc.end();
  await until('the notice', () => r.view().notice);
  await settle();
  assert.equal(r.cc.prompts().length, 1);
});

test('no reminder after an update from a script, a tool call or "no change"', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ a: text('x') }));
  await settle();
  await r.cc.turn(() => r.call({ a: text('y') }));
  await settle();
  await r.cc.turn('Nothing new.', r.quiet);
  await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test("a worker's file is not the conductor's update", async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ w: r.file('w.json', text('early')) })); await settle();
  await r.cc.turn(() => { r.file('w.json', text('worker')); }); await until('the file', () => r.view().items.w.data.text === 'worker');
  await until('the reminder', () => r.cc.prompts().length);
});

test('no reminder once a new turn has started', async (t) => {
  const r = await rig(t);
  await r.cc.turn('Done.');
  r.cc.echo('and another thing');
  await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder when the turn starts during the very last look at the session', async (t) => {
  const r = await rig(t);
  await r.cc.turn('Done.');
  await sleep(30); // cc's own hints have been read; what follows is the check itself
  let reads = 0;
  r.cc.hooks.read = (url) => { if (url === '/api/instances' && ++reads === 2) r.cc.echo('wait'); };
  await settle();
  assert.ok(reads >= 2);
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder for a silent turn that ended while the app was down', async (t) => {
  const r = await rig(t);
  await r.stop();
  await r.cc.turn('Done.');
  await r.boot(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder after Finish, nor before the surface was first opened', async (t) => {
  const r = await rig(t);
  await r.post('finish');
  await r.cc.turn('Done.'); await settle();
  assert.match((await r.submit({ text: 'x' })).error, /finished/);
  assert.deepEqual(r.cc.prompts(), []);
  await r.post('reopen');
  await until('to follow again', () => r.app.surfaces.tracked.get('demo')?.live);
  await r.cc.turn('Done.');
  await until('the reminder', () => r.cc.prompts().length);
  const unopened = await rig(t, { open: false });
  unopened.cc.turn('Done.'); await settle();
  assert.deepEqual(unopened.cc.prompts(), []);
});

test('a failed turn gets the notice, not a reminder', async (t) => {
  const r = await rig(t);
  await sleep(20); r.cc.set({ status: 'turn' }); r.cc.end({ isError: true, subtype: 'error_during_execution' });
  await until('the notice', () => r.view().notice);
  assert.deepEqual(r.cc.prompts(), []);
});

for (const [what, ask] of [
  ['plan', (r) => r.cc.plan('# A plan with no block')],
  ['question', (r) => r.cc.ask([{ question: 'Which?', options: [] }])],
  ['question', (r) => r.cc.say('Shall I go on?')],
]) {
  test(`an unshown ${what} is reminded even though the turn updated something else (${ask.toString().slice(12, 30)})`, async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => r.put({ a: text('x') }), () => ask(r));
    await until('the reminder', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], new RegExp(`ended on a ${what}.*NOT the user's answer`, 's'));
    assert.match(r.cc.prompts()[0], /again/);
  });
}

test('a shown plan or question is not reminded', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.echo('no'); await r.put({ q: choice() }); r.cc.ask([{ question: 'Which store?', options: [] }]); r.cc.end(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a question counts as shown only by a choice that asks it, not by another choice put up in the same turn', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice('Which tests?') }), () => r.cc.ask([{ question: 'Which store?', options: [] }]));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question.*same question text/s);
});

test('an unreadable block is explained in the reminder', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan('```surface\n{oops}\n```'));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /could not be used: not valid JSON/);
});

test('a surface block in a reply changes nothing, and the reminder says why', async (t) => {
  const r = await rig(t);
  await r.cc.turn(block({ items: { a: text('x') } }));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended without updating.*in a reply is not read/s);
  assert.equal(r.view().items.a, undefined);
});

// Invariant: a turn holds only events after the previous turn's end and after replayed history, and an ask is
// reminded only while cc still waits on it.
test('after a restart of cc, a plan approved long ago is not taken for the plan of the next turn', async (t) => {
  const r = await rig(t);
  await approvedLongAgo(r); await restart(r);
  await r.cc.turn(() => r.put({ a: text('x') }), 'Done.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('after a restart of cc, a silent turn gets the reminder for a missing update, whatever the history holds', async (t) => {
  const r = await rig(t);
  await approvedLongAgo(r);
  r.cc.echo(`${MARKER}\nan old one`); r.cc.emit({ kind: 'system', subtype: 'soft_interrupted' }); r.cc.end();
  await restart(r);
  await r.cc.turn('Done.');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended without updating/);
  assert.equal(r.view().notice, null);
});

for (const [what, ask] of [
  ['plan', (r) => r.cc.plan('# A new plan')],
  ['question', (r) => r.cc.ask([{ question: 'Which?', options: [] }])],
  ['question', (r) => r.cc.say('Shall I go on?')],
]) {
  test(`after a restart of cc, an unshown ${what} is still reminded (${ask.toString().slice(12, 30)})`, async (t) => {
    const r = await rig(t);
    await approvedLongAgo(r); await restart(r);
    await r.cc.turn(() => r.put({ a: text('x') }), () => ask(r));
    await until('the reminder', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], new RegExp(`ended on a ${what}`));
  });
}

test('an old plan or question does not hide a question asked in plain text after a restart of cc', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.echo('I approve the plan.'); r.cc.end(); await settle();
  r.cc.frames.length = 0;
  await restart(r);
  await r.cc.turn(() => r.put({ a: text('x') }), 'Shall I go on?');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});

test('an ask that was settled within its own turn is not reminded', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ a: text('x') }), () => r.cc.plan('# Unshown'), () => r.cc.echo('go ahead'), 'Done.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a transcript that starts over is read from its own start, wherever the last one was joined', async (t) => {
  const r = await rig(t);
  await r.stop();
  for (let i = 0; i < 20; i++) await r.cc.turn('Working.');
  r.cc.ring = 5; await r.boot(); await settle();
  assert.ok(r.app.surfaces.tracked.get('demo').from > 0);
  r.cc.ring = Infinity; r.cc.events.length = 0;
  for (const s of r.cc.sockets) s.send(JSON.stringify({ t: 'reset_snapshot', id: 'inst-1' }));
  for (const s of r.cc.sockets) s.send(JSON.stringify({ t: 'snapshot', id: 'inst-1', events: [] }));
  await until('the empty transcript', () => { const x = r.app.surfaces.tracked.get('demo'); return x.live && !x.events.length; });
  await r.cc.turn(() => r.put({ a: text('x') }), () => r.cc.plan('# Unshown'));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a plan/);
});

test('a plan replayed from history replaces nothing newer, unless cc still waits on it', async (t) => {
  const r = await rig(t);
  await r.stop();
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Old step'), gone: text('only here') } }))); r.cc.echo('I approve the plan.'); r.cc.end();
  r.offline('p', plan('Newer step'));
  r.cc.replay(); await r.boot(); await settle();
  assert.equal(r.view().items.p.data.items[0].title, 'Newer step');
  assert.equal(r.view().items.gone.data.text, 'only here');
  await r.stop();
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Pending step') } })));
  r.cc.replay(); await r.boot(); await settle();
  assert.equal(r.view().items.p.data.items[0].title, 'Pending step');
  assert.equal(r.view().plans.p.problem, null);
});

// Invariant: while cc waits on a plan or question that the surface shows, the app sends the conductor nothing of its
// own, whatever started the turn; to cc a reminder would settle it. Once it is settled the ordinary rules apply.
test('a shown plan that is still pending survives a later silent turn, and can then be approved', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  await r.cc.wake('Noted.'); await settle();
  await r.cc.wake('Noted. Shall I go on?'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  const { toolUseId, problem } = r.view().plans.p;
  assert.equal(problem, null);
  assert.match(r.view().notice.message, /asked something in chat/);
  assert.equal((await r.submit({ plan: { action: 'approve', toolUseId, item: 'p' } })).ok, true);
  r.cc.end();
  await until('the reminder, now that it is settled', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended without updating/);
  assert.equal(r.view().notice, null);
});

test('a shown question that is still pending survives a later silent turn, and can then be answered', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() }), () => r.cc.ask([{ question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] }])); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  assert.deepEqual([r.view().questions.q.answered, r.view().questions.q.problem, r.view().notice], [false, null, null]);
  assert.equal((await r.submit({ answers: [{ ref: 'q', seen: r.seen('q'), picks: ['files'] }] })).ok, true);
  assert.ok(r.cc.events.at(-1).questionAnswer, 'cc pairs it with the question');
  r.cc.end();
  await until('the reminder, now that it is settled', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended without updating/);
});

test('a later turn that asks something the surface does not show is reminded, though an earlier ask was shown', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  await r.cc.wake(() => r.cc.ask([{ question: 'Which?', options: [] }]));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});

test('each turn can have its own reminder, however many came before', async (t) => {
  const r = await rig(t, { items: { a: text('a') } });
  for (const [n, say] of ['Done.', 'Shall I go on with SQLite?', 'Done again.'].entries()) {
    r.cc.echo(`go ${n}`); await r.cc.turn(say);
    await until('the reminder', () => r.cc.prompts().length === n + 1);
    await r.cc.turn(r.quiet, 'Noted.'); await settle();
    assert.equal(r.cc.prompts().length, n + 1, 'the turn that a reminder starts gets none');
  }
  assert.match(r.cc.prompts()[1], /ended on a question/);
});

// Rule: an update made in the current turn counts for that turn, whenever the app began to follow the session.
for (const [how, join] of [
  ['the page is first opened', async (r) => { await r.open(); }],
  ['the surface is reopened', async (r) => { await r.post('finish'); await r.post('reopen'); }],
  ['the plugin restarts', async (r) => { await r.stop(); await r.boot(); }],
]) for (const [what, act] of [['an update', (r) => r.put({ a: text('x') })], ['"no change"', (r) => r.quiet()], ['a plan', (r) => r.cc.plan(block({ items: { p: plan() } }))]]) {
  if (what === 'a plan' && how.startsWith('the page')) continue; // nothing reads a plan before the first open
  test(`${what} earlier in the turn in which ${how} is no silent turn; the next silent one is`, async (t) => {
    const r = await rig(t, { open: !how.startsWith('the page') });
    r.cc.echo('go'); r.cc.say('Working.');
    await act(r); await settle(); await join(r);
    await until('to follow', () => r.app.surfaces.tracked.get('demo')?.live);
    r.cc.end(); await settle(); await settle();
    assert.deepEqual(r.cc.prompts(), []);
    if (what === 'a plan') return;
    r.cc.echo('more'); r.cc.say('Hm.'); r.cc.end();
    await until('the reminder', () => r.cc.prompts().length === 1);
  });
}
