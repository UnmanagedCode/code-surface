// Rule: what a file holds is what the page and the rules see, soon after it changes; another system is asked only while a
// page is open, less and less often while nothing changes; and the page can fetch only files that its surface names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { choice, rig, sent, settle, sharedWorkshop, sleep, text, until } from '../rig.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** A page's stream, as the browser holds it. */
async function openStream(t, r) {
  const stop = new AbortController();
  const res = await fetch(`${r.url}api/events?s=demo&page=p1`, { signal: stop.signal });
  res.body.pipeTo(new WritableStream()).catch(() => {});
  t.after(() => stop.abort());
}
/** The stub cc knows the project `here` on this machine and `far` on another system, whose commands run in a real shell. */
async function world(t, options = {}, open = true) {
  let clock = 1_000_000;
  const far = { calls: 0, down: false };
  const r = await rig(t, { open, options: { now: () => clock, pollMs: 1e6, ...options } });
  const dirs = Object.fromEntries(['here', 'far', 'tree'].map((n) => { const d = path.join(r.dir, n); fs.mkdirSync(d); return [n, d]; }));
  r.cc.hooks.http = async (req) => {
    if (req.url === '/api/projects/here/location') return { body: { system: 'local', path: dirs.here } };
    if (req.url === '/api/projects/here/worktrees') return { body: [{ worktreeName: 'fix-1', worktreePath: dirs.tree }] };
    if (req.url === '/api/projects/far/location') return { body: { system: 'box', remoteId: 'r1', path: dirs.far } };
    if (req.url !== '/api/exec') return null;
    far.calls++;
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw); far.last = b;
    if (far.down) return { status: 502, body: { code: 'UNREACHABLE', error: 'no route' } };
    const out = spawnSync(b.argv[0], b.argv.slice(1));
    return { body: { exitCode: out.status, stdout: out.stdout.toString('base64') } };
  };
  return Object.assign(r, { dirs, far, later: async (ms) => { clock += ms; await r.app.follower.tick(); } });
}
const shown = (r, n = 'a') => r.app.store.read('demo').items[n];

test('a local file: its change is shown, in a project, in a worktree and by absolute path, and never counts as an update', async (t) => {
  const r = await world(t);
  fs.writeFileSync(path.join(r.dirs.here, 'rows.json'), '[{"id":"x","n":1}]');
  fs.writeFileSync(path.join(r.dirs.tree, 'note.md'), 'one');
  await r.put({
    a: { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows: { file: { project: 'here', path: 'rows.json' } } } },
    b: { kind: 'text', data: { text: { file: { project: 'here', worktree: 'fix-1', path: 'note.md' } } } },
    c: r.file('whole.json', text('whole')),
  });
  assert.deepEqual([shown(r).data.rows[0].n, shown(r, 'b').data.text, shown(r, 'c').data.text], [1, 'one', 'whole']);
  await r.cc.turn(r.quiet); await settle();
  fs.writeFileSync(path.join(r.dirs.here, 'rows.json'), '[{"id":"x","n":22}]'); r.file('whole.json', text('changed'));
  await r.later(400);
  assert.deepEqual([shown(r).data.rows[0].n, shown(r, 'c').data.text], [22, 'changed']);
  r.cc.echo('go'); await r.cc.turn('Done.');
  await until('the reminder all the same', () => r.cc.prompts().length);
});

