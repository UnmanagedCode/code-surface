// Which asks count as shown on the surface, and so draw no reminder.
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { approvedLongAgo, block, choice, plan, restart, rig, settle, until } from '../rig.mjs';

// Rule: a turn that ends on an ask gets the reminder exactly when the surface does not show that ask. A plan is shown by
// its own block, an AskUserQuestion by an open choice with its words, a plain-text question only by an open choice that the
// same turn put up. Saying that nothing changes, other open choices and restarts of cc change nothing about that. While a shown ask
// is not settled, later turns draw nothing; once it is, the ordinary rules apply.
const STORE = { question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] };
const ASKS = {
  plan: async (r, line, shown) => { r.cc.plan(shown === 'by this turn' ? block({ items: { p: plan() } }) : '# No block'); if (line) await r.quiet(); },
  question: async (r, line) => { r.cc.ask([STORE]); if (line) await r.quiet(); },
  'plain text': async (r, line) => { r.cc.say('Which store?'); if (line) await r.quiet(); },
};
const SHOWN = { plan: ['by this turn'], question: ['by this turn', 'by an earlier turn'], 'plain text': ['by this turn'] };
describe('an ask is reminded exactly when the surface does not show it', { concurrency: 8 }, () => {
  for (const kind of Object.keys(ASKS)) for (const put of ['by this turn', 'by an earlier turn', 'not at all']) for (const line of [false, true]) for (const cc of ['runs on', 'restarted before the turn', 'restarts after the turn']) {
    if (kind === 'plan' && put === 'by an earlier turn') continue;
    test(`${kind}, put up ${put}${line ? ', and nothing else changes' : ''}; cc ${cc}`, async (t) => {
      const r = await rig(t);
      await r.cc.turn(() => r.put({ other: choice('Which tests?') }), ...(put === 'by an earlier turn' ? [() => r.put({ q: choice() })] : [])); await settle();
      if (cc === 'restarted before the turn') { await approvedLongAgo(r); await settle(); await restart(r); }
      r.cc.frames.length = 0;
      r.cc.echo('please look at the reader');
      await r.cc.turn(...(kind !== 'plan' && put === 'by this turn' ? [() => r.put({ q: choice() })] : []), () => ASKS[kind](r, line, put));
      if (!SHOWN[kind].includes(put)) {
        await until('the reminder', () => r.cc.prompts().length);
        assert.match(r.cc.prompts()[0], new RegExp(`ended on a ${kind === 'plan' ? 'plan' : 'question'} that`));
        return;
      }
      await settle();
      if (cc === 'restarts after the turn') await restart(r);
      await r.cc.wake('Noted.'); await settle();
      await r.cc.wake('Noted.'); await settle();
      assert.deepEqual(r.cc.prompts(), [], 'nothing while it is open');
      r.cc.echo('never mind'); r.cc.say('Fine.'); r.cc.end();
      await until('the reminder once it is settled', () => r.cc.prompts().length);
      assert.match(r.cc.prompts()[0], /ended without updating/);
    });
  }
});

test('a plain-text question is not shown by an unrelated choice that was open before it', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.call({ q: choice('Which tests?') }), 'It is on the surface.'); await settle();
  assert.equal((await r.submit({ text: 'please look at the reader' })).ok, true);
  r.cc.say('I checked it, the reader is slow. Want me to rewrite it?'); r.cc.end();
  await until('the reminder', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended on a question/);
});

test('answering the choice of a plain-text question settles it, and an answered one shows nothing', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice() }), 'Which store?'); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  assert.equal((await r.submit({ answers: [{ ref: 'q', seen: r.seen('q'), picks: ['files'] }] })).ok, true);
  r.cc.end();
  await until('the reminder', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /ended without updating/);
});

test('"let me know" with a choice of the same turn waits like a question; without one it is no question', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.call({ q: choice() }), 'Let me know if anything is unclear.'); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  r.cc.echo('thanks'); r.cc.say('Let me know.'); await r.quiet(); r.cc.end(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a plain-text question whose turn ended while the backend was stopped, or shown by a file that the turn named, counts as shown', async (t) => {
  const r = await rig(t);
  r.cc.echo('go'); await r.call({ q: choice() }); await r.stop();
  r.cc.say('Which store?'); r.cc.end();
  await r.boot(); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  r.cc.echo('go on');
  const w = r.file('w.json', choice('Which colour?'));
  await r.cc.turn(() => r.call({ w }), 'Which colour?'); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

test('a question in plain text after the user settled a plan within the same turn is judged by itself', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan('# Unshown'), () => r.cc.echo('go ahead'), 'Shall I start with the reader?');
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});

