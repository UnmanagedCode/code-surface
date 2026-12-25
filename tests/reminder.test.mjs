// Criterion 2: the app speaks to the conductor unasked at most once per turn, and only when it must.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MARKER } from '../src/turns.js';
import { block, choice, plan, rig, settle, sleep, text, until } from './rig.mjs';

test('a turn with no update gets one reminder, marked as not from the user; a second silence gets the notice', async (t) => {
  const r = await rig(t);
  r.cc.turn('All done.');
  await until('the reminder', () => r.cc.prompts().length);
  assert.ok(r.cc.prompts()[0].startsWith(MARKER));
  assert.equal(r.view().notice, null);
  r.cc.say('Hm.'); r.cc.end();
  await until('the notice', () => r.view().notice);
  await settle();
  assert.equal(r.cc.prompts().length, 1);
});

test('no reminder after a file, a block or "no change"', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.write('a.json', text('x')));
  await settle();
  r.cc.turn(block({ items: { a: text('y') } }));
  await settle();
  r.cc.turn('Nothing new.\n\n[surface: no change]');
  await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test("a worker's file is not the conductor's update", async (t) => {
  const r = await rig(t);
  r.write('surface.json', { session: 'sess1', files: { w: 'w.json' } });
  r.cc.turn('[surface: no change]'); await settle();
  r.cc.turn(() => r.write('../../../w.json', text('worker')));
  await until('the reminder', () => r.cc.prompts().length);
});

test('no reminder once a new turn has started', async (t) => {
  const r = await rig(t);
  r.cc.turn('Done.');
  r.cc.echo('and another thing');
  await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder when the turn starts during the very last look at the session', async (t) => {
  const r = await rig(t);
  r.cc.turn('Done.');
  await sleep(30); // cc's own hints have been read; what follows is the check itself
  let reads = 0;
  r.cc.hooks.read = (url) => { if (url === '/api/instances' && ++reads === 2) r.cc.echo('wait'); };
  await settle();
  assert.ok(reads >= 2);
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder for a silent turn that ended while the app was down', async (t) => {
  const r = await rig(t);
  await r.app.close();
  r.cc.turn('Done.');
  await r.boot(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('no reminder after Close, nor before the surface was first opened', async (t) => {
  const r = await rig(t);
  await r.post('close');
  r.cc.turn('Done.'); await settle();
  assert.match((await r.submit({ text: 'x' })).error, /closed/);
  assert.deepEqual(r.cc.prompts(), []);
  await r.post('reopen');
  await until('to follow again', () => r.app.surfaces.tracked.get('demo')?.live);
  r.cc.turn('Done.');
  await until('the reminder', () => r.cc.prompts().length);
  const unopened = await rig(t, { open: false });
  unopened.cc.turn('Done.'); await settle();
  assert.deepEqual(unopened.cc.prompts(), []);
});

test('a failed turn gets the notice, not a reminder', async (t) => {
  const r = await rig(t);
  r.cc.set({ status: 'turn' }); r.cc.end({ isError: true, subtype: 'error_during_execution' });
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
    r.cc.turn(() => r.write('a.json', text('x')), () => ask(r));
    await until('the reminder', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], new RegExp(`ended on a ${what}.*NOT the user's answer`, 's'));
    assert.match(r.cc.prompts()[0], /again/);
  });
}

test('a shown plan or question is not reminded', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.echo('no'); r.write('q.json', choice()); r.cc.ask([{ question: 'Which store?', options: [] }]); r.cc.end(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a question counts as shown only by a choice that asks it, not by another choice put up in the same turn', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.write('q.json', choice('Which tests?')), () => r.cc.ask([{ question: 'Which store?', options: [] }]));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question.*same question text/s);
});

test('an unreadable block is explained in the reminder', async (t) => {
  const r = await rig(t);
  r.cc.turn('```surface\n{oops}\n```');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /could not be read: not valid JSON/);
});

// Invariant: a turn holds only events after the previous turn's end and after replayed history, and an ask is
// reminded only while cc still waits on it.
const approvedLongAgo = (r) => {
  r.cc.turn(() => r.cc.plan('# An old plan')); r.cc.echo('I approve the plan.'); r.cc.say('Working.'); r.cc.end();
};
/** cc restarts: the app follows the replayed history from its start. */
async function restart(r) {
  await r.app.close();
  r.cc.replay();
  await r.boot(); await settle();
}