test('a half-written file keeps what was there; one that stays wrong is told to the session once', async (t) => {
  const r = await world(t);
  await r.put({ a: r.file('a.json', text('good')) });
  r.file('a.json', '{"kind": "te'); await r.later(400);
  assert.equal(shown(r).data.text, 'good');
  assert.deepEqual((await r.quiet()).problems, [], 'it may still be being written');
  r.file('a.json', text('better')); await r.later(400);
  assert.equal(shown(r).data.text, 'better');
  r.file('a.json', '{"kind": "nonsense"}'); await r.later(400); await r.later(1100); await r.later(1100);
  assert.equal(shown(r).data.text, 'better');
  const { problems } = await r.quiet();
  assert.equal(problems.length, 1); assert.match(problems[0], /^a \(.*"nonsense".*keeps the last content/);
  r.file('a.json', '{"kind": "te'); await r.later(400); await r.later(1100); assert.match((await r.quiet()).problems.join(), /not valid JSON: .*[^.]\. It comes from a file/);
  fs.rmSync(path.join(r.dir, 'a.json')); await r.later(400);
  assert.equal(shown(r).data.text, 'better', 'a file that vanished');
});

// Rule: the page says that what it shows of a file is old, but not while the file is only being written.
test('an item says which of its files is gone or cannot be used, until the file is right again or the surface is finished', async (t) => {
  const r = await world(t); await r.put({ a: r.file('a.json', text('good')), b: text('beside') });
  const file = path.join(r.dir, 'a.json'); const older = () => r.view().items.a.older;
  r.file('a.json', '{"kind": "te'); await r.later(400);
  r.file('a.json', text('better')); await r.later(1100);
  assert.equal(older(), undefined, 'it was being written');
  r.file('a.json', '{"kind": "nonsense"}'); await r.later(400); await r.later(1100);
  assert.deepEqual([older(), r.view().items.b.older], [[file], undefined]);
  r.file('a.json', text('right')); await r.later(400); assert.equal(older(), undefined);
  fs.rmSync(file); await r.later(400); assert.equal(older(), undefined); await r.later(1100); assert.deepEqual(older(), [file]);
  // What was known is of one file and of what was stored of it: read here before the follower looks again.
  const broken = async (name) => { r.file(name, '{"kind": "nonsense"}'); await r.later(400); await r.later(1100); assert.equal(older()?.length, 1); };
  const send = (source) => r.put({ a: source });
  r.file('a.json', text('right')); await r.later(400);
  await broken('a.json'); const same = r.file('a.json', text('fixed')); await send(same); assert.equal(older(), undefined, 'the same source again, fixed');
  await broken('a.json'); await send(r.file('other.json', text('other'))); assert.equal(older(), undefined, 'another file');
  await broken('other.json'); const absent = r.file('absent.json', text('none')); fs.rmSync(absent.file.path); await send(absent);
  assert.deepEqual([r.view().items.a.waiting, older()], ['file', undefined], 'a file that is not there yet');
  await send(r.file('a.json', text('last'))); await broken('a.json');
  await r.put(undefined, { finished: true }); assert.equal(older(), undefined);
});

test('a file that does not exist yet, one that is too large and an unknown project', async (t) => {
  const r = await world(t);
  const v = await r.put({ a: { file: { project: 'here', path: 'later.json' } } });
  assert.deepEqual([v.problems, v.no_data], [[], ['a, from later.json in here']]);
  assert.ok(r.view().items.a.waiting);
  fs.writeFileSync(path.join(r.dirs.here, 'later.json'), JSON.stringify(text('there now'))); await r.later(400);
  assert.equal(shown(r).data.text, 'there now');
  r.file('big.txt', 'x'.repeat(1024 * 1024 + 1));
  const say = async (file) => (await r.tool('update_surface', sent({ b: { kind: 'text', data: { text: { file } } } }))).error;
  assert.match(await say({ path: path.join(r.dir, 'big.txt') }), /larger than the limit of 1 MB/);
  assert.match(await say({ project: 'nope', path: 'x' }), /no project "nope"/);
  assert.match(await say({ project: 'here', worktree: 'nope', path: 'x' }), /no worktree "nope"/);
});

test('a question that comes from a file is asked and answered under the same rules', async (t) => {
  const r = await world(t);
  await r.put({ q: r.file('q.json', choice()) });
  const seen = r.key('q');
  r.file('q.json', choice('Which queue?')); await r.later(400);
  assert.notEqual(r.key('q'), seen);
  assert.equal((await r.submit({ answers: [{ ref: 'q', picks: ['sqlite'], seen }] })).code, 'STALE');
  assert.deepEqual(r.cc.prompts(), []);
});

test('another system: asked only with a page open, from 10 s up to 60 s apart, and at once again after a change or Refresh', async (t) => {
  const r = await world(t);
  fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'one');
  await r.put({ a: { kind: 'text', data: { text: { file: { project: 'far', path: 'n.txt' } } } } });
  assert.equal(shown(r).data.text, 'one');
  assert.deepEqual([r.far.last.system, r.far.last.remoteId, r.far.last.argv[0]], ['box', 'r1', 'sh']);
  let calls = r.far.calls;
  for (let i = 0; i < 20; i++) await r.later(10_000);
  assert.equal(r.far.calls, calls, 'no page, no question');
  await openStream(t, r); await until('the first read', () => r.far.calls > calls); await settle();
  calls = r.far.calls;
  const gaps = []; let since = 0;
  for (let i = 0; i < 400; i++) { await r.later(1000); since += 1; if (r.far.calls > calls) { calls = r.far.calls; gaps.push(since); since = 0; } }
  assert.ok(gaps[0] >= 9 && gaps[0] <= 16, `${gaps}`); assert.ok(gaps.at(-1) >= 60 && gaps.at(-1) <= 61, `${gaps}`);
  assert.deepEqual([...gaps].slice(1).sort((a, b) => a - b), gaps.slice(1), 'never sooner while nothing changes');
  fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'two');
  await r.later(61_000);
  assert.equal(shown(r).data.text, 'two');
  calls = r.far.calls; await r.later(9000); assert.equal(r.far.calls, calls);
  await r.later(1500); assert.equal(r.far.calls, calls + 1, 'back to 10 s after a change');
  fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'three');
  await r.post('refresh');
  assert.equal(shown(r).data.text, 'three');
});

