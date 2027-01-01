// Rule: a session is told as what cc's rows say of it, with since when only where that was seen to begin, and nothing is told
// while cc is not heard. The states travel beside a surface's state and change nothing of it.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createSessions, KEEP_GONE, stateOf } from '../../src/sessions.js';
import { choice, rig, text, until } from '../rig.mjs';

const row = (sessionId, patch = {}) => ({ sessionId, status: 'idle', displayStatus: patch.status ?? 'idle', awaitingUser: null, awaitingWake: false, waitingOnJob: false, backgroundRuns: [], ...patch });

test('the state of a row is the first that fits: crashed, not running, waiting on you, working, on a program, on a worker, on a job, idle', () => {
  const run = [{ runId: 'r' }];
  const TABLE = [
    [undefined, 'gone'], [row('a', { status: 'exited', awaitingUser: 'plan' }), 'gone'], [row('a', { status: 'crashed', awaitingWake: true }), 'crashed'],
    [row('a', { status: 'turn', awaitingUser: 'question', awaitingWake: true }), 'you'], [row('a', { status: 'turn', awaitingWake: true }), 'working'], [row('a', { status: 'spawning' }), 'working'],
    [row('a', { displayStatus: 'running' }), 'working'], [row('a', { awaitingWake: true, backgroundRuns: run, waitingOnJob: true }), 'program'],
    [row('a', { awaitingWake: true, waitingOnJob: true }), 'worker'], [row('a', { waitingOnJob: true }), 'job'], [row('a'), 'idle'], [row('a', { backgroundRuns: run }), 'idle'],
  ];
  for (const [given, want] of TABLE) assert.equal(stateOf(given), want, JSON.stringify(given));
});

/** `createSessions` on a cc whose rows and a link whose connection the test sets, and a clock that it moves. */
function bare() {
  const link = Object.assign(new EventEmitter(), { open: true, isOpen: () => link.open });
  const cc = { rows: [], sessions: async () => cc.rows };
  const clock = { at: 1000 };
  const sessions = createSessions({ cc, link, now: () => clock.at });
  const read = async (...rows) => { cc.rows = rows; await sessions.read(); return sessions.told(); };
  const drop = () => { link.open = false; link.emit('close'); };
  return { link, cc, clock, sessions, read, drop };
}

test('`since` is unknown on the first read, is set when a change is seen, and stays while the state does', async () => {
  const { clock, read } = bare();
  assert.deepEqual(await read(row('a', { status: 'turn' })), { a: { state: 'working', since: null } });
  clock.at = 2000; assert.deepEqual(await read(row('a', { status: 'turn' })), { a: { state: 'working', since: null } });
  clock.at = 3000; assert.deepEqual(await read(row('a', { awaitingWake: true }), row('w', { status: 'turn' })), { a: { state: 'worker', since: 3000 }, w: { state: 'working', since: 3000 } });
  clock.at = 4000; assert.deepEqual((await read(row('a', { awaitingWake: true }), row('w'))).a, { state: 'worker', since: 3000 });
});

test('a session that leaves the rows is not running from then on, and only so many of those are still told', async () => {
  const { clock, read } = bare();
  await read(row('a'), row('w'));
  clock.at = 2000; assert.deepEqual((await read(row('a'))).w, { state: 'gone', since: 2000 });
  clock.at = 3000; assert.deepEqual((await read(row('a'))).w, { state: 'gone', since: 2000 });
  const many = Array.from({ length: KEEP_GONE }, (_, i) => row(`m${i}`));
  await read(row('a'), ...many);
  clock.at = 4000; const told = await read(row('a'));
  assert.deepEqual([Object.values(told).filter((e) => e.state === 'gone').length, 'w' in told, 'm0' in told], [KEEP_GONE, false, true]);
});

test('a live row of a session counts before one that has ended', async () => {
  const { read } = bare();
  assert.equal((await read(row('a', { status: 'exited' }), row('a', { status: 'turn' }), row('a', { status: 'crashed' }))).a.state, 'working');
});

test('a read that lands after a later one changes nothing', async () => {
  const { cc, sessions } = bare();
  const pending = []; cc.sessions = () => new Promise((resolve) => pending.push(resolve));
  const older = sessions.read(); const newer = sessions.read();
  pending[1]([row('a')]); await newer;
  pending[0]([row('a', { status: 'turn' })]); await older;
  assert.deepEqual([sessions.told().a.state, sessions.rowOf('a').status], ['idle', 'idle']);
});

