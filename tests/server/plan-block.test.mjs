// Rule: a surface block counts in a plan and nowhere else; it is applied when the plan comes, once, and later only while cc
// still waits on that plan.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, rig, sent, settle, sleep, text, until } from '../rig.mjs';
import { readBlocks } from '../../src/blocks.js';

test('a plan is on the surface and can still be approved after a restart; its block is not applied again over a later update', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(`# Plan${block(sent({ p: plan(), a: text('block') }))}`)); await until('the plan', () => r.view().plans.p);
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
    await r.stop(); await r.cc.turn(() => r.cc.plan(block(sent({ p: plan('Missed') }))));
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
  await r.cc.turn(() => r.cc.plan(block(sent({ p: plan() }))));
  await until('the plan', () => r.view().plans.p); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a block that cannot be used changes nothing, and the reminder and the next tool answer say why', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } });
  await r.cc.turn(() => r.cc.plan(block(sent({ a: text('new'), b: { kind: 'nope' } }))));
  await until('the reminder', () => r.cc.prompts().length);
  assert.equal(r.view().items.a.data.text, 'kept', 'all of a block or none');
  assert.match(r.cc.prompts()[0], /ended on a plan[^]*no component called "nope"[^]*Present the plan again/);
  assert.match((await r.quiet()).problems.join(), /no component called "nope"/);
  assert.deepEqual((await r.quiet()).problems, [], 'once');
  for (const [bad, why] of [[block({ surface: 'other', ...sent({ a: text('x') }) }), /names the surface "other"/], [block({ session: 'other', project: '../..', ...sent({ a: text('x') }) }), /no field "session", "project"/], ['```surface\n{oops}\n```', /not valid JSON/]]) {
    await r.cc.turn(() => r.cc.plan(bad));
    assert.match((await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length && p; })).join(), why);
  }
});

test('a block with a mistake that came before the page was first opened is told when it opens, and each new mistake once', async (t) => {
  const r = await rig(t, { open: false }); const wrong = (data) => r.cc.plan(block(sent({ p: { kind: 'plan', data } })));
  await r.cc.turn(() => wrong({ items: [{ id: 'one', title: 'One', detail: 'x' }] })); await r.open();
  await until('the reminder', () => r.cc.prompts().length === 1); assert.match(r.cc.prompts()[0], /no field "detail"/);
  wrong({ items: [{ id: 'one' }] }); r.cc.end();
  await until('the second', () => r.cc.prompts().length === 2); assert.match(r.cc.prompts()[1], /has no "title"/); assert.doesNotMatch(r.cc.prompts()[1], /"detail"/);
  r.cc.plan('# No block'); r.cc.end(); await until('the notice', () => r.view().notice); assert.match(r.view().notice.message, /presented a plan/);
  assert.equal(r.cc.prompts().length, 2);
});

test('a plan sent again with the same steps and another text says that the text changed', async (t) => {
  const r = await rig(t); const say = async (words) => { await r.cc.turn(() => r.cc.plan(`${words}${block(sent({ p: plan() }))}`)); await settle(); return r.view().plans.p; };
  assert.equal((await say('Back up first.')).onlyText, false);
  const again = await say('No back-up.');
  assert.deepEqual([again.onlyText, again.problem], [true, null]); assert.match(again.text, /^No back-up/);
});

test('a block inside another fence is an example, not an instruction', () => {
  assert.deepEqual(readBlocks(`\`\`\`\`markdown\n${block(sent({ a: text('x') }))}\n\`\`\`\``), []);
  assert.equal(readBlocks(block(sent({ a: choice() })))[0].value.layout.a.kind, 'choice');
});

const present = async (r, items) => { let id; await r.cc.turn(() => { id = r.cc.plan(block(sent(items))); }); return id; };
const approveInChat = () => (r) => { r.cc.echo('I approve the plan.'); r.cc.end(); };
const titles = (r) => r.view().items.p.data.items.map((i) => i.title);
const off = /^p: This changed the plan that waits for the user's approval, so Approve is now off\. Call ExitPlanMode again, with a ```surface block in the plan: a `set` of only what changed is enough\.$/;

test('a change that turns Approve off is said in the answer, once, and another change is not', async (t) => {
  const r = await rig(t); await present(r, { p: plan(), a: text('x') }); await until('the plan', () => r.view().plans.p);
  assert.deepEqual((await r.put({ a: text('beside the plan') })).problems, []);
  const { problems } = await r.put(undefined, { set: { 'p/items/one/title': 'Changed' } });
  assert.equal(problems.length, 1); assert.match(problems[0], off); assert.ok(r.view().plans.p.problem);
  assert.deepEqual((await r.put(undefined, { set: { 'p/items/one/title': 'Changed again' } })).problems, []);
});