test('another system that cannot be reached: what was read stays, it is said, and asking goes on', async (t) => {
  const r = await world(t);
  fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'one');
  await r.put({ a: { kind: 'text', data: { text: { file: { project: 'far', path: 'n.txt' } } } } });
  await openStream(t, r); await settle();
  assert.deepEqual(r.view().items.a.sources.map((s) => [s.project, s.system, s.unreachable]), [['far', 'box', false]]);
  r.far.down = true; await r.later(61_000);
  assert.equal(shown(r).data.text, 'one');
  assert.equal(r.view().items.a.sources[0].unreachable, true);
  r.far.down = false; fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'two'); await r.later(61_000);
  assert.deepEqual([shown(r).data.text, r.view().items.a.sources[0].unreachable], ['two', false]);
});

test('images are served by the surface that names them, and no other file is', async (t) => {
  const r = await world(t);
  fs.writeFileSync(path.join(r.dirs.far, 'far.png'), PNG); r.file('near.png', PNG); r.file('secret.png', PNG);
  await r.put({ a: { kind: 'image', data: { alt: 'Near', src: { file: { path: path.join(r.dir, 'near.png') } } } }, b: { kind: 'image', data: { alt: 'Far', src: { file: { project: 'far', path: 'far.png' } } } }, c: { kind: 'text', data: { text: { file: { path: path.join(r.dir, 'a.txt') } } } } });
  for (const n of ['a', 'b']) {
    const res = await fetch(r.url + shown(r, n).data.src);
    assert.equal(res.status, 200); assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
    assert.match(res.headers.get('content-security-policy'), /sandbox/);
  }
  const { refId } = await import('../../src/files.js');
  const status = async (surface, ref) => (await fetch(`${r.url}file/${surface}/${refId(ref)}`)).status;
  assert.equal(await status('demo', { path: path.join(r.dir, 'secret.png') }), 404);
  assert.equal(await status('demo', { path: path.join(r.dir, 'a.txt') }), 404);
  assert.equal(await status('other', { path: path.join(r.dir, 'near.png') }), 404);
  assert.equal((await fetch(`${r.url}file/demo/..%2f..%2fstore.json`)).status, 404);
});

test('a finished surface does not read its files', async (t) => {
  const r = await world(t);
  await r.put({ a: r.file('a.json', text('one')) });
  await r.post('finish'); await settle();
  r.file('a.json', text('two')); await r.later(400);
  assert.equal(shown(r).data.text, 'one');
});

// Rule: an agent checks its surface before the user opens it, so a running session is enough for the files on this machine.
test('a surface whose page was never opened follows local files while its session runs, and asks no other system', async (t) => {
  const r = await world(t, {}, false); const isLive = () => r.app.surfaces.isLive('sess1');
  fs.writeFileSync(path.join(r.dirs.far, 'n.txt'), 'one');
  const first = await r.put({ a: r.file('a.json', text('one')), late: { file: { path: path.join(r.dir, 'late.json') } }, far: { kind: 'text', data: { text: { file: { project: 'far', path: 'n.txt' } } } } });
  assert.equal(first.no_data.length, 1); const { calls } = r.far;
  r.file('a.json', text('two')); r.file('late.json', text('there now')); await r.later(400);
  const v = await r.tool('read_surface', { context: ['a', 'late'] });
  assert.match(v.full.context.a, /two/); assert.match(v.full.context.late, /there now/); assert.deepEqual(v.no_data, []);
  await r.later(61_000); assert.equal(r.far.calls, calls, 'no page, no question'); assert.equal(r.app.surfaces.tracked.has('demo'), false, 'it was never opened');
  r.cc.set({ status: 'exited' }); await until('the session to end', () => !isLive());
  r.file('a.json', text('three')); await r.later(400); assert.equal(shown(r).data.text, 'two');
  r.cc.set({ status: 'idle' }); await until('the session to run again', isLive); await r.later(400); assert.equal(shown(r).data.text, 'three');
});

