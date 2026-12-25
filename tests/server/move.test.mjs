// Rule: a surface kept as loose files moves whole, with its order, answers, open plan and sent drafts, or not at all; and
// the source is never changed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { moveSurface } from '../../scripts/move-surface.mjs';
import { choice, plan, rig, settle, sharedWorkshop, text } from '../rig.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => [f, `${fs.statSync(f).mtimeMs} ${fs.readFileSync(f, 'base64')}`]));

/** A surface as loose files, for the session and plan that the stub cc has. */
async function loose(t, { items = {}, state = {}, open = true } = {}) {
  const r = await rig(t, { open }); const id = 'plan-1';
  const text_ = '# The plan'; r.cc.emit({ kind: 'plan_request', toolUseId: id, plan: text_, planPath: null }); r.cc.set({ awaitingUser: 'plan', awaitingUserSource: 'tool' });
  await r.stop(); fs.rmSync(r.data, { recursive: true });
  const projects = path.join(r.dir, 'projects'); const from = path.join(projects, '.conduct/surfaces/demo'); fs.mkdirSync(path.join(from, 'shots'), { recursive: true });
  const write = (f, v) => { const p = path.join(from, f); const raw = typeof v === 'string' ? v : JSON.stringify(v); fs.writeFileSync(p, raw); const { mtimeMs } = fs.statSync(p); return `${createHash('sha1').update(raw).digest('hex').slice(0, 12)}-${mtimeMs}`; };
  const stamps = Object.fromEntries(Object.entries({ q: choice(), old: choice('Since rewritten?'), p: plan(), a: text('kept'), pic: { kind: 'page', version: 1, data: { parts: [{ id: 'one', kind: 'image', data: { src: 'shots/x.png', alt: 'A dot' } }] } }, ...items }).map(([n, v]) => [n, write(`${n}.json`, v)]));
  fs.writeFileSync(path.join(from, 'shots/x.png'), PNG);
  fs.mkdirSync(path.join(projects, 'far/out'), { recursive: true }); fs.writeFileSync(path.join(projects, 'far/out/item.json'), JSON.stringify({ kind: 'text', version: 1, data: { text: 'from a worker' } }));
  write('surface.json', { title: 'Moved', session: 'sess1', order: ['p', 'far', 'q', 'gone'], files: { far: 'far/out/item.json' } });
  const stateFile = path.join(r.dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ openedAt: 5, answered: { q: stamps.q, old: 'other-1' }, said: { q: 'SQLite' }, sentDrafts: ['d1'], submits: ['s1'], applied: ['plan:x', `plan:${id}`], blockError: null, plan: { toolUseId: id, items: { p: stamps.p }, text: text_ }, ...state }));
  return Object.assign(r, { from, stateFile, before: all(from), move: () => moveSurface({ from, state: stateFile, data: r.data, workshop: sharedWorkshop() }) });
}

test('order, answers, the open plan, sent drafts, pictures and named files come along, and the source stays as it was', async (t) => {
  const r = await loose(t);
  assert.deepEqual((await r.move()).dropped, ['old'], 'an answer to a question that has changed since does not count');
  assert.deepEqual(all(r.from), r.before);
  await r.boot(); await settle(); await r.app.follower.tick();
  const v = r.view(); const { items } = r.app.store.read('demo');
  assert.deepEqual([v.title, v.order.slice(0, 3)], ['Moved', ['p', 'far', 'q']]);
  assert.deepEqual([v.questions.q.said, v.questions.q.answered, v.questions.old.answered], ['SQLite', true, false]);
  assert.equal(items.far.data.text, 'from a worker');
  assert.equal((await fetch(r.url + items.pic.data.parts[0].data.src)).status, 200);
  assert.deepEqual(r.app.store.state('demo').sentDrafts, ['d1']);
  assert.equal(v.plans.p.problem, null);
  const done = await r.submit({ plan: { action: 'approve', toolUseId: 'plan-1', item: 'p' } });
  assert.equal(done.status, 200, done.error);
  assert.match(r.cc.prompts().at(-1), /^I approve/);
});

test('a surface that was closed is finished', async (t) => {
  const r = await loose(t, { state: { closedFor: 'sess1' }, open: false });
  await r.move(); await r.boot();
  assert.equal(r.view().finished, true);
});

for (const [why, options, words] of [
  ['an item that does not draw', { items: { bad: { kind: 'compare', version: 1, data: {} }, worse: { kind: 'nonsense', version: 1, data: {} } } }, [/bad: "options"/, /worse: .*"nonsense"/]],
  ['a file that is not JSON', { items: { bad: '{"kind":' } }, [/bad\.json is not valid JSON/]],
]) test(`refused, with every reason and nothing written: ${why}`, async (t) => {
  const r = await loose(t, options);
  await assert.rejects(r.move(), (e) => words.every((w) => w.test(e.message)) && /Nothing was moved/.test(e.message));
  assert.deepEqual([fs.readdirSync(r.data), all(r.from)], [[], r.before]);
});

test('refused when the plugin already has a surface of that name, which stays', async (t) => {
  const r = await loose(t);
  await r.move(); const was = all(path.join(r.data, 'surfaces'));
  await assert.rejects(r.move(), /already has a surface "demo"/);
  assert.deepEqual(all(path.join(r.data, 'surfaces')), was);
});

test('as a command: it says what is missing, and what it did', async (t) => {
  const r = await loose(t); const script = fileURLToPath(new URL('../../scripts/move-surface.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  assert.match(run('--from', r.from).stderr, /^usage/);
  const out = run('--from', r.from, '--state', r.stateFile, '--data', r.data);
  assert.equal(out.status, 0, out.stderr); assert.match(out.stdout, /^Moved "demo"/);
});

test('an old item with a field that its kind does not know moves, keeps it, and the output names it', async (t) => {
  const r = await loose(t, { items: { odd: { kind: 'text', version: 1, data: { text: 'shown', remark: 'not shown', extra: 1 } }, steps: { kind: 'plan', version: 1, data: { items: [{ id: 'a', title: 'A', detail: 'kept', owner: 'me' }] } } } });
  const { unshown } = await r.move(); assert.equal(unshown.length, 2); assert.match(unshown.join('\n'), /odd: .*"remark", "extra"[^]*steps: .*"owner"/);
  await r.boot(); assert.deepEqual(r.view().items.odd.data, { text: 'shown', remark: 'not shown', extra: 1 });
});
