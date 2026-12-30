// Rule: a turn ends with an update or "no change", or the conductor gets one reminder; an ask of cc that the surface does
// not show is reminded too, once. Nothing is sent while an ask that it does show waits: the next step is the user's.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { REMIND_TIMEOUT_MS } from '../../src/cc.js';
import { MARKER } from '../../src/reminders.js';
import { block, choice, plan, rig, sent, settle, sleep, text, until } from '../rig.mjs';

const STORE = { question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] };
/** A layout that shows the question, as an item or in a part. */
const OWN = { components: { Own: 'export default () => null;' } };
const BOUND = { layout: { ask: { kind: 'own', bind: '$ask' } }, ...OWN };
const IN_PART = { layout: { x: { kind: 'page', parts: [{ id: 'in', kind: 'own', bind: '$ask' }] } }, ...OWN };
/** A turn is judged from the end of the one before it, so each session here starts with one. */
const started = async (t, o) => { const r = await rig(t, o); await r.cc.turn(r.quiet); await settle(); return r; };
const reminded = (r, n = 1) => until('the reminder', () => r.cc.prompts().length === n);

test('a silent turn gets one reminder, marked as not from the user; a second silence gets the notice', async (t) => {
  const r = await started(t);
  await r.cc.turn('Shall I go on?'); await reminded(r);
  assert.ok(r.cc.prompts()[0].startsWith(MARKER)); assert.match(r.cc.prompts()[0], /ended without updating/);
  assert.equal(r.view().notice, null);
  r.cc.say('Hm.'); r.cc.end();
  await until('the notice', () => r.view().notice); await settle();
  assert.equal(r.cc.prompts().length, 1);
  r.cc.echo('go'); await r.cc.turn('Done.'); await reminded(r, 2);
});

test("a reminder is recorded as the plugin's own, and what the user sends as sent from its page", async (t) => {
  const r = await started(t);
  await r.cc.turn('Done.'); await reminded(r); await r.cc.turn(r.quiet);
  assert.equal((await r.submit({ text: 'go on' })).status, 200);
  assert.deepEqual(r.cc.events.filter((e) => e.kind === 'user_echo').slice(-2).map((e) => e.author), ['plugin:code-surface', 'plugin-page:code-surface']);
});

/** Answers the reminders in the place of cc, and counts them. */
const answering = (r, fn) => { const got = { n: 0 }; r.cc.hooks.http = (req) => (req.url === '/mcp/tools/send_prompt' ? (got.n++, fn()) : null); return got; };
for (const [what, answer] of Object.entries({
  'refused by the tool, which is a 200': { body: { ok: false, code: 'OVERAGE_STOPPED_UNARMED', reason: 'the limit is reached' } },
  'refused by a cc that does not know the argument': { status: 400, body: { ok: false, code: 'ARGS_INVALID', reason: 'the limit is reached' } },
})) test(`a reminder that was ${what}: the page says so, nothing goes out another way, and the next turn is reminded`, async (t) => {
  const r = await started(t); const got = answering(r, () => answer);
  await r.cc.turn(r.quiet, () => r.cc.ask([STORE]));
  await until('the notice', () => /could not be sent.*the limit is reached/.test(r.view().notice?.message)); await settle();
  assert.equal(got.n, 1); assert.deepEqual(r.cc.prompts(), []);
  r.cc.hooks.http = null;
  await r.cc.wake(r.quiet); await reminded(r);
  assert.match(r.cc.prompts()[0], /ended on a question/);
});
test('a reminder that cc does not confirm in time is not sent again; the page says that it may not have arrived', async (t) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => timeout(ms === REMIND_TIMEOUT_MS ? 50 : ms));
  const r = await started(t); const got = answering(r, () => new Promise(() => {}));
  await r.cc.turn(r.quiet, () => r.cc.ask([STORE]));
  await until('the notice', () => /may not have arrived/.test(r.view().notice?.message));
  for (let i = 0; i < 2; i++) { await r.cc.wake(r.quiet); await settle(); }
  assert.equal(got.n, 1); assert.deepEqual(r.cc.prompts(), []);
});
test('what the user sends while a reminder is on its way goes out after it', async (t) => {
  const r = await started(t); let release; const held = new Promise((done) => { release = done; });
  const got = answering(r, () => held);
  await r.cc.turn('Done.'); await until('the reminder', () => got.n);
  const sent = r.submit({ text: 'go on' }); await settle(); assert.deepEqual(r.cc.prompts(), []);
  release({ body: { sessionId: 'sess1', status: 'turn' } });
  assert.equal((await sent).status, 200); assert.deepEqual(r.cc.prompts(), ['go on']);
});

