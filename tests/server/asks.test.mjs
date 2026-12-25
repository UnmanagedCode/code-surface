// Criteria 10 and 12: whether a choice can be answered follows from what happened in the session, not from when the app saw it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { answersQuestion, questionIndex } from '../../src/message.js';
import { choice, GRACE, rig, settle, sleep, until } from '../rig.mjs';

const STORE = { question: 'Which store?', multiSelect: false, options: [{ label: 'SQLite' }, { label: 'Files' }] };
const TESTS = { question: 'Which tests?', multiSelect: false, options: [{ label: 'Unit' }, { label: 'E2E' }] };
const later = () => sleep(GRACE + 30); // a later turn's update is never this close to an earlier turn's end
const answerQ = (r) => r.submit({ text: 'and this', answers: [{ ref: 'q', hash: r.hash('q'), picks: ['files'] }] });
const sent = (r) => r.cc.prompts().filter((p) => p.includes('and this'));
const open = async (r) => { await r.post('open'); await until('the session', () => r.app.surfaces.tracked.get('demo')?.live); await r.app.surfaces.tracked.get('demo').history; };
const restart = async (r) => { await r.boot(); await open(r); };

const script = (r) => () => r.put({ q: choice() });
const call = (r) => () => r.call({ q: choice() });
const ask = (r) => () => r.cc.ask([STORE, TESTS]);
const ORDERS = {
  'question, then choice by a tool call': (r) => r.cc.turn(ask(r), call(r)),
  'question, then choice from a script': (r) => r.cc.turn(ask(r), script(r)),
  'choice by a tool call, then question': (r) => r.cc.turn(call(r), ask(r)),
  'choice from a script, then question': (r) => r.cc.turn(script(r), ask(r)),
  'choice in an earlier turn': async (r) => { await r.cc.turn(script(r)); await r.cc.turn(ask(r)); },
};
// `answer` is what happens in chat; the app is opened, running or stopped around it.
const MOMENTS = {
  'before the first open': async (r, put, answer) => { await put(); await sleep(20); await answer(); await open(r); },
  'within the grace': async (r, put, answer) => { await open(r); await put(); await answer(); await settle(); },
  'after the grace': async (r, put, answer) => { await open(r); await put(); await settle(); await answer(); await settle(); },
  'while the app is stopped': async (r, put, answer) => { await open(r); await put(); await settle(); await r.stop(); await answer(); await restart(r); },
};
const HISTORY = {
  'in the snapshot': async () => {},
  'out of the snapshot': async (r) => { await r.stop(); for (let i = 0; i < 40; i++) await r.cc.turn('Working.'); r.cc.ring = 30; r.cc.page = 45; await restart(r); },
  'in the transcript before a context renewal': async (r) => { await r.stop(); r.cc.renew(); await restart(r); },
  'replayed by a restarted cc': async (r) => { await r.stop(); r.cc.replay(); await restart(r); },
};
const reply = (text) => async (r) => { r.cc.echo(text); await r.quiet(); r.cc.end(); };
const OUTCOMES = {
  'answered in chat': { act: reply('My answers:\n1. "Which store?": "SQLite"\n2. "Which tests?": "Unit"') },
  'skipped in chat': { act: reply('My answers:\n1. "Which store?": (no answer)\n2. "Which tests?": "Unit"'), says: 'and this\n\nMy answer to "Which store?" (q): Files' },
  'still pending': { act: (r) => r.cc.turn(r.quiet), says: 'My answers:\n1. "Which store?": "Files"\n2. "Which tests?": (no answer)\n\nand this' },
};
describe('invariant: a choice is refused as answered exactly when its question was answered in chat, however the app learned of it', { concurrency: 8 }, () => {
  for (const [order, put] of Object.entries(ORDERS)) for (const [moment, run] of Object.entries(MOMENTS)) for (const [history, age] of Object.entries(HISTORY)) for (const [outcome, { act, says }] of Object.entries(OUTCOMES)) {
    test(`${outcome}: ${order}; ${moment}; ${history}`, async (t) => {
      const r = await rig(t, { open: false });
      await run(r, () => put(r), () => act(r));
      await age(r);
      assert.equal(r.view().questions.q.answered, !says, 'what the page shows');
      const res = await answerQ(r);
      if (says) { assert.equal(res.error, undefined); assert.deepEqual(sent(r), [says]); } else {
        assert.equal(res.code, 'STALE'); assert.match(res.error, /already answered/); assert.deepEqual(sent(r), []);
      }
    });
  }
});