test('a restart of the backend: the page gets the files\' content again', async (t) => {
  const r = await world(t);
  await r.put({ a: r.file('a.json', text('one')) });
  await r.stop(); await r.boot(); await r.later(400);
  assert.equal(shown(r).data.text, 'one');
});

test('a page that said goodbye, or is no longer heard from, is not open, though its stream never closes', async (t) => {
  const r = await world(t, { goneMs: 400 });
  const page = async () => (await r.tool('read_surface')).page;
  await openStream(t, r); assert.equal(await page(), 'open');
  for (let i = 0; i < 5; i++) { await sleep(150); await r.post('page', { page: 'p1' }); }
  assert.equal(await page(), 'open', 'heard from in time');
  await r.post('page', { page: 'p1', leaving: true });
  assert.equal(await page(), 'closed');
  await openStream(t, r); assert.equal(await page(), 'open');
  await until('the silent page to be given up', async () => await page() === 'closed', 2000);
});

// Rule: a worker never sees a refusal, so a field in its item that the kind does not know is left out, and the rest is shown.
test("a whole item from a worker's file is shown without a field that its kind does not know; the conductor's own item is refused", async (t) => {
  const r = await rig(t); const item = (words) => r.file('w.json', { kind: 'plan', version: 1, data: { items: [{ id: 'a', title: words, why: 'lost' }], notes: 'x' } });
  assert.deepEqual((await r.put({ w: item('One') })).problems, []);
  item('Two'); await until('the change', () => r.view().items.w.data.items[0].title === 'Two');
  assert.match((await r.tool('update_surface', { surface: 'demo', ...sent({ x: { kind: 'text', data: { text: 'x', note: 'mine' } } }) })).error, /no field "note"/);
});

// Rule: a file may name any kind that an item may, also one that came with the plugin or was saved after the item was sent; that does not count as an update.
test('a kind that a file names later is taken from the library, and the item keeps the time it was sent; wrong data for it is told once', async (t) => {
  const r = await world(t); const line = (title) => ({ kind: 'timeline', data: { events: [{ id: 'a', title, at: '2026' }] } });
  await r.put({ w: r.file('w.json', text('one')), p: { kind: 'page', data: { parts: [{ id: 'in', ...r.file('p.json', text('one')) }] } } });
  const times = () => ['w', 'p', 'p/in'].map((ref) => r.view().sentAt[ref]); const sentAt = times(); const { spoke } = r.app.store.state('demo');
  r.file('w.json', { kind: 'timeline', data: { events: 'none' } });
  for (const ms of [400, 1100, 1100]) await r.later(ms);
  const told = r.app.surfaces.takeProblems('demo'); assert.equal(told.length, 1); assert.match(told[0].message, /"events" must be a list.*keeps the last content/); assert.equal(r.view().items.w.data.text, 'one');
  r.file('w.json', line('Copy')); r.file('p.json', line('Switch')); await r.later(400);
  assert.deepEqual([r.view().items.w.kind, r.view().items.p.data.parts[0].kind], ['timeline', 'timeline']);
  assert.deepEqual([times(), r.app.store.state('demo').spoke], [sentAt, spoke]);
  assert.deepEqual([Object.keys(r.view().items.w.components), Object.keys(r.view().items.p.components), (await r.quiet()).problems], [['Timeline'], ['Timeline'], []]);
  r.file('w.json', { kind: 'nonsense' }); for (const ms of [400, 1100]) await r.later(ms);
  assert.match((await r.quiet()).problems.join(), /"nonsense"/, 'a kind that the library does not have either');
});

// Rule: `fields` means the same in every component: the conductor's stray field is refused, a worker's is left out.
test('a component of an agent that exports `fields` refuses others; one that does not takes any', async (t) => {
  const r = await rig(t); const draw = `export default ({ data }) => <p>{data.n}</p>;`; const put = (kind, data) => r.tool('update_surface', sent({ x: { kind, data } }));
  await r.put(undefined, { components: { Strict: `export const fields = { n: 'text' };\n${draw}`, Loose: draw } });
  assert.match((await put('strict', { n: 1, m: 2 })).error, /"data" has no field "m".*It takes "n"/); assert.equal((await put('strict', { n: 1 })).error, undefined); assert.equal((await put('loose', { n: 1, m: 2 })).error, undefined);
  assert.deepEqual((await r.put({ w: r.file('w.json', { kind: 'strict', data: { n: 1, m: 2 } }) })).problems, []);
});