describe('one fact decides: whether the conductor called the tool, or presented a block, since the last turn ended', { concurrency: 8 }, () => {
  const SPEAKS = {
    'an update from a script': (r) => r.put({ a: text('x') }),
    'a tool call': (r) => r.call({ a: text('y') }),
    '"no change"': (r) => r.quiet(),
    'a plan with a block': (r) => r.cc.plan(block(sent({ p: plan() }))),
    'a call before the page was opened again': async (r) => { await r.quiet(); await r.post('finish'); await r.post('reopen'); },
    'a call before the plugin restarted': async (r) => { await r.quiet(); await r.stop(); await r.boot(); },
  };
  for (const [what, act] of Object.entries(SPEAKS)) test(`${what}, whatever the turn says last: no reminder`, async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => act(r), 'Shall I go on?'); await settle();
    assert.deepEqual(r.cc.prompts(), []);
  });
  const SILENT = {
    'nothing at all': () => {},
    "a worker's file that changed": async (r) => { r.file('w.json', text('worker')); await until('the file', () => r.view().items.w.data.text === 'worker'); },
    'a surface block in a reply': (r) => { r.cc.say(block(sent({ b: text('x') }))); },
    'a call that was refused': async (r) => { await r.tool('update_surface', sent({ b: { kind: 'nope' } })); },
  };
  for (const [what, act] of Object.entries(SILENT)) test(`${what}: a reminder`, async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => r.put({ w: r.file('w.json', text('early')) })); await settle();
    await r.cc.turn(() => act(r)); await reminded(r);
    assert.equal(r.view().items.b, undefined);
  });
});

// Rule: which turn the conductor spoke in follows from the order of cc's events, not from when the app saw them or from a clock.
describe('a turn that spoke says nothing about the next one', { concurrency: 8 }, () => {
  const SPOKE = { 'a plan with a block': (r) => r.cc.plan(block(sent({ p: plan() }))), 'a tool call': (r) => r.put({ a: text('x') }) };
  for (const [what, act] of Object.entries(SPOKE)) test(`${what} before the page was first opened: the next silent turn is reminded`, async (t) => {
    const r = await rig(t, { open: false });
    await r.cc.turn(() => act(r)); await settle(); await r.open(); await settle();
    if (what !== 'a tool call') { await until('the plan', () => r.view().plans.p); assert.equal((await r.submit({ plan: { action: 'approve', toolUseId: r.view().plans.p.toolUseId, item: 'p' } })).status, 200); }
    const was = r.cc.prompts().length; await r.cc.turn('Done.'); await reminded(r, was + 1);
    assert.match(r.cc.prompts().at(-1), /ended without updating/);
  });
  for (const [clock, endedAt] of [['behind', 1], ['ahead', Date.now() + 1e9]]) test(`a clock of cc that is ${clock} changes nothing`, async (t) => {
    const r = await rig(t); r.cc.echo('go'); r.cc.end({ endedAt });
    r.cc.echo('go'); r.cc.plan(block(sent({ p: plan() }))); r.cc.end({ endedAt }); await settle();
    assert.deepEqual(r.cc.prompts(), []);
    r.cc.echo('go'); r.cc.end({ endedAt }); await reminded(r);
  });
  test('an interrupted turn from before the first open does not excuse a silent one after it', async (t) => {
    const r = await rig(t, { open: false });
    r.cc.echo('go'); r.cc.emit({ kind: 'system', subtype: 'soft_interrupted' }); r.cc.end(); await r.open();
    r.cc.echo('go'); r.cc.end(); await reminded(r); assert.equal(r.view().notice, null);
  });
});