test('after a restart of cc, a plan approved long ago is not taken for the plan of the next turn', async (t) => {
  const r = await rig(t);
  approvedLongAgo(r); await restart(r);
  r.cc.turn(() => r.write('a.json', text('x')), 'Done.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('after a restart of cc, a silent turn gets the reminder for a missing update, whatever the history holds', async (t) => {
  const r = await rig(t);
  approvedLongAgo(r);
  r.cc.echo(`${MARKER}\nan old one`); r.cc.emit({ kind: 'system', subtype: 'soft_interrupted' }); r.cc.end();
  await restart(r);
  r.cc.turn('Done.');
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
    approvedLongAgo(r); await restart(r);
    r.cc.turn(() => r.write('a.json', text('x')), () => ask(r));
    await until('the reminder', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], new RegExp(`ended on a ${what}`));
  });
}

test('an old plan or question does not hide a question asked in plain text after a restart of cc', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.echo('I approve the plan.'); r.cc.end(); await settle();
  r.cc.frames.length = 0;
  await restart(r);
  r.cc.turn(() => r.write('a.json', text('x')), 'Shall I go on?');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});

test('an ask that was settled within its own turn is not reminded', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.write('a.json', text('x')), () => r.cc.plan('# Unshown'), () => r.cc.echo('go ahead'), 'Done.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a transcript that starts over is read from its own start, wherever the last one was joined', async (t) => {
  const r = await rig(t);
  await r.app.close();
  for (let i = 0; i < 20; i++) r.cc.turn('Working.');
  r.cc.ring = 5; await r.boot(); await settle();
  assert.ok(r.app.surfaces.tracked.get('demo').from > 0);
  r.cc.ring = Infinity; r.cc.events.length = 0;
  for (const s of r.cc.sockets) s.send(JSON.stringify({ t: 'reset_snapshot', id: 'inst-1' }));
  for (const s of r.cc.sockets) s.send(JSON.stringify({ t: 'snapshot', id: 'inst-1', events: [] }));
  await until('the empty transcript', () => { const x = r.app.surfaces.tracked.get('demo'); return x.live && !x.events.length; });
  r.cc.turn(() => r.write('a.json', text('x')), () => r.cc.plan('# Unshown'));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a plan/);
});

test('a plan replayed from history replaces no file, unless cc still waits on it', async (t) => {
  const r = await rig(t);
  await r.app.close();
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Old step'), gone: text('only here') } }))); r.cc.echo('I approve the plan.'); r.cc.end();
  r.write('p.json', plan('Newer step'));
  r.cc.replay(); await r.boot(); await settle();
  assert.equal(r.view().items.p.data.items[0].title, 'Newer step');
  assert.equal(r.view().items.gone.data.text, 'only here');
  await r.app.close();
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Pending step') } })));
  r.cc.replay(); await r.boot(); await settle();
  assert.equal(r.view().items.p.data.items[0].title, 'Pending step');
  assert.equal(r.view().plans.p.problem, null);
});

// Invariant: while cc waits on a plan or question that the surface shows, the app sends the conductor nothing of its
// own, whatever started the turn; to cc a reminder would settle it. Once it is settled the ordinary rules apply.
test('a shown plan that is still pending survives a later silent turn, and can then be approved', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.wake('Noted.'); await settle();
  r.cc.wake('Noted. Shall I go on?'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  const { toolUseId, problem } = r.view().plans.p;
  assert.equal(problem, null);
  assert.equal(r.view().notice, null);
  assert.equal((await r.submit({ plan: { action: 'approve', toolUseId, item: 'p' } })).ok, true);
  r.cc.end();
  await until('the reminder, now that it is settled', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended without updating/);
});

test('a shown question that is still pending survives a later silent turn, and can then be answered', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.write('q.json', choice()), () => r.cc.ask([{ question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] }])); await settle();
  r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  assert.deepEqual([r.view().questions.q.answered, r.view().questions.q.problem, r.view().notice], [false, null, null]);
  assert.equal((await r.submit({ answers: [{ ref: 'q', hash: r.hash('q'), picks: ['files'] }] })).ok, true);
  assert.ok(r.cc.events.at(-1).questionAnswer, 'cc pairs it with the question');
  r.cc.end();
  await until('the reminder, now that it is settled', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended without updating/);
});

test('a later turn that asks something the surface does not show is reminded, though an earlier ask was shown', async (t) => {
  const r = await rig(t);
  r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.cc.wake(() => r.cc.ask([{ question: 'Which?', options: [] }]));
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});