test('an export called `fields` in another shape is refused once, on the component, with the shape it should have', async (t) => {
  const r = await rig(t); const own = (fields) => ({ Own: `export const fields = ${fields};\nexport default ({ data }) => <p>{data.n}</p>;` });
  const items = { x: { kind: 'own', data: { n: 1 } }, y: { kind: 'own', data: { n: 2 } } };
  for (const odd of ["['name', 'size']", "'n'", '{ n: { label: 1 } }', '{ n: String }']) {
    const v = await r.tool('update_surface', { ...sent(items), components: own(odd) });
    assert.equal(v.details?.problems.length, 1, `${odd}: ${v.error}`); assert.match(v.error, /Own\.tsx: .*"fields".*'text'/); assert.doesNotMatch(v.error, /"0"/);
  }
  assert.equal((await r.tool('update_surface', { ...sent(items), components: own("{ n: 'text', more: [{ id: 'text', state: { one: ['a'] } }], own: 'any', on: 'flag' }") })).error, undefined);
});

test('after a restart, an update beside an item whose file was not read yet leaves that item its component', async (t) => {
  const r = await world(t); await r.put({ w: r.file('w.json', { kind: 'timeline', data: { events: [{ id: 'a', title: 'A', at: '2026' }] } }) });
  const used = () => Object.keys(r.app.store.record('demo', 'w').components); assert.deepEqual(used(), ['Timeline']);
  await r.stop(); await r.boot(); await r.put({ y: text('beside') }); assert.deepEqual(used(), ['Timeline']);
  await r.later(400); assert.deepEqual([shown(r, 'w').kind, used()], ['timeline', ['Timeline']]);
});

