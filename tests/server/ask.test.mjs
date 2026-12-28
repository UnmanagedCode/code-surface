// The latest AskUserQuestion of the session stands in the context as `$ask`, with `$answer` for whether cc still waits on it.
// One ask is one `toolUseId`, and it is open exactly while cc waits on it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { rig, settle, sharedWorkshop, sleep, text, until } from '../rig.mjs';

const STORE = { header: 'Store', question: 'Which store?', multiSelect: false, options: [{ label: 'SQLite', description: 'one file', preview: 'db.sqlite' }, { label: 'Files' }] };
const TAGS = { question: 'Which tags?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] };
const WAITING = { awaitingUser: 'question', awaitingUserSource: 'tool' };
const OWN = { components: { Own: 'export default () => null;' } };
/** A layout that shows the question. */
const BOUND = { layout: { ask: { kind: 'own', bind: '$ask' } }, ...OWN };

const context = (r) => r.app.store.meta('demo').context;
const is = (r, waits, id) => () => { const { $ask, $answer } = context(r); return $answer.waits === waits && (id === undefined || $ask.id === id) && $ask.id !== ''; };
const open = (r, id) => until(`the question ${id} to be open`, is(r, true, id));
const closed = (r, id) => until(`the question ${id} to be closed`, is(r, false, id));
const said = (r) => Object.values(context(r).$answer.said);
/** A rig with one ask that the surface knows. */
async function asked(t, questions = [STORE], options) {
  const r = await rig(t, { items: { a: text('x') }, ...options });
  r.cc.echo('go');
  const id = r.cc.ask(questions); await open(r, id);
  return { r, id };
}
const reopen = async (r) => { await r.post('finish'); await r.post('reopen'); };

test('a surface has both pieces, empty, from the start, and gets them when it has none', async (t) => {
  const r = await rig(t);
  const empty = { $ask: { id: '', questions: [] }, $answer: { waits: false, said: {} } };
  assert.deepEqual(context(r), empty);
  await r.put(undefined, { layout: { q: { kind: 'own', bind: '$ask' } }, ...OWN });
  assert.equal(r.view().items.q.waiting, undefined, 'it is there, though nothing was asked');
  r.app.store.save('demo', { context: {} }); r.cc.set({});
  await until('the pieces', () => context(r).$ask);
  assert.deepEqual(context(r), empty);
});

test('the fields that a surface shows arrive; what is odd or unknown there does not', async (t) => {
  const { r, id } = await asked(t, [{ ...STORE, extra: 1, options: [{ label: 'SQLite', description: 'one file', preview: 'db', more: {} }, 'x', { label: 7, description: 3 }] }, 'no question', { question: 5, header: {}, multiSelect: 'yes', options: 'none' }]);
  const [a, b, c] = context(r).$ask.questions;
  assert.equal(context(r).$ask.id, id);
  assert.deepEqual(a, { id: a.id, header: 'Store', question: 'Which store?', multiSelect: false, options: [{ id: '1', label: 'SQLite', description: 'one file', preview: 'db' }, { id: '2', label: '' }] });
  assert.deepEqual([b, c], [b.id, c.id].map((i) => ({ id: i, question: '', multiSelect: false, options: [] })));
  assert.deepEqual([a.id, b.id, c.id].map((x) => x.replace(/^[0-9a-f]{12}/, '')), ['-1', '-2', '-3']);
});

test('the same wording asked again is another question: open, with new ids', async (t) => {
  const { r } = await asked(t);
  const first = context(r).$ask.questions[0].id;
  r.cc.echo('Answer to "Which store?": "SQLite"'); await closed(r);
  const again = r.cc.ask([STORE]); await open(r, again);
  assert.notEqual(context(r).$ask.questions[0].id, first);
  assert.deepEqual(said(r), []);
});

describe('a question', { concurrency: 8 }, () => {
  test("answered on cc's card in chat is closed, with the answer as the agent reads it", async (t) => {
    const { r, id } = await asked(t);
    r.cc.echo('Answer to "Which store?": "SQLite" (note: "for now")\n\nAnd more'); await closed(r, id);
    assert.deepEqual(said(r), [{ picks: ['1'], words: 'for now' }]);
  });
  for (const [body, picks, words] of [
    ['(own answer) "SQLite"', [], 'SQLite'], ['"sqlite"', [], 'sqlite'], ['"Files", "Both"', ['2'], 'Both'], ['"Both" (note: "say \\"when\\"")', [], 'Both, say "when"'], ['SQLite, please', [], 'SQLite, please'], ['"SQLite" or so', [], '"SQLite" or so'],
  ]) test(`answered in chat with ${body} chooses exactly the options whose labels are quoted, and keeps the rest as words`, async (t) => {
    const { r } = await asked(t);
    r.cc.echo(`Answer to "Which store?": ${body}`); await closed(r);
    assert.deepEqual(said(r), [{ picks, words }]);
  });
  test('of several is closed with each answer by its question; one without an answer has none', async (t) => {
    const { r } = await asked(t, [STORE, TAGS, { question: 'Other?', options: [] }]);
    r.cc.echo('My answers:\n1. "Which store?": (own answer) "Redis"\n2. "Which tags?": "A", "B"\n3. "Other?": (no answer)'); await closed(r);
    const [a, b] = context(r).$ask.questions;
    assert.deepEqual(context(r).$answer.said, { [a.id]: { picks: [], words: 'Redis' }, [b.id]: { picks: ['1', '2'], words: '' } });
  });
  test('is closed by any other message of the user, without an answer', async (t) => {
    const { r, id } = await asked(t);
    r.cc.echo('What is the difference?'); await closed(r, id);
    assert.deepEqual(said(r), []);
  });
  test('stays open over an interrupt, a wake-up of a worker and a message of a plugin', async (t) => {
    const { r, id } = await asked(t);
    r.cc.emit({ kind: 'system', subtype: 'soft_interrupted' }); r.cc.end(); await settle();
    r.cc.echo('[[cc:wake-callback]] done'); r.cc.end(); r.cc.echo('a reminder', { author: 'plugin:code-surface' }); r.cc.end(); await settle();
    assert.ok(is(r, true, id)());
  });
  test('gives way to a newer one, and closes when a plan follows it', async (t) => {
    const { r } = await asked(t);
    const next = r.cc.ask([TAGS]); await open(r, next);
    assert.equal(context(r).$ask.questions[0].question, 'Which tags?');
    r.cc.plan('# Do it'); await closed(r, next);
  });
  test('is kept over a restart of the plugin, and closed by what was said while it was down', async (t) => {
    const { r, id } = await asked(t);
    await r.stop(); await r.boot(); await settle(); assert.ok(is(r, true, id)());
    await r.stop(); r.cc.echo('Answer to "Which store?": "Files"'); await r.boot(); await closed(r, id);
    assert.deepEqual(said(r), [{ picks: ['2'], words: '' }]);
  });
  for (const how of ['before', 'after']) test(`is closed while no session runs, and open again when it is resumed and subscribed ${how} the replay`, async (t) => {
    const { r, id } = await asked(t);
    r.cc.set({ status: 'exited' }); await closed(r, id);
    await r.cc.resume(how); await open(r, id);
  });
  test('follows cc over a rewind: an earlier one is the latest again, or the question closes', async (t) => {
    const r = await rig(t);
    r.cc.echo('go'); const first = r.cc.ask([STORE]); await open(r, first);
    r.cc.echo('Answer to "Which store?": "SQLite"'); await closed(r, first);
    const second = r.cc.ask([TAGS]); await open(r, second);
    r.cc.set(WAITING); r.cc.rewind(2); await open(r, first); // cc restores its flag before it replays
    assert.deepEqual(said(r), [], 'the answer was rewound away');
    r.cc.set({ awaitingUser: null, awaitingUserSource: null }); r.cc.rewind(1); await closed(r, first);
  });
  for (const [where, keep] of [['before its answer', (r) => r.cc.events.findIndex((e) => e.questionAnswer)], ['before it', (r) => r.cc.events.findIndex((e) => e.kind === 'user_question')], ['to nothing', () => 0]])
    test(`that was answered and then rewound to ${where} is closed with nothing said`, async (t) => {
      const { r, id } = await asked(t);
      r.cc.echo('Answer to "Which store?": "Files"'); await until('the answer', () => said(r).length);
      r.cc.rewind(keep(r)); r.cc.echo('once more');
      await until('nothing said', () => !said(r).length);
      assert.deepEqual([context(r).$ask.id, context(r).$answer.waits], [id, false]);
    });
  test('that was answered, and rewound to before the answer while the connection was down, is closed with nothing said', async (t) => {
    const { r, id } = await asked(t);
    r.cc.echo('Answer to "Which store?": "Files"'); await until('the answer', () => said(r).length);
    await r.cc.drop(); r.cc.rewind(r.cc.events.findIndex((e) => e.questionAnswer)); await r.cc.up();
    await until('nothing said', () => !said(r).length);
    assert.deepEqual([context(r).$ask.id, context(r).$answer.waits], [id, false]);
  });
  test('keeps its answer when it is older than the events that cc sends', async (t) => {
    const { r } = await asked(t);
    r.cc.echo('Answer to "Which store?": "Files"'); await until('the answer', () => said(r).length);
    const before = said(r);
    for (let i = 0; i < 6; i++) r.cc.say('working');
    r.cc.ring = 3; r.cc.rewind(r.cc.events.length); // the replay holds all of it, what cc sends of it does not
    await until('the replay to be read', () => r.app.surfaces.tracked.get('demo').lastSeq === r.cc.events.length - 1);
    await settle(); assert.deepEqual(said(r), before);
    await r.stop(); await r.boot(); await settle(); assert.deepEqual(said(r), before);
  });
  test('after Finish and Reopen is what cc says of it then', async (t) => {
    const { r, id } = await asked(t);
    await reopen(r); await settle(); assert.ok(is(r, true, id)());
    await r.post('finish'); r.cc.echo('never mind'); await r.post('reopen'); await closed(r, id);
  });
  test('of the session before is gone once another takes the surface over', async (t) => {
    const { r } = await asked(t);
    r.cc.set({ status: 'exited' });
    r.cc.others.push({ id: 'inst-2', sessionId: 'sess2', status: 'idle', mode: 'bypassPermissions', conducted: false });
    const v = await r.tool('update_surface', { surface: 'demo', no_change: true }, { sessionId: 'sess2' });
    assert.equal(v.error, undefined);
    assert.deepEqual([context(r).$ask, context(r).$answer], [{ id: '', questions: [] }, { waits: false, said: {} }]);
  });
});

test('a question that cc asks while an update is drawn is not lost to it', async (t) => {
  let release = null; const real = sharedWorkshop();
  const workshop = { ...real, tryOut: async (a) => { await release?.held; return real.tryOut(a); } };
  const r = await rig(t, { options: { workshop } });
  let go; release = { held: new Promise((done) => { go = done; }) };
  const update = r.put({ a: text('new') }); await sleep(50);
  const id = r.cc.ask([STORE]); await open(r, id); const { at } = r.app.store.meta('demo');
  go(); await update;
  assert.ok(is(r, true, id)());
  assert.ok(r.app.store.meta('demo').at >= at, 'its time does not go back');
});

test('cc says that it waits before it sends the next question: the one that is over stays closed', async (t) => {
  const { r, id } = await asked(t);
  r.cc.echo('never mind'); await closed(r, id);
  r.cc.set(WAITING); await settle();
  assert.ok(is(r, false, id)());
  const next = r.cc.ask([STORE]); await open(r, next);
});

test('a question that comes in while the sessions are read opens, though what was read is older than it', async (t) => {
  const { r, id } = await asked(t);
  r.cc.echo('never mind'); await closed(r, id);
  let reads = 0; let next;
  r.cc.hooks.read = async (url) => {
    if (url !== '/api/instances') return;
    if (++reads === 1) { next = `ask${++r.cc.n}`; r.cc.emit({ kind: 'user_question', toolUseId: next, questions: [STORE] }); await sleep(60); } else Object.assign(r.cc.row, WAITING);
  };
  r.cc.set({});
  await until('the new question', () => next && is(r, true, next)());
});

for (const [where, shown] of [['shows it', true], ['does not show it', false]]) test(`a question on a surface that ${where} ${shown ? 'counts' : 'does not count'} as an update`, async (t) => {
  const r = await rig(t, { items: { a: text('x') } });
  if (shown) await r.put(undefined, BOUND);
  await r.submit({ text: 'hello' }); assert.ok(r.view().sent);
  const id = r.cc.ask([STORE]); await open(r, id); await settle();
  assert.equal(!r.view().sent, shown);
});

// Rule: a surface shows only what was asked since its session had it, and what is open.
const QUIZ = (word) => [{ question: `${word}?`, options: [{ label: 'Yes' }] }];
const another = (r, args = {}) => r.tool('update_surface', { surface: 'next', title: 'Next', layout: { ask: { kind: 'own', bind: '$ask' } }, ...OWN, ...args });
const shown = (r, s) => r.app.store.meta(s).context.$ask.questions.map((q) => q.question);
const follow = async (r, s) => { await r.post('open', { surface: s }); await until(`${s} to be followed`, () => r.app.surfaces.tracked.get(s)?.live); await settle(); };

test('a new surface of the session shows no question from before it, also after a restart, and shows the next one', async (t) => {
  const { r } = await asked(t, QUIZ('Old'));
  r.cc.echo('Answer to "Old?": "Yes"'); await closed(r);
  await r.put(undefined, { finished: true });
  await another(r); await follow(r, 'next');
  assert.deepEqual(shown(r, 'next'), []);
  await r.stop(); await r.boot(); await follow(r, 'next');
  assert.deepEqual(shown(r, 'next'), []);
  r.cc.echo('go'); r.cc.ask(QUIZ('New'));
  await until('the new question', () => shown(r, 'next')[0] === 'New?');
});

test('a question that waits when a surface is made is shown there, and takes its answer', async (t) => {
  const { r, id } = await asked(t, QUIZ('Open'));
  await r.put(undefined, { finished: true });
  await another(r); await follow(r, 'next');
  await until('it', () => shown(r, 'next')[0] === 'Open?');
  assert.deepEqual([r.app.store.meta('next').context.$ask.id, r.app.store.meta('next').context.$answer.waits], [id, true]);
});

test('a surface that is opened again keeps its own question, not one that was asked and answered meanwhile', async (t) => {
  const { r } = await asked(t, QUIZ('Own'));
  r.cc.echo('Answer to "Own?": "Yes"'); await closed(r);
  await r.post('finish');
  r.cc.echo('go'); r.cc.ask(QUIZ('Other')); r.cc.echo('Answer to "Other?": "Yes"');
  await r.post('reopen'); await settle();
  assert.deepEqual(shown(r, 'demo'), ['Own?']);
  assert.equal(said(r).length, 1);
});

test('a surface that another session continues shows none of that session\'s earlier questions', async (t) => {
  const { r } = await asked(t, QUIZ('First'));
  r.cc.echo('Answer to "First?": "Yes"'); await closed(r);
  r.cc.row.sessionId = 'sess2'; r.cc.set({});
  assert.equal((await r.tool('update_surface', { surface: 'demo', no_change: true }, { sessionId: 'sess2' })).error, undefined);
  await settle();
  assert.deepEqual(shown(r, 'demo'), []);
});

const work = (r, calls, words) => {
  for (let i = 0; i < calls; i++) { r.cc.emit({ kind: 'tool_use', toolUseId: `w${i}`, name: 'Bash' }); r.cc.emit({ kind: 'tool_result', toolUseId: `w${i}` }); for (let n = 0; n < words; n++) r.cc.say('working'); }
};

test('a question from before the surface stays away after a resume, whose latest events reach further back; one that waits is shown', async (t) => {
  for (const waits of [false, true]) {
    const r = await rig(t, { open: false }); r.cc.ring = 500; await r.put(undefined, { finished: true });
    r.cc.ask([{ question: 'Old?', options: [{ label: 'Yes' }] }]); if (!waits) r.cc.echo('Answer to "Old?": "Yes"');
    work(r, 120, 5); r.cc.end(); if (waits) r.cc.set({ awaitingUser: 'question', awaitingUserSource: 'tool' });
    await r.tool('update_surface', { surface: 'next', title: 'Next', layout: { q: { kind: 'ask', bind: '$ask' } } });
    const questions = () => r.app.store.meta('next').context.$ask.questions.map((x) => x.question);
    await r.post('open', { surface: 'next' }); await until('it to be followed', () => r.app.surfaces.tracked.get('next')?.live); await settle();
    await r.cc.resume('before'); await settle(); if (waits) r.cc.set({ awaitingUser: 'question', awaitingUserSource: 'tool' }); await settle();
    assert.deepEqual(questions(), waits ? ['Old?'] : []);
  }
});