describe('the edges of that rule', { concurrency: 8 }, () => {
  const one = (r) => r.cc.ask([STORE]);
  const inChat = (r) => r.cc.echo('Answer to "Which store?": "SQLite"');

  test('answered in the very turn that asks, before its choice was written: answered', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => one(r), () => inChat(r), call(r)); await settle();
    assert.match((await answerQ(r)).error, /already answered/);
  });
  test('answered in a turn that is still running: answered', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => one(r), call(r)); inChat(r); await settle();
    assert.match((await answerQ(r)).error, /already answered/);
  });

  const AGAIN = {
    'by a tool call': (r) => call(r)(),
    'from a script': (r) => script(r)(),
  };
  for (const [how, put] of Object.entries(AGAIN)) for (const [history, age] of Object.entries(HISTORY)) {
    if (how === 'from a script' && history !== 'in the snapshot') continue; // nothing in such a history dates the call
    test(`put up again ${how} in a later turn, ${history}: open`, async (t) => {
      const r = await rig(t);
      await r.cc.turn(script(r), () => one(r)); await later();
      inChat(r); await put(r); r.cc.end(); await settle();
      await age(r);
      assert.equal(r.view().questions.q.answered, false);
      await answerQ(r);
      assert.deepEqual(sent(r), ['and this\n\nMy answer to "Which store?" (q): Files']);
    });
  }

  for (const [history, age] of Object.entries(HISTORY)) {
    test(`overtaken by a chat message, ${history}: open again once that turn is over`, async (t) => {
      const r = await rig(t);
      await r.cc.turn(script(r), () => one(r)); await settle();
      r.cc.echo('why these two?'); await sleep(30);
      assert.match((await answerQ(r)).error, /new turn started/);
      r.cc.say('Speed.'); await r.quiet(); r.cc.end(); await settle(); await age(r);
      assert.equal((await answerQ(r)).error, undefined);
    });
  }
  test('a message from the surface about something else leaves the choice open, also after an app restart in that turn', async (t) => {
    const r = await rig(t);
    await r.cc.turn(script(r), () => one(r)); await settle();
    await r.submit({ text: 'What is the difference?' });
    assert.equal(r.view().questions.q.problem, null);
    await r.stop(); await restart(r);
    assert.equal(r.view().questions.q.problem, null);
    assert.equal((await answerQ(r)).error, undefined);
  });
  test('of two choices for one AskUserQuestion, only the one answered on the surface is closed', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => r.put({ q: choice(), t: choice('Which tests?', ['Unit', 'E2E']) }), ask(r)); await settle();
    await r.submit({ answers: [{ ref: 't', hash: r.hash('t'), picks: ['unit'] }] });
    assert.equal(r.cc.prompts()[0], 'My answers:\n1. "Which store?": (no answer)\n2. "Which tests?": "Unit"');
    await sleep(30);
    const { q, t: tests } = r.view().questions;
    assert.deepEqual([q.answered, q.problem, tests.answered, tests.said], [false, null, true, 'Unit']);
    await r.quiet(); r.cc.end(); await settle();
    await answerQ(r);
    assert.deepEqual(sent(r), ['and this\n\nMy answer to "Which store?" (q): Files']);
  });
  test('a choice with other words is untouched by the answer', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => r.put({ q: choice(), t: choice('Which tests?', ['Unit', 'E2E']) }), () => one(r)); await settle();
    inChat(r); await sleep(30);
    assert.deepEqual([r.view().questions.q.answered, r.view().questions.t.answered], [true, false]);
  });
  test('an answer is not sent while older history cannot be read, and is once it can', async (t) => {
    const r = await rig(t, { open: false });
    await r.cc.turn(script(r), () => one(r)); for (let i = 0; i < 20; i++) await r.cc.turn(r.quiet);
    r.cc.ring = 10; r.cc.hooks.page = () => 'fail';
    await r.post('open'); await settle();
    assert.equal((await answerQ(r)).code, 'OFFLINE');
    assert.deepEqual(sent(r), []);
    r.cc.hooks.page = null;
    assert.equal((await answerQ(r)).error, undefined);
  });
  test('a line cc itself puts in the session leaves a pending question pending', async (t) => {
    const r = await rig(t);
    await r.cc.turn(script(r), () => one(r)); await settle();
    r.cc.emit({ kind: 'user_echo', text: '[cc] a worker finished' }); await sleep(30);
    assert.equal(r.view().questions.q.problem, null, 'also while the turn that line started is running');
    await r.quiet(); r.cc.end(); await settle();
    await answerQ(r);
    assert.deepEqual(sent(r), ['Answer to "Which store?": "Files"\n\nand this']);
  });
  test('a very long session does not forget an answer', async (t) => {
    const r = await rig(t);
    await r.cc.turn(script(r), () => one(r)); await settle(); inChat(r); await r.quiet(); r.cc.end();
    for (let i = 0; i < 6100; i++) r.cc.emit({ kind: 'tool_result' });
    await until('the events', () => r.app.surfaces.tracked.get('demo').lastSeq === r.cc.events.length - 1);
    assert.ok(r.app.surfaces.tracked.get('demo').events.length < 6100, 'old events were dropped');
    assert.equal(r.view().questions.q.answered, true);
  });
});

