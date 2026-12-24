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
