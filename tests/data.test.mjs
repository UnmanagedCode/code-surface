// Criteria 2 and 6: what the conductor put on the surface is what the surface holds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { block, choice, plan, rig, sleep, text, until } from './rig.mjs';
import { parseMarkdown } from '../src/blocks.js';

test('a file, a reply block and a plan block all end up on the surface and survive an app restart', async (t) => {
  const r = await rig(t, { files: { 'a.json': text('from a file') } });
  fs.mkdirSync(path.join(r.projects, 'other'), { recursive: true });
  fs.writeFileSync(path.join(r.projects, 'other/result.json'), JSON.stringify(text('from a worker')));
  r.write('surface.json', { title: 'Demo', session: 'sess1', order: ['w', 'a'], files: { w: 'other/result.json' } });
  r.cc.turn(`Here.${block({ surface: 'demo', items: { b: text('from a reply') } })}`, () => r.cc.plan(`# Plan${block({ items: { p: plan() } })}`));
  const check = () => {
    const v = r.view();
    assert.equal(v.items.a.data.text, 'from a file');
    assert.equal(v.items.b.data.text, 'from a reply');
    assert.equal(v.items.w.data.text, 'from a worker');
    assert.equal(v.items.p.kind, 'plan');
    assert.deepEqual(v.order, ['w', 'a', 'b', 'p']);
  };
  await until('the plan', () => r.view().items.p);
  check();
  await r.app.close(); await r.boot(); check();
  assert.equal(r.view().plans.p.problem, null, 'the plan is still approvable after a restart');
});

test('a block missed while the app was down is applied, but never over a file written later', async (t) => {
  const r = await rig(t);
  await r.app.close();
  r.cc.turn(block({ items: { late: text('missed'), edited: text('old') } }));
  await sleep(20);
  r.write('edited.json', text('newer'));
  await r.boot();
  await until('the missed block', () => r.view().items.late);
  assert.equal(r.view().items.edited.data.text, 'newer');
  assert.deepEqual(r.cc.prompts(), [], 'a turn nobody watched is no reason to remind');
});

test('an applied block is not applied again over a later edit', async (t) => {
  const r = await rig(t);
  r.cc.turn(block({ items: { a: text('block') } }));
  await until('the block', () => r.view().items.a);
  r.write('a.json', text('edited since'));
  for (const s of r.cc.sockets) s.terminate();
  await until('the reconnect', () => r.cc.frames.filter((f) => f.t === 'subscribe').length > 1);
  await sleep(50);
  assert.equal(r.view().items.a.data.text, 'edited since');
});

test('a file edited after a block in the same turn is not overwritten when the app restarts', async (t) => {
  const r = await rig(t);
  r.cc.set({ status: 'turn' });
  r.cc.say(block({ items: { a: text('block') } }));
  await until('the block', () => r.view().items.a);
  r.write('a.json', text('edited since')); await sleep(10);
  r.cc.end(); await sleep(20);
  await r.app.close(); await r.boot(); await sleep(50);
  assert.equal(r.view().items.a.data.text, 'edited since');
});

test('a plan-mode link creates the surface; a link never takes a surface from its session', async (t) => {
  const r = await rig(t, { open: false });
  await r.post('open', { surface: 'fresh', session: 'sess1' });
  assert.equal(r.app.surfaces.view('fresh').session, 'sess1');
  await r.post('open', { session: 'other' });
  assert.equal(r.view().session, 'sess1');
  assert.equal((await r.post('open', { surface: '../x', session: 'sess1' })).status, 400);
});

test('broken data is reported for that item alone', async (t) => {
  const r = await rig(t, { files: { 'ok.json': text('fine'), 'bad.json': '{"kind": ', 'dup.json': { kind: 'page', version: 1, data: { parts: [{ id: 'x', kind: 'text' }, { id: 'x', kind: 'text' }] } }, 'nokind.json': { version: 1 } } });
  const { items } = r.view();
  assert.equal(items.ok.data.text, 'fine');
  assert.match(items.bad.error, /not valid JSON/);
  assert.equal(items.bad.raw, '{"kind": ');
  assert.match(items.dup.error, /"x" is used twice/);
  assert.match(items.nokind.error, /kind/);
});

test('a block that cannot be read is shown and changes nothing', async (t) => {
  const r = await rig(t, { files: { 'a.json': text('kept') } });
  r.cc.turn('```surface\n{"items": {"a": \n```');
  await until('the error', () => r.view().blockError);
  assert.equal(r.view().items.a.data.text, 'kept');
  const wrong = parseMarkdown(block({ items: { '../up': text('x') } })).blocks[0];
  assert.match(wrong.error, /bad item name/);
});

test('the reserved item name is refused by that reason', () => {
  assert.match(parseMarkdown(block({ items: { surface: text('x') } })).blocks[0].error, /"surface" is reserved/);
  assert.match(parseMarkdown(block({ items: { 'Bad Name': text('x') } })).blocks[0].error, /lower-case letters/);
});

test('a block or a "no change" line inside another fence is an example, not an instruction', () => {
  const quoted = `\`\`\`\`markdown\n${block({ items: { a: text('x') } })}\n[surface: no change]\n\`\`\`\``;
  assert.deepEqual(parseMarkdown(quoted), { blocks: [], noChange: false });
  assert.equal(parseMarkdown('Done.\n\n[surface: no change]').noChange, true);
  assert.equal(parseMarkdown(block({ items: { a: choice() } })).blocks[0].value.items.a.kind, 'choice');
});

test('a block sent before the user first opens the link is shown when they do', async (t) => {
  const r = await rig(t, { open: false });
  r.cc.turn(block({ surface: 'fresh', items: { a: text('early') } }));
  await sleep(50);
  await r.post('open', { surface: 'fresh', session: 'sess1' });
  await until('the block', () => r.app.surfaces.view('fresh').items.a);
  assert.equal(r.app.surfaces.view('fresh').items.a.data.text, 'early');
});

test('an item in the surface\'s directory hides a file of the same name kept elsewhere', async (t) => {
  const r = await rig(t);
  fs.writeFileSync(path.join(r.projects, 'w.json'), JSON.stringify(text('worker')));
  r.write('surface.json', { title: 'Demo', session: 'sess1', files: { w: 'w.json' } });
  await until('the file', () => r.view().items.w?.data.text === 'worker');
  r.write('w.json', text('mine'));
  await until('the item', () => r.view().items.w.data.text === 'mine');
});