// Rule: a file fills one piece of the context, whatever shows it, and that piece is written nowhere else.
describe('a piece that a file fills', () => {
  const ROWS = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]; const say = (r, change) => r.tool('update_surface', change);
  const table = (rows) => ({ kind: 'table', bind: { rows }, settings: { columns: [{ id: 'n', label: 'N' }] } });
  /** A source for `r.file`'s file. */
  const from = (r, name, v) => { const { file } = r.file(name, v); return { file }; };

  test('is one at the top, one deeper in, or one entry of a list, which keeps its id', async (t) => {
    const r = await world(t); const v = await say(r, { layout: { x: table('top'), y: table('in/rows'), z: table('list') }, set: { in: { note: 1 }, list: [{ id: 'own', n: 0 }] }, sources: { top: from(r, 'top.json', ROWS), 'in/rows': from(r, 'in.json', ROWS), 'list/filed': from(r, 'one.json', { n: 5 }) } });
    assert.deepEqual([v.error, v.problems], [undefined, []]); assert.deepEqual(['x', 'y', 'z'].map((n) => shown(r, n).data.rows), [ROWS, ROWS, [{ id: 'own', n: 0 }, { id: 'filed', n: 5 }]]);
    r.file('one.json', { n: 6 }); await r.later(1000); assert.deepEqual(shown(r, 'z').data.rows, [{ id: 'own', n: 0 }, { id: 'filed', n: 6 }]);
  });
  test('cannot be set, in it or around it; `remove` gives it back', async (t) => {
    const r = await world(t); await say(r, { layout: { y: table('in/rows') }, set: { in: {} }, sources: { 'in/rows': from(r, 'in.json', ROWS) } }); const before = JSON.stringify(r.app.store.meta('demo'));
    for (const [change, says] of [[{ set: { 'in/rows': [] } }, /"in\/rows" is filled from .*in\.json/], [{ set: { 'in/rows/a/n': 3 } }, /"in\/rows" is filled from/], [{ set: { in: { rows: [] } } }, /This would overwrite "in\/rows"/], [{ list_order: { 'in/rows': ['b'] } }, /"in\/rows" is filled from/]]) assert.match((await say(r, change)).error, says);
    assert.equal(JSON.stringify(r.app.store.meta('demo')), before);
    assert.equal((await say(r, { remove: ['in/rows'], set: { 'in/rows': [ROWS[1]] } })).error, undefined); r.file('in.json', []); await r.later(1000); assert.deepEqual(shown(r, 'y').data.rows, [ROWS[1]]);
  });
  test('holds its last content after a restart, also when the file has gone', async (t) => {
    const r = await world(t); await say(r, { layout: { x: table('top') }, sources: { top: from(r, 'top.json', ROWS) } });
    fs.rmSync(path.join(r.dir, 'top.json')); await r.stop(); await r.boot(); assert.deepEqual(shown(r, 'x').data.rows, ROWS); await r.later(1000); assert.deepEqual(shown(r, 'x').data.rows, ROWS);
  });

  const board = { kind: 'board', bind: { lanes: 'lanes', cards: 'cards' } }; const lanes = (...ids) => ids.map((id) => ({ id, label: id })); const cards = (lane) => [{ id: 'c', title: 'Card', lane }];
  const two = async (t) => { const r = await world(t); assert.equal((await say(r, { layout: { b: board, x: table('top') }, sources: { lanes: from(r, 'lanes.json', lanes('todo')), cards: from(r, 'cards.json', cards('todo')), top: from(r, 'top.json', ROWS) } })).error, undefined); return r; };
  test('changes together with another when neither fits the old content of the other', async (t) => {
    const r = await two(t); r.file('lanes.json', lanes('done')); r.file('cards.json', cards('done')); await r.later(1000);
    assert.deepEqual([shown(r, 'b').data, (await r.quiet()).problems], [{ lanes: lanes('done'), cards: cards('done') }, []]);
  });
  test('does not hold up another item when it is broken, and is told at the second look, once', async (t) => {
    const r = await two(t); r.file('cards.json', cards('nowhere')); r.file('top.json', [ROWS[0]]); await r.later(1000);
    assert.deepEqual([shown(r, 'x').data.rows, shown(r, 'b').data.cards, r.app.surfaces.takeProblems('demo')], [[ROWS[0]], cards('todo'), []]);
    await r.later(1000); const told = r.app.surfaces.takeProblems('demo'); assert.equal(told.length, 1); assert.match(told[0].message, /"nowhere".*keeps the last content/); assert.equal(told[0].path, 'cards');
    await r.later(1000); assert.deepEqual(r.app.surfaces.takeProblems('demo'), []);
    await say(r, { layout: { y: table('top') } }); await r.later(1000); await r.later(1000); assert.deepEqual(r.app.surfaces.takeProblems('demo'), [], 'nor again after an update beside it');
    r.file('cards.json', cards('todo').map((c) => ({ ...c, title: 'New' }))); await r.later(1000); assert.equal(shown(r, 'b').data.cards[0].title, 'New');
  });
  test('is tried again when the conductor makes room for it', async (t) => {
    const r = await two(t); r.file('cards.json', cards('doing')); await r.later(1000); await r.later(1000);
    await say(r, { remove: ['lanes'], set: { lanes: lanes('todo', 'doing') } }); await r.later(1000); assert.equal(shown(r, 'b').data.cards[0].lane, 'doing');
  });
  test('is a picture that is still served after a restart with an empty cache', async (t) => {
    const r = await world(t); fs.writeFileSync(path.join(r.dirs.far, 'far.png'), PNG); await say(r, { layout: { i: { kind: 'image', bind: { src: 'pic' } } }, sources: { pic: { file: { project: 'far', path: 'far.png' } } } });
    await r.stop(); fs.rmSync(path.join(sharedWorkshop().cacheDir, 'files'), { recursive: true }); await r.boot();
    const res = await fetch(r.url + shown(r, 'i').data.src); assert.equal(res.status, 200); assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  });

  test('of one file at two paths: each path keeps its own times, marks, drafts and sent values', async (t) => {
    const r = await rig(t); const file = from(r, 'rows.json', ROWS); // `mixed` also shows an entry that the conductor wrote
    const mixed = { kind: 'page', parts: [{ id: 'filed', ...table('one') }, { id: 'own', ...table('own') }] };
    assert.deepEqual((await say(r, { layout: { mixed, other: table('two') }, set: { own: [{ id: 'a', n: 9 }] }, sources: { one: file, two: file } })).problems, []);
    await say(r, { needs_you: { mixed: ['filed/a'], other: ['a'] } }); const times = () => r.view().sentAt; const was = times();
    const on = (ref) => ({ ref, label: ref, ...r.words(ref) }); const drafts = ['mixed/filed/a', 'other/a'].map((ref) => ({ ...on(ref), text: `about ${ref}` }));
    await r.submit({ fields: ['mixed/filed/b', 'other/b'].map((ref) => ({ ...on(ref), value: '7', start: '2' })) }); const unwritten = async () => (await r.tool('read_surface')).unwritten.map((u) => u.ref);
    assert.deepEqual(await unwritten(), ['mixed/filed/b', 'other/b']);
    r.file('rows.json', [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'c', n: 3 }]); await until('the file', () => r.view().items.other.data.rows.length === 3);
    assert.deepEqual([times()['mixed/filed/a'], times()['other/a'], await unwritten()], [was['mixed/filed/a'], was['other/a'], ['mixed/filed/b', 'other/b']], 'a file is no word of the conductor');
    await say(r, { sources: { two: file } }); const now = times();
    assert.deepEqual([now['mixed/filed/a'], now['mixed/own/a']], [was['mixed/filed/a'], was['mixed/own/a']]); assert.ok(now['other/a'] > was['other/a']); assert.deepEqual(await unwritten(), ['mixed/filed/b']);
    r.file('rows.json', [{ id: 'a', n: 100 }, { id: 'b', n: 2 }]); await until('the file', () => r.view().items.other.data.rows[0].n === 100);
    await r.submit({ comments: drafts }); assert.deepEqual(r.view().needs, ['other/a'], 'the words were from before that path was sent again');
  });
});