test('a plan item that is taken away turns Approve off; a plan that was decided, and a finishing call, say nothing', async (t) => {
  for (const [how, more, said] of [['open', { remove: ['p'] }, true], ['approved', { remove: ['p'] }, false], ['open', { remove: ['p'], finished: true }, false]]) {
    const r = await rig(t, { open: false }); await present(r, { p: plan() }); await r.quiet();
    if (how === 'approved') approveInChat()(r);
    assert.equal((await r.put(undefined, more)).problems.some((p) => /Approve is now off/.test(p)), said);
  }
});

test('the next call applies the block of a plan although no page was opened, and opening the page does not apply it again', async (t) => {
  const r = await rig(t, { open: false }); await present(r, { p: plan('Planned'), a: text('from the plan') });
  const v = await r.put(undefined, { set: { 'p/items/two/title': 'Set after' } });
  assert.equal(v.problems.length, 1); assert.match(v.problems[0], off);
  await r.put({ a: text('updated since') }); await r.open(); await settle();
  assert.deepEqual([titles(r), r.view().items.a.data.text], [['Planned', 'Set after'], 'updated since']);
});

test('a plan that was approved in the chat before any page was opened is there for a later set, with every plan before it', async (t) => {
  const r = await rig(t, { open: false });
  await present(r, { a: text('first'), p: plan('Old') }); approveInChat()(r);
  await present(r, { p: plan('Approved') }); approveInChat()(r);
  for (let i = 0; i < 1200; i++) r.cc.say(`working ${i}`); // further back than cc hands out at once
  assert.deepEqual((await r.put(undefined, { set: { 'p/items/two/title': 'Done' } })).problems, []);
  assert.deepEqual([titles(r), r.view().items.a.data.text], [['Approved', 'Done'], 'first']);
  await r.open(); await settle();
  assert.deepEqual(titles(r), ['Approved', 'Done']); assert.equal(r.view().plans.p.problem, 'The conductor is no longer waiting for a decision on this plan. To go on, send it a message.');
});

test('an event of an older plan that comes after the plans were caught up applies nothing', async (t) => {
  const r = await rig(t, { open: false });
  await present(r, { p: plan('Old') }); approveInChat()(r); await present(r, { p: plan('New') });
  const [old] = r.cc.events.filter((e) => e.kind === 'plan_request');
  await r.quiet(); await r.open(); await settle();
  r.cc.emit({ ...old }); await settle();
  assert.deepEqual(titles(r), ['New', 'Step two']);
});

test('read_surface and a refused block: the plan is applied before the reading, and what is wrong with it is said once', async (t) => {
  const r = await rig(t, { open: false }); await present(r, { p: plan() });
  assert.equal((await r.tool('read_surface', { surface: 'demo' })).plan[0].ref, 'p');
  await present(r, { b: { kind: 'nope' } });
  assert.match((await r.quiet()).problems.join(), /^plan: [^]*no component called "nope"/);
  assert.deepEqual((await r.quiet()).problems, []);
});

test('a surface that the session creates gets the plan that waits, and not one that was decided before it', async (t) => {
  for (const waits of [true, false]) {
    const r = await rig(t, { open: false }); await r.put(undefined, { finished: true });
    await present(r, { p: plan() }); if (!waits) approveInChat()(r);
    await r.tool('update_surface', { surface: 'next', title: 'Next', ...sent({ a: text('x') }) });
    assert.equal(!!r.app.surfaces.view('next').items.p, waits);
  }
});

test('no_data does not ask for a plan that a block brought to a surface nobody opened', async (t) => {
  const r = await rig(t, { open: false });
  assert.match((await r.put(undefined, { layout: { p: { kind: 'plan', bind: 'p' } } })).no_data.join(), /^p \(plan\)/);
  await r.cc.turn(() => r.cc.plan(block({ set: { p: plan().data } })));
  assert.deepEqual((await r.quiet()).no_data, []);
});

const sendBack = (r) => { r.cc.echo('Not like that.'); r.cc.end(); };
const step = (id, title) => ({ set: { [`p/items/${id}/title`]: title } });
const raw = async (r, v) => { await r.cc.turn(() => r.cc.plan(block(v))); };

test('a plan that arrives by event is applied after the earlier ones that the surface missed', async (t) => {
  const r = await rig(t); await present(r, { p: plan('v1') }); await until('the plan', () => r.view().plans.p); approveInChat()(r);
  await r.cc.drop(); await raw(r, step('one', 'v2')); sendBack(r); await r.cc.up(); await settle();
  await raw(r, step('two', 'v3')); await until('the last plan', () => titles(r)[1] === 'v3');
  assert.deepEqual([titles(r), (await r.quiet()).problems], [['v2', 'v3'], []]);
});