test('nothing is told after the connection is lost, from a read that began before that, or after a read that fails; then no `since` is known', async () => {
  const { link, cc, clock, sessions, read, drop } = bare();
  let changes = 0; sessions.bus.on('change', () => changes++);
  await read(row('a')); drop(); assert.deepEqual([sessions.told(), changes], [null, 2]);
  assert.equal(await read(row('a')), null, 'a read while it is down');
  link.open = true; clock.at = 2000;
  assert.deepEqual(await read(row('a', { status: 'turn' })), { a: { state: 'working', since: null } });
  let land; cc.sessions = () => new Promise((resolve) => { land = resolve; });
  const before = sessions.read(); drop(); link.open = true; land([row('a')]); await before;
  assert.equal(sessions.told(), null, 'a read from before the close');
  cc.sessions = async () => [row('a')]; await sessions.read(); assert.equal(sessions.told().a.state, 'idle');
  cc.sessions = async () => { throw new Error('no answer'); };
  await assert.rejects(sessions.read(), /no answer/); assert.equal(sessions.told(), null);
});

/** A page's stream: every event that came, as `[name, data]`. */
async function listen(t, r) {
  const stop = new AbortController(); t.after(() => stop.abort());
  const res = await fetch(`${r.url}api/events?s=demo&page=p1`, { signal: stop.signal });
  const got = [];
  void (async () => {
    let rest = '';
    for await (const chunk of res.body) {
      const blocks = (rest += Buffer.from(chunk).toString()).split('\n\n'); rest = blocks.pop();
      for (const b of blocks) got.push([/^event: (.*)$/m.exec(b)?.[1], JSON.parse(/^data: (.*)$/m.exec(b)?.[1] ?? 'null')]);
    }
  })().catch(() => {});
  const of = (name) => got.filter(([n]) => n === name).map(([, d]) => d);
  return { got, of, state: async (sid, state) => until(`${sid} to be told as ${state}`, () => of('sessions').at(-1)?.sessions?.[sid]?.state === state) };
}
const files = (r) => ['surface.json', 'state.json'].map((f) => fs.readFileSync(path.join(r.data, 'surfaces/demo', f), 'utf8'));

test('a new page gets the sessions before the state; a change of a worker is told there and changes nothing of the surface', async (t) => {
  const r = await rig(t, { items: { a: text('a'), q: choice() } });
  const page = await listen(t, r);
  await until('the state', () => page.of('state').length);
  assert.equal(page.got[0][0], 'sessions');
  assert.equal(page.got[0][1].sessions.sess1.state, 'idle');
  await new Promise((done) => setTimeout(done, 100));
  const before = { files: files(r), states: page.of('state').length, view: (({ at, sentAt, needs }) => ({ at, sentAt, needs }))(r.view()) };
  r.cc.worker('w1', { status: 'turn' }); await page.state('w1', 'working');
  r.cc.worker('w1', { status: 'idle', waitingOnJob: true }); await page.state('w1', 'job');
  r.cc.gone('w1'); await page.state('w1', 'gone');
  assert.equal(typeof page.of('sessions').at(-1).sessions.w1.since, 'number');
  assert.equal(page.of('state').length, before.states, 'no state event');
  assert.deepEqual(files(r), before.files);
  assert.deepEqual((({ at, sentAt, needs }) => ({ at, sentAt, needs }))(r.view()), before.view);
});

test('the keepalive repeats the sessions, with the server\'s time', async (t) => {
  let ahead = 0;
  const r = await rig(t, { options: { goneMs: 400, now: () => Date.now() + ahead } });
  const page = await listen(t, r);
  await until('the sessions', () => page.of('sessions').length);
  const count = page.of('sessions').length; ahead = 3_600_000;
  await until('a repeat', () => page.of('sessions').length > count);
  const last = page.of('sessions').at(-1);
  assert.ok(last.now > Date.now() + 3_000_000);
  assert.deepEqual(last.sessions, page.of('sessions').at(0).sessions);
});

test('after a send the conductor is told as working before the page hears that it was sent', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  const page = await listen(t, r);
  await until('the state', () => page.of('state').length);
  assert.equal((await r.submit({ text: 'go on' })).status, 200);
  await until('`sent`', () => page.of('state').at(-1).sent);
  const sentAt = page.got.findIndex(([n, d]) => n === 'state' && d.sent);
  const told = page.got.slice(0, sentAt).findLast(([n]) => n === 'sessions');
  assert.equal(told[1].sessions.sess1.state, 'working');
});

test('after a restart of the plugin there is a state and no `since`, and none for a while when cc drops', async (t) => {
  const r = await rig(t);
  r.cc.worker('w1', { status: 'turn' });
  await r.stop(); await r.boot();
  const page = await listen(t, r);
  await page.state('w1', 'working');
  assert.deepEqual(page.of('sessions').at(-1).sessions.w1, { state: 'working', since: null });
  await r.cc.drop(); await until('nothing to be told', () => page.of('sessions').at(-1).sessions === null);
  await r.cc.up(); await page.state('w1', 'working');
  assert.equal(page.of('sessions').at(-1).sessions.w1.since, null);
});