describe('an ask that cc waits on', { concurrency: 8 }, () => {
  const ASKS = {
    'a plan': [(r) => r.cc.plan(block(sent({ p: plan() }))), (r) => r.cc.plan('# No block')],
    'a question': [async (r) => { await r.put(undefined, BOUND); r.cc.ask([STORE]); }, async (r) => { await r.put({ q: choice() }); r.cc.ask([STORE]); }],
  };
  for (const [what, [shown, unshown]] of Object.entries(ASKS)) {
    test(`${what} that is not shown is reminded, though the turn updated something else`, async (t) => {
      const r = await rig(t);
      await r.cc.turn(() => r.put({ a: text('x') }), () => unshown(r)); await reminded(r);
      assert.match(r.cc.prompts()[0], new RegExp(`ended on ${what} that.*NOT the user's answer`, 's'));
    });
    test(`${what} that is shown draws nothing, also after later silent turns and a restart; once it is settled the rule for turns applies`, async (t) => {
      const r = await rig(t);
      await r.cc.turn(() => shown(r)); await settle();
      await r.cc.wake('Noted.'); await settle();
      await r.stop(); await r.boot(); await settle(); await r.cc.wake('Noted.'); await settle();
      assert.deepEqual(r.cc.prompts(), []);
      r.cc.echo('never mind'); r.cc.end(); await reminded(r);
      assert.match(r.cc.prompts()[0], /ended without updating/);
    });
  }
  test('a question that a part shows draws nothing', async (t) => {
    const r = await rig(t);
    await r.cc.turn(async () => { await r.put(undefined, IN_PART); r.cc.ask([STORE]); }); await settle();
    assert.deepEqual(r.cc.prompts(), []);
  });
  test('the reminder for a question says how to show it', async (t) => {
    const r = await rig(t);
    await r.cc.turn(r.quiet, () => r.cc.ask([STORE])); await reminded(r);
    assert.equal(r.cc.prompts()[0], [MARKER, 'Your last turn ended on a question that the surface "demo" does not show, so the user cannot see it. This message is NOT the user\'s answer.',
      'Bind an item to it with update_surface: "layout": {"question": {"kind": "ask", "bind": "$ask"}}, and give it its place in "order". Do not ask again: the question still waits.', 'Do nothing else for this message.'].join('\n'));
  });
  test('a shown question that is changed or answered is no longer the one that cc waits on', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => ASKS['a question'][0](r)); await settle();
    await r.cc.wake(() => r.put({ ask: null })); await reminded(r);
    assert.match(r.cc.prompts()[0], /ended on a question/);
  });
  test('an unshown question is reminded about once, though cc still waits on it, also after a restart; the next one is reminded about again', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => ASKS['a question'][1](r)); await reminded(r);
    await r.cc.turn(() => r.put({ q: choice('Where do we keep it?') })); await settle();
    assert.equal(r.cc.row.awaitingUser, 'question');
    await r.cc.wake(r.quiet); await settle();
    await r.stop(); await r.boot(); await settle(); await r.cc.wake(r.quiet); await settle();
    assert.equal(r.cc.prompts().length, 1); assert.equal(r.view().notice, null);
    await r.cc.wake(r.quiet, () => r.cc.ask([{ ...STORE, question: 'Which cache?' }])); await reminded(r, 2);
    assert.match(r.cc.prompts()[1], /ended on a question/);
  });
  test('a plan that was settled within its own turn is not reminded', async (t) => {
    const r = await rig(t);
    await r.cc.turn(() => r.put({ a: text('x') }), () => r.cc.plan('# Unshown'), () => r.cc.echo('go ahead'), 'Done.'); await settle();
    assert.deepEqual(r.cc.prompts(), []);
  });
});

