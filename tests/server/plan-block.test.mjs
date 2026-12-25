// Rule: a surface block counts in a plan and nowhere else, and one that is seen late never replaces a later update.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, rig, settle, sleep, text, until } from '../rig.mjs';
import { readBlocks } from '../../src/blocks.js';

test('a tool call and a plan block both end up on the surface and survive a restart', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.call({ a: text('from a call') }, { order: ['a'] }), () => r.cc.plan(`# Plan${block({ items: { p: plan() } })}`));
  const check = () => { const v = r.view(); assert.equal(v.items.a.data.text, 'from a call'); assert.equal(v.items.p.kind, 'plan'); assert.deepEqual(v.order, ['a', 'p']); };
  await until('the plan', () => r.view().plans.p);
  check();
  await r.stop(); await r.boot(); check();
  assert.equal(r.view().plans.p.problem, null, 'the plan is still approvable after a restart');
});

test('a plan missed while the backend was down is applied, but never over a later update or removal', async (t) => {
  const r = await rig(t, { items: { gone: text('was here') } });
  await r.stop();
  await r.cc.turn(() => r.cc.plan(block({ items: { late: text('missed'), edited: text('old'), gone: text('back') } })));
  await sleep(20);
  r.offline('edited', text('newer'));
  const { createStore } = await import('../../src/store.js');
  createStore({ dataDir: r.data }).removeItem('demo', 'gone');
  await r.boot();
  await until('the missed block', () => r.view().items.late);
  assert.equal(r.view().items.edited.data.text, 'newer');
  assert.equal(r.view().items.gone, undefined);
  assert.deepEqual(r.cc.prompts(), [], 'a turn nobody watched is no reason to remind');
});

test('an applied block is not applied again over a later update, after a reconnect or a restart', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { a: text('block') } })));
  await until('the block', () => r.view().items.a);
  await r.put({ a: text('updated since') });
  for (const s of r.cc.sockets) s.terminate();
  await until('the reconnect', () => r.cc.frames.filter((f) => f.t === 'subscribe').length > 1);
  await sleep(50);
  assert.equal(r.view().items.a.data.text, 'updated since');
  await r.stop(); await r.boot(); await settle();
  assert.equal(r.view().items.a.data.text, 'updated since');
});

test('a plan that was being applied when the backend stopped is applied after the start', async (t) => {
  const r = await rig(t);
  const { tryOut } = r.app.workshop;
  r.app.workshop.tryOut = () => new Promise(() => {});
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  r.app.workshop.tryOut = tryOut;
  await r.stop(); await r.boot();
  await until('the plan', () => r.view().plans.p);
});

test('a turn is judged only once its plan has been applied, however long that takes', async (t) => {
  const r = await rig(t);
  const { tryOut } = r.app.workshop;
  r.app.workshop.tryOut = async (job) => { await sleep(400); return tryOut(job); };
  t.after(() => { r.app.workshop.tryOut = tryOut; });
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } })));
  await until('the plan', () => r.view().plans.p); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  // The next turn begins before the block of this one is applied, and changes nothing itself.
  r.cc.echo('no'); await r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Two') } }))); r.cc.echo('hm'); r.cc.say('Done.'); r.cc.end();
  await until('the reminder for the silent turn', () => r.cc.prompts().length, 8000);
  assert.match(r.cc.prompts()[0], /ended without updating/);
});

test('a block that cannot be used changes nothing, and the session hears why with its next call', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } });
  await r.cc.turn(() => r.cc.plan(block({ items: { a: text('new'), b: { kind: 'nope' } } })));
  await until('the reminder', () => r.cc.prompts().length);
  assert.equal(r.view().items.a.data.text, 'kept', 'all of a block or none');
  assert.match(r.cc.prompts()[0], /no component called "nope"/);
  assert.match((await r.quiet()).problems.join(), /no component called "nope"/);
  assert.deepEqual((await r.quiet()).problems, [], 'once');
  await r.cc.turn(() => r.cc.plan(block({ surface: 'other', items: { a: text('x') } })));
  assert.match((await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length && p; })).join(), /names the surface "other"/);
});

test('a block inside another fence is an example, not an instruction', () => {
  assert.deepEqual(readBlocks(`\`\`\`\`markdown\n${block({ items: { a: text('x') } })}\n\`\`\`\``), []);
  assert.equal(readBlocks(block({ items: { a: choice() } }))[0].value.items.a.kind, 'choice');
});
