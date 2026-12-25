// Rule: a surface block counts in a plan and nowhere else; it is applied when the plan comes, once, and later only while cc
// still waits on that plan.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, rig, settle, sleep, text, until } from '../rig.mjs';
import { readBlocks } from '../../src/blocks.js';

test('a plan is on the surface and can still be approved after a restart; its block is not applied again over a later update', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(`# Plan${block({ items: { p: plan(), a: text('block') } })}`)); await until('the plan', () => r.view().plans.p);
  await r.put({ a: text('updated since') });
  for (const s of r.cc.sockets) s.terminate();
  await until('the reconnect', () => r.cc.frames.filter((f) => f.t === 'subscribe').length > 1); await settle();
  assert.equal(r.view().items.a.data.text, 'updated since');
  await r.stop(); await r.boot(); await settle();
  assert.deepEqual([r.view().items.a.data.text, r.view().plans.p.problem], ['updated since', null]);
});

test('a plan presented while the backend was down is applied when cc still waits on it, and left alone when it does not', async (t) => {
  for (const waits of [true, false]) {
    const r = await rig(t, { items: { p: plan('Now') } });
    await r.stop(); await r.cc.turn(() => r.cc.plan(block({ items: { p: plan('Missed') } })));
    if (!waits) { r.cc.echo('I approve the plan.'); r.cc.end(); }
    await r.boot(); await settle();
    assert.equal(r.view().items.p.data.items[0].title, waits ? 'Missed' : 'Now');
    assert.equal(r.view().plans.p?.problem, waits ? null : undefined);
    assert.deepEqual(r.cc.prompts(), [], 'a turn nobody watched is no reason to remind');
  }
});

test('a turn is judged only once its plan has been applied, however long that takes', async (t) => {
  const r = await rig(t);
  const { tryOut } = r.app.workshop;
  r.app.workshop.tryOut = async (job) => { await sleep(600); return tryOut(job); };
  t.after(() => { r.app.workshop.tryOut = tryOut; });
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } })));
  await until('the plan', () => r.view().plans.p); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a block that cannot be used changes nothing, and the reminder and the next tool answer say why', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } });
  await r.cc.turn(() => r.cc.plan(block({ items: { a: text('new'), b: { kind: 'nope' } } })));
  await until('the reminder', () => r.cc.prompts().length);
  assert.equal(r.view().items.a.data.text, 'kept', 'all of a block or none');
  assert.match(r.cc.prompts()[0], /ended on a plan[^]*no component called "nope"[^]*Present the plan again/);
  assert.match((await r.quiet()).problems.join(), /no component called "nope"/);
  assert.deepEqual((await r.quiet()).problems, [], 'once');
  for (const [bad, why] of [[block({ surface: 'other', items: { a: text('x') } }), /names the surface "other"/], [block({ session: 'other', project: '../..', items: { a: text('x') } }), /no field "session", "project"/], ['```surface\n{oops}\n```', /not valid JSON/]]) {
    await r.cc.turn(() => r.cc.plan(bad));
    assert.match((await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length && p; })).join(), why);
  }
});

test('a block with a mistake that came before the page was first opened is told when it opens, and each new mistake once', async (t) => {
  const r = await rig(t, { open: false }); const wrong = (data) => r.cc.plan(block({ items: { p: { kind: 'plan', data } } }));
  await r.cc.turn(() => wrong({ items: [{ id: 'one', title: 'One', detail: 'x' }] })); await r.open();
  await until('the reminder', () => r.cc.prompts().length === 1); assert.match(r.cc.prompts()[0], /no field "detail"/);
  wrong({ items: [{ id: 'one' }] }); r.cc.end();
  await until('the second', () => r.cc.prompts().length === 2); assert.match(r.cc.prompts()[1], /has no "title"/); assert.doesNotMatch(r.cc.prompts()[1], /"detail"/);
  r.cc.plan('# No block'); r.cc.end(); await until('the notice', () => r.view().notice); assert.match(r.view().notice.message, /presented a plan/);
  assert.equal(r.cc.prompts().length, 2);
});

test('a plan sent again with the same steps and another text says that the text changed', async (t) => {
  const r = await rig(t); const say = async (words) => { await r.cc.turn(() => r.cc.plan(`${words}${block({ items: { p: plan() } })}`)); await settle(); return r.view().plans.p; };
  assert.equal((await say('Back up first.')).onlyText, false);
  const again = await say('No back-up.');
  assert.deepEqual([again.onlyText, again.problem], [true, null]); assert.match(again.text, /^No back-up/);
});

test('a block inside another fence is an example, not an instruction', () => {
  assert.deepEqual(readBlocks(`\`\`\`\`markdown\n${block({ items: { a: text('x') } })}\n\`\`\`\``), []);
  assert.equal(readBlocks(block({ items: { a: choice() } }))[0].value.items.a.kind, 'choice');
});