// A reminder starts a turn, so it goes out only to an idle session whose last turn it is about.
describe('no reminder', { concurrency: 8 }, () => {
  test('once a new turn has started, also during the very last look at the session', async (t) => {
    const r = await started(t);
    await r.cc.turn('Done.'); r.cc.echo('and another thing'); await settle();
    r.cc.end(); await sleep(30); // cc's own hints have been read; what follows is the check itself
    let reads = 0;
    r.cc.hooks.read = (url) => { if (url === '/api/instances' && ++reads === 1) r.cc.echo('wait'); };
    await settle();
    assert.ok(reads >= 1); assert.deepEqual(r.cc.prompts(), []);
  });
  test('for a turn that ended while the app was down, before the surface was first opened, or after Finish', async (t) => {
    const r = await started(t);
    await r.stop(); await r.cc.turn('Done.'); await r.boot(); await settle();
    await r.post('finish'); await r.cc.turn('Done.'); await settle();
    assert.deepEqual(r.cc.prompts(), []);
    const unopened = await rig(t, { open: false });
    await unopened.cc.turn('Done.'); await settle();
    assert.deepEqual(unopened.cc.prompts(), []);
  });
  for (const [why, act] of [['failed', (r) => r.cc.end({ isError: true, subtype: 'error_during_execution' })], ['was interrupted', (r) => { r.cc.emit({ kind: 'system', subtype: 'soft_interrupted' }); r.cc.end(); }]]) test(`for a turn that ${why}: the page shows the notice`, async (t) => {
    const r = await started(t);
    r.cc.echo('go'); act(r);
    await until('the notice', () => r.view().notice);
    assert.deepEqual(r.cc.prompts(), []);
  });
});

// cc numbers a history from 0 again when it resumes or rewinds a session, and sends no turn ends for it.
for (const [way, act] of Object.entries({
  'resumed, subscribed before the replay': (r) => r.cc.resume('before'),
  'resumed, subscribed after the replay': (r) => r.cc.resume('after'),
  rewound: (r) => r.cc.rewind(Infinity),
  'rewound to nothing': (r) => r.cc.rewind(0),
})) test(`a session that was ${way} is followed on: a shown plan stays open, and a silent turn is reminded once`, async (t) => {
  const r = await rig(t);
  r.cc.echo('go'); await r.cc.turn(() => r.cc.plan(block(sent({ p: plan() })))); await settle();
  await act(r); await until('to follow', () => r.app.surfaces.tracked.get('demo')?.live); await settle();
  if (way !== 'rewound to nothing') assert.equal(r.view().plans.p.problem, null);
  r.cc.echo('go'); await r.cc.turn(r.quiet); await settle(); // the first turn after it is not checked
  assert.deepEqual(r.cc.prompts(), []);
  r.cc.echo('go'); await r.cc.turn('Done.'); await reminded(r); await settle();
  assert.equal(r.cc.prompts().length, 1);
});

// Rule: a part that fails on a page is reported once for each version, by the reminder path and with the next tool answer.
describe('a part that failed in the browser', { concurrency: 8 }, () => {
  const fail = (r, more = {}) => r.post('failed', { at: 'a', key: r.key('a'), message: 'x is null', ...more });
  test('is told at once to an idle session, once per version, however many pages report it', async (t) => {
    const r = await rig(t, { items: { a: text('one') } });
    await fail(r); await fail(r); await reminded(r); await settle();
    assert.match(r.cc.prompts()[0], /does not work[^]*a: In the user's browser: x is null/);
    await r.quiet(); r.cc.end(); await settle(); await fail(r); await settle(); assert.equal(r.cc.prompts().length, 1, 'a page opened later');
    const old = r.key('a');
    r.cc.echo('go'); await r.put({ a: text('two') }); r.cc.end(); await settle();
    await fail(r, { key: old }); await settle(); assert.equal(r.cc.prompts().length, 1, 'a page that is behind');
    await fail(r); await reminded(r, 2);
  });
  test('is told when the turn that is running ends, or with its next tool answer, whichever comes first', async (t) => {
    const r = await rig(t, { items: { a: text('one') } });
    r.cc.echo('go'); await fail(r); await settle(); assert.deepEqual(r.cc.prompts(), []);
    assert.match((await r.quiet()).problems.join(), /x is null/);
    assert.deepEqual((await r.quiet()).problems, []); r.cc.end(); await settle();
    assert.deepEqual(r.cc.prompts(), []);
    r.cc.echo('go'); await r.put({ a: text('two') }); await fail(r); r.cc.end(); await reminded(r);
  });
  test('waits for the tool answer while a shown question waits', async (t) => {
    const r = await rig(t, { items: { a: text('one') } });
    await r.cc.turn(() => r.put(undefined, BOUND), () => r.cc.ask([STORE])); await settle();
    await fail(r); await settle(); assert.deepEqual(r.cc.prompts(), []);
    assert.match((await r.quiet()).problems.join(), /x is null/);
  });
});