test('turns that follow each other at once are told apart', async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice('Which tests?') }));
  r.cc.echo('please look at the reader'); r.cc.say('Want me to rewrite it?'); r.cc.end();
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /ended on a question/);
  r.cc.end(); await settle();
  r.cc.frames.length = 0;
  r.cc.echo('which?');
  await r.cc.turn(() => r.put({ s: choice() }), 'Which store?');
  await r.cc.wake('Noted.'); await settle();
  await r.cc.wake('Noted.'); await settle();
  assert.deepEqual(r.cc.prompts(), []);
});

// Rule: a question in plain text that a later turn asks while a shown ask is open sends nothing. The page announces it, with
// the shown ask still open, until the user sends something or a later turn updates the surface.
describe('a question asked in chat on top of a shown ask is announced on the page', { concurrency: 8 }, () => {
  const put = { plan: (r) => r.cc.plan(block({ items: { p: plan() } })), question: async (r) => { await r.put({ q: choice() }); r.cc.ask([STORE]); }, 'plain text': async (r) => { await r.put({ q: choice() }); r.cc.say('Which store?'); } };
  const asked = (r) => /asked something in chat/.test(r.view().notice?.message);
  const ENDS = {
    'the user decides on the surface': (r, kind) => r.submit(kind === 'plan' ? { plan: { action: 'approve', toolUseId: r.view().plans.p.toolUseId, item: 'p' } } : { answers: [{ ref: 'q', seen: r.seen('q'), picks: ['files'] }] }),
    'the user writes in chat': (r) => { r.cc.echo('yes, merge'); },
    'the user writes in chat while the app is stopped': async (r) => { await r.stop(); r.cc.echo('yes, merge'); await r.boot(); },
    'a later turn updates the surface': (r) => r.cc.wake(() => r.put({ n: choice('Merge?') })),
  };
  for (const [kind, ask] of Object.entries(put)) for (const [end, act] of Object.entries(ENDS)) test(`${kind}; until ${end}`, async (t) => {
    const r = await rig(t);
    r.cc.echo('go'); await r.cc.turn(() => ask(r)); await settle();
    await r.cc.wake('The worker is done.'); await settle();
    assert.equal(r.view().notice, null, 'a turn that asks nothing shows nothing');
    await r.cc.wake('The worker is done. Shall I merge?');
    await r.cc.wake('Another one is done.'); await settle(); // at once, before the first is checked
    assert.ok(asked(r));
    await r.cc.wake('Noted.', r.quiet); await settle();
    r.cc.set({ status: 'turn' }); r.cc.end({ isError: true, subtype: 'error_during_execution' }); await settle();
    assert.ok(asked(r), 'later turns without an update leave it');
    assert.deepEqual(r.cc.prompts(), []);
    if (kind === 'plan') assert.equal(r.view().plans.p.problem, null); else assert.equal(r.view().questions.q.problem, null);
    await act(r, kind);
    await until('the notice to go', () => !r.view().notice);
  });
});

// Rule: only a message from the user takes the announcement away; a snapshot that holds none yet, because cc has still to
// replay the history, says nothing about that.
test('the announcement survives a resume whose first snapshot is empty, and goes when the user wrote while the app was away', async (t) => {
  const r = await rig(t);
  r.cc.echo('go'); await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
  await r.cc.wake('Shall I merge?'); await settle();
  const announced = () => /asked something in chat/.test(r.view().notice?.message);
  assert.ok(announced());
  let first = null;
  r.cc.hooks.subscribe = () => { first ??= r.cc.events.length; };
  await r.cc.resume('before'); await settle();
  assert.equal(first, 0, 'the first snapshot was empty');
  assert.ok(announced(), 'nobody answered');
  assert.deepEqual(r.cc.prompts(), []);
  await r.stop(); r.cc.echo('yes, merge'); await r.boot();
  await until('the notice to go', () => !r.view().notice);
});