// Rule: with `list: true` a file is a list, one JSON object per line, for any component; a line keeps its id as the file grows, and a line that cannot be used is told once and holds up no other.
describe('a file that is a list', () => {
  const ROWS = `export const check = (d) => (Array.isArray(d.rows) ? null : '"rows" must be a list.');\nexport default ({ data }) => <ul>{data.rows.map((e) => <li key={e.id}>{e.n}</li>)}</ul>;`;
  const file = (r, name = 'feed.jsonl') => path.join(r.dir, name); const list = (r, name) => ({ file: { path: file(r, name), list: true } });
  const add = (r, words) => fs.appendFileSync(file(r), words); const rows = (r) => shown(r, 'x').data.rows; const ids = (r) => rows(r).map((e) => e.id);
  const say = (r, change) => r.tool('update_surface', change); const told = (r) => r.app.surfaces.takeProblems('demo').map((p) => `${p.at}: ${p.message}`);
  /** A surface whose item `x` draws the file with this text. */
  const open = async (t, words, opened = true) => {
    const r = await world(t, {}, opened); r.file('feed.jsonl', words);
    const v = await say(r, { components: { Rows: ROWS }, layout: { x: { kind: 'rows', bind: { rows: 'feed' } } }, sources: { feed: list(r) } });
    assert.equal(v.error, undefined); return Object.assign(r, { first: v });
  };

  test('any component gets its entries, whatever the name of the file; one entry that is appended is shown', async (t) => {
    const r = await open(t, '{"n":1}\n{"n":2}\n'); assert.deepEqual([r.first.problems, r.first.no_data], [[], []]); assert.deepEqual(rows(r), [{ n: 1, id: 'line-1' }, { n: 2, id: 'line-2' }]);
    add(r, '{"n":3}\n'); await r.later(400); assert.deepEqual(rows(r).at(-1), { n: 3, id: 'line-3' });
    for (const name of ['log.json', 'log.txt', 'log.png']) { r.file(name, '{"n":7}\n{"n":8}\n'); assert.equal((await say(r, { sources: { feed: list(r, name) } })).error, undefined, name); assert.deepEqual(rows(r).map((e) => e.n), [7, 8], name); }
  });

  test('ids stay as the file grows, also after an empty and a broken line, and a comment on one goes out unmarked', async (t) => {
    const r = await open(t, '{"n":1}\n{"n":2}\n'); const comment = { ref: 'x/line-2', label: 'Two', text: 'why?', ...r.words('x/line-2') };
    add(r, '\nnonsense\n{"n":5}\n'); await r.later(400); assert.deepEqual(ids(r), ['line-1', 'line-2', 'line-5']);
    add(r, '{"n":6}\n'); await r.later(400); assert.deepEqual(ids(r), ['line-1', 'line-2', 'line-5', 'line-6']);
    await r.submit({ comments: [comment] }); assert.deepEqual(r.cc.prompts(), ['On "Two" (x/line-2): why?']);
  });

  test('an entry keeps a usable id of its own; one that is taken, no id, or in the form of a line gives way to its line, and no entry is lost', async (t) => {
    const r = await open(t, ['{"id":"a","n":1}', '{"id":"a","n":2}', '{"id":7,"n":3}', '{"id":"a b","n":4}', '{"id":"line-9","n":5}', '{"id":"line-6","n":6}', '{"id":"b","n":7}', ''].join('\n'));
    assert.deepEqual(rows(r).map((e) => [e.id, e.n]), [['a', 1], ['line-2', 2], ['line-3', 3], ['line-4', 4], ['line-5', 5], ['line-6', 6], ['b', 7]]); assert.deepEqual(r.first.problems, []);
  });

  test('a last line that is half written is not shown and never told, and shown once it is whole, also without a newline', async (t) => {
    const r = await open(t, '{"n":1}\n{"n":'); assert.deepEqual([r.first.problems, ids(r)], [[], ['line-1']]);
    for (const ms of [400, 1100, 1100]) await r.later(ms); assert.deepEqual(told(r), []);
    add(r, '2}'); await r.later(400); assert.deepEqual([ids(r), told(r)], [['line-1', 'line-2'], []]);
  });

  test('a line that cannot be used is left out and told once, not again when the file grows or after a restart; the next one is told alone', async (t) => {
    const r = await open(t, '{"n":1}\n'); add(r, 'nonsense\n{"n":3}\n'); await r.later(400);
    assert.deepEqual([ids(r), told(r)], [['line-1', 'line-3'], [`feed: Left out of ${file(r)}: line 2 is not valid JSON.`]]);
    add(r, '{"n":4}\n'); await r.later(400); assert.deepEqual([ids(r).length, told(r)], [3, []]);
    await r.stop(); await r.boot(); await r.later(400); add(r, '{"n":5}\n'); await r.later(400); assert.deepEqual([ids(r).length, told(r)], [4, []]);
    add(r, '[6]\n{"n":7,"in":[{"id":"z"},{"id":"z"}]}\n{"n":8}\n'); await r.later(400);
    assert.deepEqual([ids(r).at(-1), told(r)], ['line-8', [`feed: Left out of ${file(r)}: line 6 is no object; line 7 has the id "z" twice in one list.`]]);
  });

  test('a line that cannot be used is told in the next answer, once, also before the page was ever opened', async (t) => {
    const r = await open(t, '{"n":1}\n', false); const read = () => r.tool('read_surface', { context: ['feed'] });
    add(r, 'nonsense\n{"n":3}\n'); await r.later(400); const v = await read();
    assert.deepEqual([JSON.parse(v.full.context.feed).map((e) => e.id), v.problems], [['line-1', 'line-3'], [`feed: Left out of ${file(r)}: line 2 is not valid JSON.`]]);
    await r.later(400); assert.deepEqual((await read()).problems, []);
  });

  test('lines that cannot be used when the source is named are in the problems of that answer, at most ten by number, and the update holds', async (t) => {
    const r = await open(t, `{"n":1}\n${'nonsense\n'.repeat(12)}`); assert.deepEqual(ids(r), ['line-1']);
    assert.equal(r.first.problems.length, 1); assert.match(r.first.problems[0], /^feed: Left out of .*feed\.jsonl: line 2 is not valid JSON; .*line 11 is not valid JSON and 2 more\.$/);
    await r.later(400); assert.deepEqual((await r.quiet()).problems, []);
  });

  test('without the flag the same file stays a text, also beside the list; with a flag that is not true it is refused', async (t) => {
    const r = await open(t, '{"n":1}\n'); const plain = { file: { path: file(r) } };
    assert.deepEqual((await say(r, { layout: { y: { kind: 'text', bind: { text: 'raw' } } }, sources: { raw: plain } })).problems, []);
    add(r, '{"n":2}\n'); await r.later(400); assert.deepEqual([shown(r, 'y').data.text, ids(r)], ['{"n":1}\n{"n":2}\n', ['line-1', 'line-2']]);
    assert.match((await say(r, { sources: { feed: plain } })).error, /"rows" must be a list/, 'the flag makes it another source');
    for (const wrong of ['yes', false]) assert.match((await say(r, { sources: { feed: { file: { path: file(r), list: wrong } } } })).error, /"list" that is not true/);
  });

  test('on another System is read, and grows', async (t) => {
    const r = await open(t, ''); const at = path.join(r.dirs.far, 'feed.jsonl'); fs.writeFileSync(at, '{"n":1}\n');
    assert.deepEqual((await say(r, { sources: { feed: { file: { project: 'far', path: 'feed.jsonl', list: true } } } })).problems, []); assert.deepEqual(ids(r), ['line-1']);
    await openStream(t, r); await settle(); fs.appendFileSync(at, 'nonsense\n{"n":3}\n'); await r.later(61_000);
    assert.deepEqual([ids(r), told(r)], [['line-1', 'line-3'], ['feed: Left out of feed.jsonl in far: line 2 is not valid JSON.']]);
  });
});
