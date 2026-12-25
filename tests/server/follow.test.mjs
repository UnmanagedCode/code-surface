// Rule: whatever the order of app start, subscription, replay, resume and rewind, the backend holds the session's current
// history exactly once, a shown ask stays open, and only a turn that ran while the backend followed is checked, once.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { block, choice, plan, rig, settle, until } from '../rig.mjs';

const STORE = { question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] };
const ASKS = {
  plan: (r) => r.cc.plan(block({ items: { p: plan() } })),
  question: async (r) => { await r.put({ q: choice() }); r.cc.ask([STORE]); },
  'plain text': async (r) => { await r.put({ q: choice() }); r.cc.say('Which store?'); },
};
const tracker = (r) => r.app.surfaces.tracked.get('demo');
const seqs = (events) => events.map((e) => `${e._seq} ${e.kind}`);
const caughtUp = async (r) => {
  await until('the current history', () => tracker(r)?.live && tracker(r).events.length >= r.cc.events.length);
  await tracker(r).history; await settle();
  assert.deepEqual(seqs(tracker(r).events), seqs(r.cc.events), 'the current history, once');
};
const WAYS = {
  'resumed, subscribed before the replay': (r) => r.cc.resume('before'),
  'resumed, subscribed after the replay': (r) => r.cc.resume('after'),
  'resumed twice': async (r) => { await r.cc.resume('before'); await caughtUp(r); await r.cc.resume('before'); },
  'rewound behind the ask': (r) => r.cc.rewind(Infinity),
  'app started before the replay': async (r) => { await r.stop(); r.cc.frames.length = 0; const go = r.cc.resume('before'); await r.boot(); await go; },
  'app started after the replay': async (r) => { await r.stop(); r.cc.replay(); await r.boot(); },
};
describe('a shown ask survives', { concurrency: 8 }, () => {
  for (const [way, act] of Object.entries(WAYS)) for (const [kind, ask] of Object.entries(ASKS)) {
    test(`${way}: ${kind}`, async (t) => {
      const r = await rig(t);
      r.cc.echo('go'); await r.cc.turn(() => ask(r)); await settle();
      if (kind === 'plan') await until('the plan', () => r.view().plans.p);
      const waits = { ...r.cc.row };
      await act(r);
      assert.equal(r.cc.row.awaitingUser, waits.awaitingUser);
      await caughtUp(r);
      if (kind === 'plan') assert.equal(r.view().plans.p.problem, null);
      else assert.deepEqual([r.view().questions.q.answered, r.view().questions.q.problem], [false, null]);
      await r.cc.wake('Noted.'); await settle();
      assert.deepEqual(r.cc.prompts(), [], 'nothing while it is open');
      r.cc.echo('never mind'); r.cc.end();
      await until('the reminder once it is settled', () => r.cc.prompts().length);
      await settle();
      assert.equal(r.cc.prompts().length, 1);
    });
  }
});

test('a session rewound to nothing, for which cc sends no mark, is still heard', async (t) => {
  const r = await rig(t);
  r.cc.echo('go'); await r.cc.turn(() => ASKS['plain text'](r)); await settle();
  r.cc.set({ awaitingUser: null, awaitingUserSource: null });
  r.cc.rewind(0); await settle();
  await r.cc.turn('Done.');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended without updating/);
});

test('a silent turn that is replayed before it was checked is not reminded', async (t) => {
  for (const act of [(r) => r.cc.resume('before'), (r) => r.cc.rewind(Infinity)]) {
    const r = await rig(t);
    r.cc.echo('go'); await r.cc.turn('Done.');
    await act(r); await caughtUp(r);
    assert.deepEqual(r.cc.prompts(), []);
  }
});

test('a turn that runs between the mark and the new subscription is checked, once', async (t) => {
  const r = await rig(t);
  r.cc.echo('go'); await r.cc.turn(r.quiet); await settle();
  let ran = false;
  r.cc.hooks.subscribe = (f) => { if (ran || !r.cc.events.some((e) => e.subtype === 'history_replayed')) return; ran = true; r.cc.wake('Done.'); };
  await r.cc.resume('before');
  await until('the reminder', () => r.cc.prompts().length); await settle();
  assert.ok(ran);
  assert.equal(r.cc.prompts().length, 1);
});

test('a reset ends a read of older history that was under way', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  await r.stop();
  for (let i = 0; i < 40; i++) { r.cc.echo(`old ${i}`); r.cc.end(); }
  r.cc.ring = 5;
  let release; const held = new Promise((done) => { release = done; });
  let asked = false;
  r.cc.hooks.read = (url) => { if (!url.includes('lineage-events') || asked) return null; asked = true; return held; };
  await r.boot(); await until('the read', () => asked);
  r.cc.ring = Infinity; r.cc.rewind(0);
  r.cc.echo('new'); release(); await settle();
  assert.deepEqual(seqs(tracker(r).events), seqs(r.cc.events));
});