test('a choice belongs to a question with the same words; punctuation does not count, any other difference does', async (t) => {
  const is = (a, b) => questionIndex([{ question: a }], b) === 0;
  for (const [a, b] of [['Which store?', 'Which store'], ['Which store?', 'which  store:'], ['Which "store" (for tests)?', 'Which store for tests?'], ['End-to-end tests?', 'End to end tests'], ['Ready, then — ship it?', 'Ready then ship it'], ['Don’t cache?', "Don't cache"]]) assert.ok(is(a, b), `${a} = ${b}`);
  for (const [a, b] of [['Which store?', 'Which stores?'], ['Which store?', 'Which test store?'], ['Use C++?', 'Use C?'], ['Use C#?', 'Use C?'], ['Commit .env?', 'Commit env?'], ['Pin 1.5?', 'Pin 15?'], ['Allow 50%?', 'Allow 50?'], ['Set it to -5?', 'Set it to 5?'], ['Re-sign it?', 'Resign it?'], ['?', '!']]) assert.ok(!is(a, b), `${a} ≠ ${b}`);
  const two = [{ question: 'Ship it?' }, { question: 'Ship it!' }];
  assert.deepEqual([questionIndex(two, 'Ship it?'), questionIndex(two, 'Ship it!')], [0, 1], 'the exact text wins');
  assert.equal(answersQuestion([{ question: 'Which store?' }], 'Answer to "Which store?": (no answer)', 'Which store'), false);

  const r = await rig(t);
  await r.cc.turn(() => r.put({ q: choice('Which store') }), () => r.cc.ask([STORE])); await settle();
  assert.deepEqual(r.cc.prompts(), [], 'the question is shown, so there is no reminder');
  await answerQ(r);
  assert.deepEqual(sent(r), ['Answer to "Which store?": "Files"\n\nand this']);
});