test('a surface first opened after its first plan was decided has it when the next one arrives', async (t) => {
  const r = await rig(t, { open: false }); await present(r, { p: plan('v1') }); approveInChat()(r);
  await r.open(); await settle(); await raw(r, step('two', 'v2'));
  await until('the plan', () => r.view().items.p && titles(r)[1] === 'v2');
  assert.deepEqual([titles(r), r.view().plans.p.problem, (await r.quiet()).problems], [['v1', 'v2'], null, []]);
});

test('what a surface has seen holds after cc numbers its events anew', async (t) => {
  const r = await rig(t, { open: false }); await present(r, { p: plan('Old') }); approveInChat()(r); await r.quiet();
  await r.put(undefined, step('one', 'Updated')); await raw(r, step('two', 'Missed')); approveInChat()(r);
  r.cc.replay(); await r.quiet();
  assert.deepEqual(titles(r), ['Updated', 'Missed']);
});

test('after a rewind past all that a surface has seen, only a plan that waits is applied', async (t) => {
  for (const waits of [false, true]) {
    const r = await rig(t, { open: false, items: { p: plan('Kept') } });
    r.cc.say('before'); await r.cc.turn('earlier'); await r.quiet(); // it has seen these
    r.cc.rewind(0); await raw(r, step('one', 'After the rewind')); if (!waits) approveInChat()(r);
    await r.quiet();
    assert.equal(titles(r)[0], waits ? 'After the rewind' : 'Kept');
  }
});

test('a plan that one surface had never goes to another', async (t) => {
  for (const open of [false, true]) {
    const r = await rig(t, { open }); await present(r, { p: plan() }); if (open) await until('the plan', () => r.view().plans.p);
    await r.put(undefined, { finished: true });
    await r.tool('update_surface', { surface: 'next', title: 'Next', ...sent({ a: text('x') }) });
    await r.post('open', { surface: 'next' }); await until('it to be followed', () => r.app.surfaces.tracked.get('next')?.live); await settle();
    assert.deepEqual([!!r.view().items.p, !!r.app.surfaces.view('next').items.p], [true, false]);
  }
});

test('creating, reopening and calling a surface read as many pages of a long session as of a short one, all before they write', async (t) => {
  for (const events of [10, 20000]) {
    const r = await rig(t, { open: false }); await r.put(undefined, { finished: true });
    for (let i = 0; i < events; i++) r.cc.say(`working ${i}`);
    let reads = []; const stored = () => (r.app.store.exists('next') ? JSON.stringify([r.app.store.meta('next'), r.app.store.state('next')]) : '');
    r.cc.hooks.read = (url) => { if (url.includes('/events')) reads.push(stored()); };
    const counted = async (act) => { reads = []; const before = stored(); await act(); assert.ok(reads.every((s) => s === before), 'no read after a write'); return reads.length; };
    const create = () => r.tool('update_surface', { surface: 'next', title: 'Next', ...sent({ a: text('x') }) });
    assert.equal(await counted(create), 2);
    assert.equal(await counted(() => r.tool('update_surface', { ...sent({ a: text('y') }) })), 2);
    await r.app.surfaces.setFinished('next', true);
    assert.equal(await counted(() => r.app.surfaces.setFinished('next', false)), 1);
  }
});

const later = (r) => { for (let i = 0; i < 600; i++) r.cc.say(`working ${i}`); };

test('a new surface gets the plan that waits however far back it is, and only then reads further than the latest events', async (t) => {
  for (const waits of [true, false]) {
    const r = await rig(t, { open: false }); await r.put(undefined, { finished: true });
    await present(r, { p: plan() }); if (!waits) approveInChat()(r); later(r);
    let reads = 0; r.cc.hooks.read = (url) => { if (url.includes('/events')) reads++; };
    await r.tool('update_surface', { surface: 'next', title: 'Next', ...sent({ a: text('x') }) });
    assert.deepEqual([reads, !!r.app.surfaces.view('next').items.p], waits ? [3, true] : [2, false]);
  }
});

test('a plan that waits when a surface is opened again is applied by the next call', async (t) => {
  for (const far of [false, true]) {
    const r = await rig(t, { open: false }); r.cc.ring = 500; await r.put(undefined, { finished: true });
    await present(r, { p: plan() }); if (far) later(r);
    await r.app.surfaces.setFinished('demo', false);
    await r.quiet();
    assert.ok(r.view().items.p);
  }
});
