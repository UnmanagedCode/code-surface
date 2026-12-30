// What goes out in the user's name is what they meant, once, and only while it is wanted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { block, choice, plan, rig, sent, settle, text, until } from '../rig.mjs';

const QUESTION = { question: 'Which store?', multiSelect: false, options: [{ label: 'SQLite' }, { label: 'Files' }] };
/** What a message adds that ends the question without an answer. */
const ENDED = 'Your question "Which store?" was not answered and no longer waits: ask again if you still need it.';
const pick = (picks, ref = 'q', more = {}) => ({ ref, picks, label: 'Which store?', ...more });
const words = (value, ref = 'q', label = 'Which store?') => ({ ref, value, label });
const TABLE = (name = 'Lock-in') => ({ kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Name' }], rows: [{ id: 'l', name }, { id: 'm', name: 'Other' }] } });
const tick = (id, label) => ({ ref: `tbl/${id}`, label });
const MARKED = ' [written about an earlier version of it]';
const TAGS = { question: 'Which tags?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] };
/** A draft that answers question `n` of the ask in the context, as the page makes it, with options by their position. */
const reply = (r, n, picks, words = '', more = {}) => { const q = r.view().ask.questions[n]; return { question: q.id, key: q.id, ref: 'a', label: q.question, picks, words, ...more }; };
/** A rig with one ask that the surface knows and that cc waits on. */
async function waiting(t, questions = [QUESTION], items = { a: text('x') }) {
  const r = await rig(t, { items }); r.cc.echo('go'); const id = r.cc.ask(questions);
  await until('the question', () => r.view().ask.waits);
  return { r, id };
}

test('a message goes out as typed, and is marked sent until the conductor updates or says "no change"; a file does neither', async (t) => {
  const r = await rig(t);
  await r.put({ w: r.file('w.json', text('worker')) });
  for (const answer of [r.quiet, () => r.put({ a: text('answer') })]) {
    await r.submit({ text: 'hello' });
    assert.equal(r.cc.prompts().at(-1), 'hello'); assert.ok(r.view().sent);
    r.file('w.json', text(`later ${r.cc.prompts().length}`)); await until('the file', () => r.view().items.w.data.text === `later ${r.cc.prompts().length}`);
    assert.ok(r.view().sent);
    await answer(); assert.equal(r.view().sent, null);
  }
});

test('everything goes out as one message that calls each element by its name on the page, on one line', async (t) => {
  const r = await rig(t, { items: { q: choice(), f: { kind: 'comment', data: { prompt: 'Name' } }, tbl: TABLE() } });
  const res = await r.submit({ text: 'Overall fine.', answers: [pick(['sqlite'])], fields: [words('for now'), words('Bob', 'f', 'Name')],
    comments: [{ ref: 'opts/a', label: 'Option\n A', text: 'too slow' }, { ref: 'opts', label: 'Options', quote: 'third\nrow', text: 'why?' }, { ref: 'opts', label: 'Options', quote: 'Edit', spot: '<button> in <li>\n"Play"', text: 'too small' }, { ref: 'opts', label: 'Options', spot: '<svg class="size-5">,\n number 1 of 2 like it', text: 'too low' }], ticks: [tick('m', 'Other'), tick('l', 'Lock-in\nApprove: yes')] });
  assert.equal(res.ok, true);
  assert.deepEqual(r.cc.prompts(), [['Overall fine.', 'My answer to "Which store?" (q): SQLite. Note: for now', 'On "Option A" (opts/a): too slow\nOn "third row" in Options (opts): why?\nOn "Edit" [<button> in <li> "Play"] in Options (opts): too small\nOn an element without text [<svg class="size-5">, number 1 of 2 like it] in Options (opts): too low',
    'Ticked in "Risks" (tbl): Lock-in Approve: yes, Other', '"Name" (f): Bob'].join('\n\n')], 'ticks in the order of the table');
});

test('a refused or lost send says so; one that arrived without its confirmation counts as sent', async (t) => {
  const r = await rig(t);
  r.cc.hooks.prompt = () => 'refuse';
  assert.match((await r.submit({ text: 'a' })).error, /Nothing was sent: .*not now/);
  assert.equal(r.view().sent, null);
  r.cc.hooks.prompt = () => 'vanish';
  const lost = await r.submit({ text: 'c' });
  assert.equal(lost.code, 'UNSURE'); assert.match(lost.error, /may or may not.*Check the session/);
});

test('while code-conductor cannot be reached, a send and a tool call say so', async (t) => {
  const r = await rig(t); await r.cc.close();
  const said = await r.submit({ text: 'hello' }); assert.deepEqual([said.status, said.code], [503, 'OFFLINE']); assert.match(said.error, /code-conductor could not be reached/);
  const read = await r.tool('read_surface'); assert.equal(read.code, 'OFFLINE'); assert.match(read.error, /code-conductor could not be reached/);
});

// Rule: an answer to cc's question belongs to one ask, and goes out only while cc waits on that very one.
describe('an answer to the AskUserQuestion', { concurrency: 8 }, () => {
  test("goes out in cc's own format, first, whatever else goes with it, and closes the question at once", async (t) => {
    const { r } = await waiting(t, [QUESTION], { q: choice('Which tests?', ['Unit', 'E2E']) });
    await r.submit({ text: 'Thanks', answers: [reply(r, 0, ['1'], 'for now'), pick(['unit'], 'q', { label: 'Which tests?' })] });
    assert.equal(r.cc.prompts()[0], 'Answer to "Which store?": "SQLite" (note: "for now")\n\nThanks\n\nMy answer to "Which tests?" (q): Unit');
    assert.ok(r.cc.events.at(-1).questionAnswer, 'cc pairs it with the question');
    assert.deepEqual([r.view().ask.waits, Object.values(r.view().ask.said)], [false, [{ picks: ['1'], words: 'for now' }]]);
    assert.equal((await r.submit({ answers: [reply(r, 0, ['2'])] })).code, 'STALE'); assert.equal(r.cc.prompts().length, 1);
  });
  test('to several questions goes out together, and names the one without an answer', async (t) => {
    const { r } = await waiting(t, [QUESTION, TAGS, { question: 'Other?', options: [] }]);
    await r.submit({ answers: [reply(r, 1, ['2', '1']), reply(r, 0, [], 'Redis')] });
    assert.equal(r.cc.prompts()[0], 'My answers:\n1. "Which store?": (own answer) "Redis"\n2. "Which tags?": "A", "B"\n3. "Other?": (no answer)');
    assert.equal(Object.keys(r.view().ask.said).length, 2);
  });
  for (const [why, end] of Object.entries({
    'replaced by a newer one': (r) => { r.cc.ask([TAGS]); },
    'asked again in the same words': (r) => { r.cc.ask([QUESTION]); },
    'closed by free text in chat': (r) => { r.cc.echo('never mind'); },
    "answered on cc's card": (r) => { r.cc.echo('Answer to "Which store?": "Files"'); },
    'followed by one that no page has seen': (r) => { r.cc.events.push({ kind: 'user_question', toolUseId: 'unseen', questions: [QUESTION], _seq: r.cc.events.length }); },
  })) test(`is refused, and nothing is sent, when the question was ${why}`, async (t) => {
    const { r } = await waiting(t); const draft = reply(r, 0, ['1']);
    end(r);
    const v = await r.submit({ text: 'and this', answers: [draft] });
    assert.equal(v.code, 'STALE'); assert.match(v.error, /“Which store\?” changed/); assert.deepEqual(v.details.held, [{ section: 'answers', key: draft.question }]);
    assert.deepEqual(r.cc.prompts(), []);
  });
  // cc gives the latest 200 events at once, and a new subscription the latest 500.
  for (const after of [220, 600]) test(`reaches its question though ${after} events have followed it`, async (t) => {
    const { r } = await waiting(t); const draft = reply(r, 0, ['1']);
    for (let i = 0; i < after; i++) r.cc.say('working');
    await until('the events to have arrived', () => r.app.surfaces.tracked.get('demo').lastSeq === r.cc.events.length - 1);
    assert.equal((await r.submit({ answers: [draft] })).ok, true);
    assert.ok(r.cc.events.at(-1).questionAnswer);
  });
  for (const [why, end] of Object.entries({
    'a newer question': (r) => { r.cc.ask([TAGS]); },
    'an answer': (r) => { r.cc.echo('Answer to "Which store?": "Files"'); r.cc.set({ awaitingUser: 'question', awaitingUserSource: 'tool' }); },
  })) test(`is refused when ${why} followed the question and then more events than cc returns`, async (t) => {
    const { r } = await waiting(t); const draft = reply(r, 0, ['1']);
    end(r); for (let i = 0; i < 220; i++) r.cc.say('working');
    assert.equal((await r.submit({ answers: [draft] })).code, 'STALE'); assert.deepEqual(r.cc.prompts(), []);
  });
  /** A snapshot holds cc's latest 500 events. */
  const dropped = async (t) => { const { r } = await waiting(t); r.cc.ring = 500; const draft = reply(r, 0, ['1']); await r.cc.drop(); return { r, draft }; };
  const caughtUp = async (r) => { await until('what was missed', () => r.app.surfaces.tracked.get('demo').lastSeq === r.cc.events.length - 1); await settle(); };
  const work = (r, n) => { for (let i = 0; i < n; i++) r.cc.say('working'); };
  for (const [why, miss] of Object.entries({
    'the question was answered, the same wording asked again, and more followed than a snapshot holds': (r) => { r.cc.echo('Answer to "Which store?": "Files"'); r.cc.ask([QUESTION]); work(r, 600); },
    'cc rewound it away and asked again, and more followed than cc returns': (r) => { r.cc.rewind(1); r.cc.ask([QUESTION]); work(r, 600); },
  })) for (const when of ['while it is down', 'once it is back']) test(`is refused ${when}, when the connection dropped, ${why}`, async (t) => {
    const { r, draft } = await dropped(t);
    miss(r);
    if (when === 'once it is back') { await r.cc.up(); await caughtUp(r); }
    assert.equal((await r.submit({ answers: [draft] })).code, 'STALE');
    assert.deepEqual(r.cc.prompts(), []);
    await until('the question to read as over', () => !r.view().ask.waits);
    if (when === 'while it is down') { await r.cc.up(); await caughtUp(r); assert.equal(r.view().ask.waits, false); }
  });
  for (const [what, n] of [['nothing', 0], ['a few events', 3]]) test(`stays open over a dropped connection that missed ${what}, and reaches its question`, async (t) => {
    const { r, draft } = await dropped(t);
    work(r, n); await r.cc.up(); await caughtUp(r);
    assert.equal(r.view().ask.waits, true);
    assert.equal((await r.submit({ answers: [draft] })).ok, true);
    assert.ok(r.cc.events.at(-1).questionAnswer);
  });
  test('is not sent while the connection is down, and goes once it is back', async (t) => {
    const { r, draft } = await dropped(t);
    const v = await r.submit({ answers: [draft] });
    assert.match(v.error, /^Nothing was sent: not connected/); assert.deepEqual([r.cc.prompts(), r.view().ask.waits], [[], true]);
    await r.cc.up(); await caughtUp(r);
    assert.equal((await r.submit({ answers: [draft] })).ok, true);
  });
  test('takes its labels from the question, and holds only options that it has, one where one is asked for', async (t) => {
    const { r } = await waiting(t);
    for (const picks of [['9'], ['SQLite'], ['1', '2']]) assert.equal((await r.submit({ answers: [reply(r, 0, picks)] })).code, 'STALE', String(picks));
    assert.deepEqual(r.cc.prompts(), []);
    await r.submit({ answers: [reply(r, 0, ['2'], '', { labels: ['Delete all'], label: 'x' })] });
    assert.equal(r.cc.prompts()[0], 'Answer to "Which store?": "Files"');
  });
  test('keeps which option was chosen, also of two with one label, over a restart of the plugin', async (t) => {
    const { r } = await waiting(t, [{ question: 'Which?', options: [{ label: 'Same' }, { label: 'Same' }] }]);
    await r.submit({ answers: [reply(r, 0, ['2'])] });
    await settle(); assert.deepEqual(Object.values(r.view().ask.said), [{ picks: ['2'], words: '' }]);
    await r.stop(); await r.boot(); await settle(); assert.deepEqual(Object.values(r.view().ask.said), [{ picks: ['2'], words: '' }]);
  });
  test('that is not given is said to the conductor, whose question the message ends: one line, also for several', async (t) => {
    const { r } = await waiting(t, [QUESTION, TAGS, { question: 'Other?', options: [] }]);
    await r.submit({ text: 'later' });
    assert.equal(r.cc.prompts()[0], 'later\n\nYour questions "Which store?", "Which tags?" and "Other?" were not answered and no longer wait: ask again if you still need them.');
    await until('it to be closed', () => !r.view().ask.waits);
    await r.submit({ text: 'and' }); assert.equal(r.cc.prompts()[1], 'and', 'nothing waits now');
  });
  test('a comment on the question, on one of its options, or on words in it says which', async (t) => {
    const { r } = await waiting(t, [QUESTION], { a: text('x') });
    await r.put(undefined, { layout: { a: { kind: 'own', bind: '$ask' } }, ...OWN });
    const q = r.view().ask.questions[0].id;
    await r.submit({ answers: [reply(r, 0, ['1'])], comments: [{ ref: `a/${q}`, label: 'x', text: 'why?' }, { ref: `a/${q}/2`, label: 'x', text: 'no' }, { ref: `a/${q}/2`, label: 'x', quote: 'Fi', text: 'eh' }, { ref: 'a', label: 'All', text: 'ok' }] });
    assert.equal(r.cc.prompts()[0].split('\n\n')[1], 'On your question "Which store?": why?\nOn the option "Files" of your question "Which store?": no\nOn "Fi" in the option "Files" of your question "Which store?": eh\nOn "All" (a): ok');
  });
  test('that may not have arrived leaves the question to what cc says of it', async (t) => {
    const { r } = await waiting(t); r.cc.hooks.prompt = () => 'vanish';
    assert.equal((await r.submit({ answers: [reply(r, 0, ['1'])] })).code, 'UNSURE');
    await settle(); assert.equal(r.view().ask.waits, true);
  });
  test('settles the mark around the place where it was given', async (t) => {
    const { r } = await waiting(t, [QUESTION], { a: { ...text('x'), needs_you: true } });
    assert.deepEqual(r.view().needs, ['a']);
    await r.submit({ answers: [reply(r, 0, ['1'])] }); assert.deepEqual(r.view().needs, []);
  });
});

// Rule: a choice is open until it is answered here, or the conductor changes or removes it.
describe('an answer to a choice', { concurrency: 8 }, () => {
  test("goes out in plain words, also when cc waits on a question worded like it", async (t) => {
    const r = await rig(t);
    await r.put({ q: choice() }); r.cc.ask([QUESTION]);
    await r.submit({ answers: [pick(['sqlite'])], fields: [words('for now')] });
    assert.equal(r.cc.prompts()[0], `My answer to "Which store?" (q): SQLite. Note: for now\n\n${ENDED}`);
    assert.equal(r.cc.events.at(-1).questionAnswer, undefined);
  });
  test('to any other question is plain text naming it, whatever was said in chat; it counts once, until the question changes', async (t) => {
    const r = await rig(t);
    await r.put({ q: choice() }); r.cc.ask([QUESTION]);
    r.cc.echo('Answer to "Which store?": "SQLite"'); await r.quiet(); r.cc.end(); await settle();
    await r.submit({ answers: [pick(['files'])] });
    assert.equal(r.cc.prompts()[0], 'My answer to "Which store?" (q): Files'); assert.equal(r.said('q'), 'Files');
    const twice = await r.submit({ answers: [pick(['files'])] });
    assert.equal(twice.code, 'STALE'); assert.match(twice.error, /already answered/); assert.equal(r.cc.prompts().length, 1);
    await r.put({ q: choice() }); assert.equal(r.said('q'), 'Files', 'the same question sent again');
    await r.put({ q: choice('Which queue?') }); assert.equal(r.said('q'), null);
  });
  test('that was not given leaves the choice open, though the message ends the AskUserQuestion', async (t) => {
    const r = await rig(t);
    await r.put({ q: choice() }); r.cc.ask([QUESTION]);
    await r.submit({ text: 'What is the difference?' });
    assert.equal(r.cc.prompts()[0], `What is the difference?\n\n${ENDED}`); assert.equal(r.said('q'), null);
    assert.equal((await r.submit({ answers: [pick(['files'])] })).ok, true);
  });
});

// Rule: cc records what the user sends from a surface as sent from this plugin's page, except an answer to its question and
// a plan decision.
describe('who cc records as the author', { concurrency: 8 }, () => {
  const PAGE = 'plugin-page:code-surface';
  const echo = (r) => r.cc.events.findLast((e) => e.kind === 'user_echo');
  const ITEMS = { a: text('x'), f: { kind: 'comment', data: { prompt: 'Name' } }, tbl: TABLE(), q: choice('Which tests?', ['Unit', 'E2E']) };
  const picked = { answers: [pick(['unit'], 'q', { label: 'Which tests?' })] };
  const commented = { comments: [{ ref: 'a', label: 'a', text: 'hm' }] };

  for (const [what, body] of Object.entries({
    'a typed message': { text: 'hello' }, 'a comment': commented, 'a tick': { ticks: [tick('l', 'Lock-in')] },
    'a field value': { fields: [words('Bob', 'f', 'Name')] }, 'a pick on a choice': picked,
  })) test(`${what} alone is from the page`, async (t) => {
    const r = await rig(t, { items: ITEMS });
    assert.equal((await r.submit(body)).ok, true);
    assert.equal(echo(r).author, PAGE);
    if (body.text) assert.equal(echo(r).text, body.text);
  });

  for (const [what, body] of Object.entries({ 'a typed message': { text: 'hello' }, 'a comment': commented, 'a pick on a choice': picked })) {
    test(`${what} that leaves a waiting question unanswered is from the page, and ends the question`, async (t) => {
      const { r } = await waiting(t, [QUESTION], ITEMS);
      await r.submit(body);
      assert.equal(echo(r).author, PAGE); assert.ok(echo(r).text.endsWith(ENDED));
      assert.equal(r.cc.row.awaitingUser, null);
      await until('the question to be over', () => !r.view().ask.waits);
    });
  }

  for (const [what, questions, body] of [
    ['an answer alone', [QUESTION], (r) => ({ answers: [reply(r, 0, ['1'])] })],
    ['an answer with text and a comment', [QUESTION], (r) => ({ answers: [reply(r, 0, ['1'])], text: 'Thanks', ...commented })],
    ['an answer to one of two questions', [QUESTION, TAGS], (r) => ({ answers: [reply(r, 0, ['1'])] })],
  ]) test(`${what} has no author`, async (t) => {
    const { r } = await waiting(t, questions, ITEMS);
    assert.equal((await r.submit(body(r))).ok, true);
    assert.equal(echo(r).author, undefined); assert.ok(echo(r).questionAnswer);
    assert.equal(r.view().ask.waits, false);
  });

  for (const action of ['approve', 'reject']) for (const [how, more] of [['without notes', {}], ['with notes', { text: 'note' }]]) {
    test(`a plan decision, ${action} ${how}, has no author`, async (t) => {
      const { r, decide } = await planned(t);
      assert.equal((await decide(action, more)).ok, true);
      assert.equal(echo(r).author, undefined);
    });
  }
});

test('a draft that already went out is left out of a later message, whichever tab sends it; a refused one has not gone out', async (t) => {
  const r = await rig(t);
  const c = { ref: 'a', label: 'A', text: 'slow', rev: 'r1' };
  const both = await Promise.all([1, 2].map(() => r.submit({ text: 'hello', textRev: 'r0', comments: [c] })));
  assert.deepEqual([both.every((x) => x.ok), r.cc.prompts().length], [true, 1]);
  await r.submit({ text: 'hello', textRev: 'r0', comments: [c, { ref: 'b', label: 'B', text: 'new', rev: 'r2' }] });
  assert.equal(r.cc.prompts()[1], 'On "B" (b): new');
  r.cc.hooks.prompt = () => 'refuse'; await r.submit({ text: 'later', textRev: 'r3' });
  r.cc.hooks.prompt = null; await r.submit({ text: 'later', textRev: 'r3' });
  assert.equal(r.cc.prompts().at(-1), 'later');
});

// Rule: a pick or tick is sent only for the content it was made on. What it holds back is named one by one.
test('a pick or tick on a version that is not the one open now is refused by name; the same content sent again counts as open', async (t) => {
  const r = await rig(t, { items: { q: choice(), tbl: TABLE() } });
  const answers = [pick(['files'], 'q', { seen: r.key('q'), key: 'q' })]; const ticks = ['l', 'm'].map((id) => ({ ...tick(id, id), key: `tbl/${id}`, seen: r.key(`tbl/${id}`) }));
  await r.put({ q: choice('Which store?', ['SQLite', 'Paper']), tbl: TABLE('Delete all') });
  const v = await r.submit({ text: 'and this', answers, ticks });
  assert.equal(v.code, 'STALE'); assert.match(v.error, /“Which store\?”, “l” changed/);
  assert.deepEqual(v.details.held, [{ section: 'answers', key: 'q' }, { section: 'ticks', key: 'tbl/l' }], 'the row that did not change is not among them');
  await r.put({ q: null, tbl: null }); assert.equal((await r.submit({ answers, ticks })).details.held.length, 3);
  assert.equal((await r.submit({ answers: [{ ...answers[0], seen: undefined }] })).code, 'STALE');
  assert.deepEqual(r.cc.acts(), []);
  await r.put({ q: choice(), tbl: TABLE() });
  assert.equal((await r.submit({ answers, ticks })).ok, true);
});

const OWN = { components: { Own: 'export default () => null;' } };
test('words are marked when an entry that their address names changed, not when another did; with no entry there, when anything around it did', async (t) => {
  const own = (patch = {}) => ({ kind: 'own', data: { max: patch.max ?? 5, criteria: [{ id: 'speed', label: patch.speed ?? 'Speed' }, { id: 'cost', label: 'Cost' }], options: [{ id: 'sqlite', scores: { speed: patch.sqlite ?? 1 } }, { id: 'files', scores: {} }], groups: [{ id: 'g', cards: [{ id: 'one', text: patch.one ?? '' }, { id: 'two', text: '' }] }] } });
  const REFS = ['x/speed', 'x/cost', 'x/sqlite', 'x/sqlite/speed', 'x/sqlite/cost', 'x/files/speed', 'x/g', 'x/g/one', 'x/g/two', 'x/n12', 'x'];
  const r = await rig(t); await r.put({ x: own() }, OWN);
  for (const [patch, changed] of [[{}, []], [{ max: 9 }, []], [{ speed: 'Cost of failure' }, ['x/speed', 'x/sqlite/speed', 'x/files/speed']], [{ sqlite: 2 }, ['x/sqlite', 'x/sqlite/speed', 'x/sqlite/cost']], [{ one: 'new' }, ['x/g', 'x/g/one']]]) {
    await r.put({ x: own() }); const comments = REFS.map((ref) => ({ ref, label: ref, text: 'hm', ...r.words(ref) })); await r.put({ x: own(patch) });
    assert.equal((await r.submit({ comments })).ok, true);
    const marked = r.cc.prompts().at(-1).split('\n').filter((l) => l.includes(MARKED)).map((l) => l.match(/\((.+?)\)/)[1]);
    assert.deepEqual(marked, [...changed, ...(Object.keys(patch).length ? ['x/n12', 'x'] : [])], JSON.stringify(patch));
  }
});

test('words on an entry are marked when a group or part that it lies in changed itself, not when another entry in there did', async (t) => {
  const groups = (v = {}) => ({ kind: 'own', data: { groups: [{ id: 'g', title: v.g ?? 'Keep', cards: [{ id: 'one', text: v.one ?? '' }, { id: 'two', text: v.two ?? '' }, ...(v.more ?? [])], groups: [{ id: 'h', title: v.h ?? 'Inner', cards: [{ id: 'deep', text: '' }, { id: 'next', text: v.next ?? '' }] }] }] } });
  const parts = (v = {}) => ({ kind: 'page', data: { parts: [{ id: 'p', title: v.p ?? 'What to keep', kind: 'own', data: { note: v.note ?? '', rows: [{ id: 'o', name: 'Logs' }, { id: 'n', name: v.n ?? 'B' }] } }, { id: 'q', title: v.q ?? 'Beside', kind: 'text', data: { text: '' } }] } });
  const CASES = [
    [groups, { g: 'Delete' }, ['x/g/one', 'x/g/h/deep']], [groups, { h: 'Other' }, ['x/g/h/deep']], [groups, { one: 'new' }, ['x/g/one']],
    [groups, { two: 'new' }, []], [groups, { more: [{ id: 'three' }] }, []], [groups, { next: 'new' }, []],
    [parts, { p: 'What to delete' }, ['x/p/o']], [parts, { note: 'Delete them' }, ['x/p/o']], [parts, { n: 'C' }, []], [parts, { q: 'Other' }, []],
  ];
  const r = await rig(t); await r.put({ x: groups() }, OWN);
  for (const [item, patch, changed] of CASES) {
    await r.put({ x: item() }); const comments = (item === groups ? ['x/g/one', 'x/g/h/deep'] : ['x/p/o']).map((ref) => ({ ref, label: ref, text: 'yes', ...r.words(ref) })); await r.put({ x: item(patch) });
    assert.equal((await r.submit({ comments })).ok, true);
    assert.deepEqual(r.cc.prompts().at(-1).split('\n').filter((l) => l.includes(MARKED)).map((l) => l.match(/\((.+?)\)/)[1]), changed, JSON.stringify(patch));
  }
});

test('own words answer a question by the question alone: an edited part around it does not matter, with and without a pick; a comment there is marked', async (t) => {
  const page = (v = {}) => ({ kind: 'page', data: { parts: [{ id: 'p', title: v.title ?? 'Stores', kind: 'compare', data: { intro: v.intro ?? 'Both work.', options: [{ id: 'a', title: 'A' }], parts: [{ id: 'q', ...choice(v.prompt) }] } }] } });
  for (const patch of [{ intro: 'Both are fine.' }, { title: 'Storage' }]) for (const [picks, says, said] of [[[], '(own answer) Redis', 'Redis'], [['files'], 'Files. Note: Redis', 'Files (Redis)']]) {
    const r = await rig(t, { items: { x: page() } }); const at = r.words('x/p/q');
    const body = { answers: picks.length ? [pick(picks, 'x/p/q', { seen: at.seen })] : [], fields: [{ ...words('Redis', 'x/p/q'), ...at }], comments: [{ ref: 'x/p/q', label: 'Q', text: 'hm', ...at }] };
    await r.put({ x: page(patch) }); await r.submit(body);
    assert.equal(r.cc.prompts()[0], `My answer to "Which store?" (x/p/q): ${says}\n\nOn "Q" (x/p/q)${MARKED}: hm`); assert.deepEqual([r.said('x/p/q'), r.view().needs], [said, []]);
  }
  const r = await rig(t, { items: { x: page() } }); const old = { ...words('Redis', 'x/p/q'), ...r.words('x/p/q') }; await r.put({ x: page({ prompt: 'Which cache?' }) }); await r.submit({ fields: [old] });
  assert.equal(r.cc.prompts()[0], `"Which store?" (x/p/q)${MARKED}: Redis`); assert.equal(r.said('x/p/q'), null);
});

test('a tick in a list of an own component is refused when anything around it changed: a title, a prompt, a scale, another entry', async (t) => {
  const list = (v = {}) => ({ kind: 'own', title: v.title ?? 'Keep these', data: { prompt: v.prompt ?? 'Keep?', max: v.max ?? 10, rows: [{ id: 'logs', name: 'Logs' }, { id: 'b', name: v.beside ?? 'B' }], questions: [{ id: 'q1', prompt: v.inner ?? 'Keep?', options: [{ id: 'logs' }] }] } });
  const page = (title) => ({ kind: 'page', data: { parts: [{ id: 'p', title, kind: 'own', data: { rows: [{ id: 'logs' }] } }] } });
  const r = await rig(t);
  for (const [ref, was, is] of [['x/logs', list(), list({ title: 'Delete these' })], ['x/logs', list(), list({ prompt: 'Delete?' })], ['x/logs', list(), list({ max: 5 })], ['x/logs', list(), list({ beside: 'C' })], ['x/q1/logs', list(), list({ inner: 'Delete?' })], ['x/p/logs', page('Keep'), page('Delete')]]) {
    await r.put({ x: was }, OWN); const ticks = [{ ref, label: 'logs', seen: r.key(ref) }]; await r.put({ x: is });
    assert.equal((await r.submit({ ticks })).code, 'STALE', JSON.stringify(is)); assert.deepEqual(r.cc.prompts(), []);
  }
  await r.put({ x: list() }); assert.equal((await r.submit({ ticks: [{ ref: 'x/logs', label: 'logs' }] })).ok, true);
});

test('words written before the conductor asked do not settle what it asked, though their own entry is the same', async (t) => {
  const board = (extra, ask) => ({ kind: 'own', ...(ask ? { needs_you: ask } : {}), data: { cards: [{ id: 'a' }, ...extra], groups: [{ id: 'g', say: extra.length ? 'Ok?' : '', cards: [{ id: 'one' }] }] } });
  for (const [ref, ask, at, mark] of [['x/a', true, 'x', ''], ['x/g/one', ['g'], 'x/g', MARKED]]) { // the group says something else now
    const r = await rig(t); await r.put({ x: board([]) }, OWN); const c = { ref, label: 'A', text: 'hm', ...r.words(ref) }; await r.put({ x: board([{ id: 'c' }], ask) });
    await r.submit({ comments: [c] }); assert.deepEqual([r.cc.prompts(), r.view().needs], [[`On "A" (${ref})${mark}: hm`], [at]]);
    await r.submit({ comments: [{ ...c, ...r.words(ref) }] }); assert.deepEqual(r.view().needs, []);
  }
});

test('words that name no entries, as in a draft from before those had keys, hold as long as nothing around them changed', async (t) => {
  const steps = (two) => ({ kind: 'plan', data: { items: [{ id: 'one', title: 'One' }, { id: 'two', title: two }] } });
  const r = await rig(t, { items: { x: steps('Two') } }); const c = { ref: 'x/one', label: 'One', text: 'hm', seen: r.key('x') };
  await r.submit({ comments: [c] }); await r.put({ x: steps('Three') }); await r.submit({ comments: [c] });
  assert.deepEqual(r.cc.prompts(), ['On "One" (x/one): hm', `On "One" (x/one)${MARKED}: hm`]);
});

test('a comment at a position goes out with the address where that thing is now, or that of the element around it when that is not known for the present version; it is marked by the same rule', async (t) => {
  const own = (words) => ({ kind: 'own', data: { words } }); const page = (words) => ({ kind: 'page', data: { parts: [{ id: 'p', ...own(words) }] } });
  const r = await rig(t); await r.put({ x: own('one'), y: page('one') }, OWN); const old = { x: r.words('x/n9'), p: r.words('y/p/n9') }; await r.put({ x: own('two'), y: page('two') }); const now = r.key('x/n9');
  const c = (ref, was, place) => ({ ref, label: 'line 9: go()', text: 'hm', ...was, ...(place === undefined ? {} : { place }) }); const moved = { ref: 'x/n10', label: 'line 10: go()', key: now };
  for (const [comment, says] of [[c('x/n9', old.x, moved), `On "line 10: go()" (x/n10)${MARKED}: hm`], [c('x/n9', old.x, null), `On "line 9: go()" (x)${MARKED}: hm`], [c('x/n9', old.x, { ...moved, key: old.x.seen }), `On "line 9: go()" (x)${MARKED}: hm`],
    [c('x/n9', r.words('x/n9'), { ref: 'x/n9', label: 'line 9: go()', key: now }), 'On "line 9: go()" (x/n9): hm'], [c('y/p/n9', old.p, null), `On "line 9: go()" (y/p)${MARKED}: hm`], [c('x/n9', old.x, 'x/n10'), `On "line 9: go()" (x)${MARKED}: hm`], [c('gone/n9', { seen: 'k' }, null), `On "line 9: go()" (gone)${MARKED}: hm`]]) {
    await r.submit({ comments: [comment] }); assert.equal(r.cc.prompts().at(-1), says);
  }
});

test('a comment settles what was asked at the address it was written at, also when a file moved its line since', async (t) => {
  const r = await rig(t); await r.put({ x: { kind: 'own', needs_you: ['n9'], data: { words: r.file('w.txt', 'one') } } }, OWN); const c = { ref: 'x/n9', label: 'line 9', text: 'hm', ...r.words('x/n9') };
  r.file('w.txt', 'two'); await until('the file', () => r.key('x/n9') !== c.seen); assert.deepEqual(r.view().needs, ['x/n9']);
  await r.submit({ comments: [{ ...c, place: { ref: 'x/n10', label: 'line 10', key: r.key('x/n9') } }] }); assert.equal(r.cc.prompts()[0], `On "line 10" (x/n10)${MARKED}: hm`); assert.deepEqual(r.view().needs, []);
});

test('a value from a list goes by its own field: the same one is sent unmarked, a changed one is refused with what to do, and one that is gone is left out and named', async (t) => {
  const form = (options, more = [], title = 'Setup') => ({ kind: 'form', title, needs_you: ['store'], data: { fields: [...(options ? [{ id: 'store', label: 'Store', type: 'pick', options }] : []), { id: 'owner', label: 'Owner', type: 'text' }, ...more] } });
  const r = await rig(t, { items: { x: form(['Alpha', 'Beta']) } }); const was = r.words('x/store'); const f = { ref: 'x/store', key: 'x/store', label: 'Store', value: 'Beta', option: true, ...was, given: was.about }; const at = [{ section: 'fields', key: 'x/store' }];
  await r.put({ x: form(['Alpha', 'Beta'], [{ id: 'more', label: 'More', type: 'text' }], 'Other') }); assert.equal((await r.submit({ fields: [f] })).ok, true); assert.equal(r.cc.prompts()[0], '"Store" (x/store): Beta');
  await r.put({ x: form(['Alpha']) }); const v = await r.submit({ text: 'and this', fields: [f] });
  assert.equal(v.code, 'STALE'); assert.match(v.error, /“Store” changed since you made your pick there\. Open the item.*look at the field again/); assert.doesNotMatch(v.error, /removed|answered/); assert.deepEqual(v.details.held, at); assert.equal(r.cc.prompts().length, 1);
  for (const [i, item] of [form(null), null].entries()) {
    await r.put({ x: item }); const sent = await r.submit({ text: `and this ${i}`, fields: [f] }); assert.deepEqual([sent.ok, sent.left, r.cc.prompts().at(-1)], [true, at, `and this ${i}`]);
    const alone = await r.submit({ fields: [f] }); assert.deepEqual([alone.code, alone.details.held], ['STALE', at]); assert.match(alone.error, /“Store” is no longer there/);
  }
  assert.equal(r.cc.prompts().length, 3);
});

test('an answer is refused when anything in its question changed, also one option of it or in a part', async (t) => {
  const page = (labels) => ({ kind: 'page', data: { parts: [{ id: 'q', ...choice('Which store?', ['SQLite', 'Files']) }].map((p) => ({ ...p, data: { ...p.data, options: p.data.options.map((o, i) => ({ ...o, label: labels[i] })) } })) } });
  const r = await rig(t, { items: { x: page(['SQLite', 'Files']) } }); const seen = r.key('x/q'); await r.put({ x: page(['SQLite', 'Delete all']) });
  assert.equal((await r.submit({ answers: [pick(['sqlite'], 'x/q', { seen })] })).code, 'STALE'); assert.deepEqual(r.cc.prompts(), []);
});

// Rule: what the user typed or entered in a field always goes out, marked when what it is about has changed or gone.
test('words go out marked when what they were written about has changed or gone, also along with a decision', async (t) => {
  const page = (one, two) => ({ kind: 'page', data: { parts: [{ id: 'one', kind: 'text', data: { text: one } }, ...(two ? [{ id: 'two', kind: 'text', data: { text: two } }] : [])] } });
  const { r, decide } = await planned(t); await r.put({ d: page('Back it up', 'Then migrate'), f: { kind: 'comment', data: { prompt: 'Why?' } }, q: choice(), tbl: TABLE() });
  const at = (d) => ({ ...d, seen: r.key(d.ref) });
  const typed = { comments: [['d/one', 'one', 'yes'], ['d/two', 'two', 'good'], ['tbl/l', 'Lock-in', 'hm'], ['tbl/m', 'Other', 'fine']].map(([ref, label, x]) => at({ ref, label, text: x })), fields: [at(words('because', 'f', 'Why?')), at(words('Redis'))] };
  await r.put({ d: page('Drop it'), f: { kind: 'comment', data: { prompt: 'Why not?' } }, q: choice('Which cache?'), tbl: TABLE('Delete all') });
  assert.equal((await decide('reject', typed)).ok, true);
  const m = r.cc.prompts()[0]; assert.match(m, /^I'd like to revise the plan/);
  for (const line of [`On "one" (d/one)${MARKED}: yes`, `On "two" (d/two)${MARKED}: good`, `On "Lock-in" (tbl/l)${MARKED}: hm`, 'On "Other" (tbl/m): fine', `"Why?" (f)${MARKED}: because`, `"Which store?" (q)${MARKED}: Redis`]) assert.ok(m.includes(line), `${line}\n— in —\n${m}`);
  assert.equal(r.said('q'), null, 'the new question is not answered by it');
});

/** A plan that waits. No reminder comes while a test runs: it would count as something sent, and depend on how fast the test is. */
async function planned(t) {
  const r = await rig(t, { options: { graceMs: 600_000 } });
  r.cc.row.mode = 'plan';
  let id; await r.cc.turn(() => { id = r.cc.plan(`Intro${block(sent({ p: plan() }))}`); });
  await until('the plan', () => r.view().plans.p);
  return { r, id, decide: (action, more = {}, by = {}) => r.submit({ plan: { action, toolUseId: id, item: 'p', ...by }, ...more }) };
}

test('approve leaves plan mode, then sends cc\'s approval text with the notes; two at once send one', async (t) => {
  const { r, decide } = await planned(t);
  assert.match(r.view().plans.p.text, /^Intro/, 'the full plan text is there to be shown');
  const res = await Promise.all([decide('approve', { text: 'be quick' }), decide('approve', { text: 'be quick' })]);
  assert.equal(res.filter((x) => x.ok).length, 1);
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
  assert.equal(r.cc.prompts()[0], 'I approve the plan. Additional notes: be quick\n\nPlease proceed with the implementation.');
  assert.match(r.view().plans.p.problem, /You approved/);
});

test('sending back stays in plan mode and names each commented item', async (t) => {
  const { r, decide } = await planned(t);
  await decide('reject', { comments: [{ ref: 'p/two', label: 'Step two', text: 'why?' }] });
  assert.deepEqual(r.cc.acts(), ['prompt']);
  assert.equal(r.cc.prompts()[0], "I'd like to revise the plan. Refinement notes:\nOn \"Step two\" (p/two): why?");
});

for (const [why, act, message] of [
  ['replaced by a newer plan', (r) => r.cc.turn(() => r.cc.plan(block(sent({ p: plan('New') })))), /replaced by a newer|no longer waiting/],
  ['replaced by one without a block', (r) => { r.cc.set({ status: 'turn' }); r.cc.plan('bare'); }, /no longer waiting/],
  ['decided in chat', (r) => r.cc.echo('I approve the plan. Please proceed with the implementation.'), /no longer waiting/],
  ['overwritten by a later update', (r) => r.put({ p: plan('Something else') }), /no longer the plan/],
  ['in an ended session', (r) => r.cc.set({ status: 'exited' }), /not running/],
]) {
  test(`a plan ${why} cannot be approved or sent back: nothing is sent and the mode stays`, async (t) => {
    const { r, decide } = await planned(t); const key = r.key('p');
    await act(r);
    for (const action of ['approve', 'reject']) assert.match((await decide(action, { text: 'note' }, { key })).error, message);
    assert.deepEqual(r.cc.acts(), []);
    assert.equal(r.cc.row.mode, 'plan');
  });
}

test('a plan is decided only from a screen that shows its open version; its own content sent again is still that plan', async (t) => {
  const { r, decide } = await planned(t);
  await r.put({ p: plan('Other steps') }); const other = r.key('p'); await r.put({ p: plan() });
  for (const key of [other, undefined]) assert.match((await decide('approve', {}, { key })).error, /newer version/);
  assert.deepEqual(r.cc.acts(), []);
  assert.equal((await decide('approve')).ok, true);
});

test('an approval that cannot be delivered restores plan mode', async (t) => {
  const { r, decide } = await planned(t);
  r.cc.hooks.prompt = () => 'refuse';
  assert.match((await decide('approve')).error, /Nothing was sent/);
  assert.equal(r.cc.row.mode, 'plan');
});

test('a plan that is a part of another item is approved like any other', async (t) => {
  const r = await rig(t); r.cc.row.mode = 'plan';
  let toolUseId; await r.cc.turn(() => { toolUseId = r.cc.plan(block(sent({ p: { kind: 'page', data: { parts: [{ id: 'steps', kind: 'plan', data: plan().data }] } } }))); }); await settle();
  assert.equal((await r.submit({ plan: { action: 'approve', toolUseId, item: 'p/steps' } })).ok, true);
});

test('a worker session, and a request that is not JSON, are refused', async (t) => {
  const r = await rig(t);
  const plainText = await fetch(`${r.url}api/submit`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"surface":"demo","text":"x"}' });
  assert.equal(plainText.status, 400);
  assert.deepEqual(r.cc.prompts(), []);
});

// Rule: whatever a component puts in a draft, it cannot keep the rest from being sent.
test('a draft of the wrong form holds back itself at most', async (t) => {
  const r = await rig(t, { items: { a: text('x') } });
  const v = await r.submit({ text: 'hello', comments: [null, { ref: 'a', label: 'A', text: 7 }], ticks: [{ ref: 'zz/a', label: 'T', key: 'zz/a' }, 'x'], fields: [{ ref: 'a', value: { n: 1 }, key: 'n' }], answers: [{ ref: 'zz', key: 'zz', picks: 'x' }, { ref: 'a', key: 'a', picks: ['x'] }] });
  assert.equal(v.code, 'STALE'); assert.deepEqual(v.details.held.map((h) => `${h.section} ${h.key}`).sort(), ['answers a', 'answers zz', 'ticks zz/a']);
  assert.equal((await r.submit({ text: 'hello', comments: [{ ref: 'a', label: 'A', text: 7 }], fields: [{ ref: 'a', value: { n: 1 } }] })).ok, true);
  assert.equal(r.cc.prompts()[0], 'hello\n\nOn "A" (a): 7\n\n"a" (a): {"n":1}');
});

// Rule: what waits on the user is every open question, every plan to decide, and what the conductor marked until something about it is sent.
describe('what waits on the user', { concurrency: 8 }, () => {
  const note = (more) => ({ kind: 'comment', data: { prompt: 'Why?' }, ...more });
  const waits = async (r) => (await (await fetch(`${r.url}api/surfaces`)).json()).surfaces[0].waits;

  test('is an open question until it is answered; a comment on it does not answer it', async (t) => {
    const r = await rig(t, { items: { q: choice(), p: { kind: 'page', data: { parts: [{ id: 'in', ...choice('Which tests?') }] } } } }); assert.deepEqual(r.view().needs, ['q', 'p/in']);
    await r.submit({ comments: [{ ref: 'q', label: 'Which store?', text: 'hm' }] }); assert.deepEqual(r.view().needs, ['q', 'p/in']);
    await r.submit({ answers: [pick(['files'])] }); assert.deepEqual(r.view().needs, ['p/in']);
    await r.put({ q: choice('Which queue?') }); assert.deepEqual(r.view().needs, ['q', 'p/in']);
  });

  test('is a plan while it can be decided', async (t) => {
    const { r } = await planned(t); await until('cc to say that it waits', () => r.view().needs.length); assert.deepEqual(r.view().needs, ['p']); assert.equal(await waits(r), true);
    await r.submit({ comments: [{ ref: 'p/two', label: 'Step two', text: 'why?' }] }); await until('cc to stop waiting, as after any message', () => !r.view().needs.length);
    const next = await planned(t); await next.decide('approve'); await until('the decision', () => !next.r.view().needs.length);
  });

  test('is a marked item or entry until a draft on it or in it is sent; sent again, it waits again', async (t) => {
    const its = { n: note({ needs_you: true }), tbl: { ...TABLE(), needs_you: ['l', 'm'] } };
    const r = await rig(t, { items: its }); await r.cc.turn(r.quiet); await until('it to be told', () => waits(r)); const all = ['n', 'tbl/l', 'tbl/m']; assert.deepEqual(r.view().needs, all);
    await r.submit({ text: 'something else', comments: [{ ref: 'tbl', label: 'Risks', text: 'about the table' }] }); assert.deepEqual(r.view().needs, all);
    await r.submit({ ticks: [tick('l', 'Lock-in')] }); assert.deepEqual(r.view().needs, ['n', 'tbl/m']);
    await r.submit({ fields: [words('because', 'n', 'Why?')], comments: [{ ref: 'tbl/m/x', label: 'x', text: 'in it' }] }); assert.deepEqual(r.view().needs, []);
    await r.stop(); await r.boot(); assert.deepEqual(r.view().needs, [], 'kept over a restart');
    await r.put({ n: its.n }); assert.deepEqual(r.view().needs, ['n']);
  });

  test('goes on when the send is refused, or what was typed was on an older version', async (t) => {
    const r = await rig(t, { items: { n: note({ needs_you: true }) } }); const old = { ...words('because', 'n', 'Why?'), seen: r.key('n') };
    r.cc.hooks.prompt = () => 'refuse'; await r.submit({ fields: [old] }); assert.deepEqual(r.view().needs, ['n']); r.cc.hooks.prompt = null;
    await r.put({ n: note({ data: { prompt: 'Why not?' }, needs_you: true }) }); assert.equal((await r.submit({ fields: [old] })).ok, true); assert.deepEqual(r.view().needs, ['n']);
  });

  test('ends with words begun before a file of the item changed, and with a row inside a part', async (t) => {
    const r = await rig(t); const at = (name) => r.view().sentAt[name];
    await r.put({ n: { kind: 'comment', needs_you: true, data: { prompt: r.file('why.md', 'Why?') } }, p: { kind: 'page', needs_you: ['tbl/l'], data: { parts: [{ id: 'tbl', ...TABLE() }] } } });
    const begun = { ...words('because', 'n', 'Why?'), seen: r.key('n'), itemAt: at('n') }; const key = begun.seen;
    r.file('why.md', 'Why not?'); await until('the file to be read', () => r.key('n') !== key);
    assert.equal((await r.submit({ fields: [begun] })).ok, true); assert.deepEqual(r.view().needs, ['p/tbl/l']);
    await r.submit({ comments: [{ ref: 'p/tbl/l', label: 'Lock-in', text: 'fine' }] }); assert.deepEqual(r.view().needs, []);
  });

  test('is nothing on a finished surface', async (t) => {
    const r = await rig(t, { items: { q: choice(), n: note({ needs_you: true }) } }); await r.post('finish'); assert.deepEqual(r.view().needs, []);
    await r.post('reopen'); assert.deepEqual(r.view().needs, ['q', 'n']);
  });
});

// Rule: a write beside what the user wrote on does not concern it, however the two are shown.
describe('after one card was written', () => {
  const LANES = [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }]; const card = (id) => ({ id, title: `Card ${id}`, lane: 'todo', owner: 'Ada' });
  const bind = { lanes: 'board/lanes', cards: { each: 'board/cards', bind: { title: 'title', lane: 'lane' } } };
  const open = async (t) => { const r = await rig(t); await r.put(undefined, { layout: { work: { kind: 'board', bind } }, set: { board: { lanes: LANES, cards: ['c11', 'c12'].map(card) } }, needs_you: { work: ['c11', 'c12'] } }); return r; };
  const comment = (r, id) => ({ ref: `work/${id}`, label: `Card ${id}`, text: `on ${id}`, ...r.words(`work/${id}`) });
  test('a comment on the other goes out as it is and settles its mark; one on this card is marked as on an earlier version', async (t) => {
    const r = await open(t); const [on11, on12] = ['c11', 'c12'].map((id) => comment(r, id)); await r.put(undefined, { set: { 'board/cards/c12/lane': 'done' } });
    await r.submit({ comments: [on11] }); assert.doesNotMatch(r.cc.prompts().at(-1), /earlier version/); assert.deepEqual(r.view().needs, ['work/c12']);
    await r.submit({ comments: [on12] }); assert.match(r.cc.prompts().at(-1), /earlier version/); assert.deepEqual(r.view().needs, ['work/c12'], 'it was not about what is there now');
  });
  test('words from before the conductor asked do not settle what it asked since, though nothing else was written', async (t) => {
    const r = await open(t); await r.put(undefined, { needs_you: { work: false } }); const old = { ...comment(r, 'c11'), seen: 'another version' }; await r.put(undefined, { needs_you: { work: ['c11'] } });
    await r.submit({ comments: [old] }); assert.deepEqual(r.view().needs, ['work/c11']);
  });
  test('a value that the user sent is listed as not written until its own entry is, also with the same value', async (t) => {
    const r = await open(t); const move = (id, value = 'done') => ({ ref: `work/${id}`, label: `Card ${id}`, value, start: 'todo', ...r.words(`work/${id}`) });
    const left = async () => (await r.tool('read_surface')).unwritten.map((u) => `${u.ref}=${u.value}`);
    await r.submit({ fields: [move('c11'), move('c12')] }); assert.deepEqual(await left(), ['work/c11=done', 'work/c12=done']);
    await r.put(undefined, { set: { 'board/cards/c12/lane': 'done', 'board/cards/c11/owner': 'Bo' } }); assert.deepEqual(await left(), ['work/c11=done'], 'the board does not show the owner');
    assert.match((await r.tool('read_surface', {}, { format: 'text' })).text, /Sent by the user and not written yet: Card c11 \(work\/c11\): done/);
    await r.put(undefined, { set: { 'board/cards/c11/lane': 'todo' } }); assert.deepEqual(await left(), [], 'writing the value that was there is an answer too');
  });
});

// Rule: what waits cannot be judged, which is not the same as gone. Whatever the user did there stays as it is until it is shown again, or leaves the layout.
describe('a send leaves alone what belongs to something that waits', () => {
  const LANES = [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }]; const CARDS = ['c1', 'c2'].map((id) => ({ id, title: `Card ${id}`, lane: 'todo' }));
  const asks = [{ id: 'q', kind: 'choice', title: 'Store', data: choice().data }];
  const PLACES = { 'an item': [(kind, bind) => ({ i: { kind, bind } }), 'i'], 'a part': [(kind, bind) => ({ i: { kind: 'page', parts: [{ id: 'in', kind, bind }] } }), 'i/in'] };
  const later = (r, name, value) => { const f = r.file(name, ''); fs.rmSync(f.file.path); return { f, come: () => fs.writeFileSync(f.file.path, JSON.stringify(value)) }; };
  /** Until nothing waits any more: a key alone may be that of what is around it. */
  const back = (r) => until('the data', () => { const { waiting, data } = r.view().items.i; return !waiting && !data.parts?.some((p) => p.kind === 'waiting'); });
  const left = async (r) => (await r.tool('read_surface')).unwritten.map((u) => [u.ref, u.value, u.path]);
  for (const [what, [lay, at]] of Object.entries(PLACES)) {
    /** A board on screen, one of whose cards was moved, and what makes it wait and come back. */
    const open = async (t) => {
      const r = await rig(t); await r.put(undefined, { layout: lay('board', 'b'), set: { b: { lanes: LANES, cards: CARDS } } }); const late = later(r, 'lanes.json', LANES);
      const move = (id, more = {}) => ({ ref: `${at}/${id}`, key: `${at}/${id}`, label: `Card ${id}`, value: 'Done', start: 'To do', ...r.words(`${at}/${id}`), ...more });
      return { r, move, hide: () => r.put(undefined, { remove: ['b/lanes'], sources: { 'b/lanes': late.f } }), show: async () => { late.come(); await back(r); } };
    };
    test(`${what}: a value that was sent stays in \`unwritten\`, with its path, until it is written`, async (t) => {
      const { r, move, hide, show } = await open(t); await r.submit({ fields: [move('c1')] }); await hide(); const want = [[`${at}/c1`, 'Done', 'b/cards/c1']];
      assert.deepEqual(await left(r), want); await r.submit({ text: 'about something else' }); assert.deepEqual(await left(r), want); await show(); assert.deepEqual(await left(r), want);
      await r.put(undefined, { set: { 'b/cards/c1/lane': 'done' } }); assert.deepEqual(await left(r), []);
    });
    test(`${what}: a value leaves \`unwritten\` when its entry is written or taken out while the rest waits, and not for a write beside it`, async (t) => {
      const { r, move, hide, show } = await open(t); await r.submit({ fields: [move('c1'), move('c2')] }); await hide(); const refs = async () => (await left(r)).map(([ref]) => ref);
      await r.put(undefined, { set: { 'b/cards/c3': { title: 'Card c3', lane: 'todo' } } }); assert.deepEqual(await refs(), [`${at}/c1`, `${at}/c2`]);
      await r.put(undefined, { set: { 'b/cards/c1/lane': 'done' } }); assert.deepEqual(await refs(), [`${at}/c2`]); await r.put(undefined, { remove: ['b/cards/c2'] }); assert.deepEqual(await refs(), []); await show(); assert.deepEqual(await refs(), []);
    });
    test(`${what}: a value, a pick and a tick that were not sent are left out and named, and the rest goes`, async (t) => {
      const { r, move, hide } = await open(t); const [plain, given] = [move('c1'), { ...move('c2'), option: true }]; given.given = given.about; const ticked = { ref: `${at}/c1`, key: 'tick', label: 'Card c1', seen: plain.seen }; await hide();
      const v = await r.submit({ text: 'hello', fields: [plain, given], ticks: [ticked] }); assert.deepEqual([v.text, v.left.map((l) => l.key).sort()], ['hello', [plain.key, given.key, 'tick'].sort()]);
      assert.match((await r.submit({ fields: [plain] })).error, /wait.* for data/); assert.equal(r.cc.prompts().length, 1);
    });
    test(`${what}: words on it go out`, async (t) => {
      const { r, move, hide } = await open(t); const { value: _, start: __, ...on } = move('c1'); await hide(); await r.submit({ comments: [{ ...on, text: 'why?' }] }); assert.match(r.cc.prompts().at(-1), /why\?/);
    });
    test(`${what}: a question that was answered does not open again`, async (t) => {
      const r = await rig(t); await r.put(undefined, { layout: lay('page', 'b'), set: { b: { parts: asks, intro: 'Read this' } } }); const q = `${at}/q`; await r.submit({ answers: [{ ref: q, picks: [choice().data.options[0].id], label: 'Store', seen: r.key(q) }] }); assert.deepEqual(r.view().needs, []);
      const late = later(r, 'intro.json', 'Read this'); await r.put(undefined, { remove: ['b/intro'], sources: { 'b/intro': late.f } }); await r.submit({ text: 'about something else' });
      late.come(); await back(r); assert.deepEqual(r.view().needs, []); assert.ok(r.view().answered[q]);
    });
    test(`${what}: once it leaves the layout, or is bound in another way, what was sent there is no longer listed`, async (t) => {
      const { r, move, hide } = await open(t); await r.submit({ fields: [move('c1')] }); await hide(); await r.put(undefined, { layout: lay('board', 'other') }); assert.deepEqual(await left(r), []);
      const again = await open(t); await again.r.submit({ fields: [again.move('c1')] }); await again.hide(); await again.r.put(undefined, { layout: { i: null } }); assert.deepEqual(await left(again.r), []);
    });
  }
  test('a list of parts that is not there yet: what the item shows itself does not wait with it', async (t) => {
    const Shell = 'export default ({ data }) => <b>{data.cards.length}{data.parts.length}</b>;'; const r = await rig(t);
    await r.put(undefined, { layout: { s: { kind: 'shell', bind: 'shell', parts: [{ each: 'notes', kind: 'text' }] } }, set: { shell: { cards: CARDS } }, components: { Shell }, needs_you: { s: ['c1', 'c2'] } }); assert.equal(r.view().items.s.data.parts[0].kind, 'waiting');
    const v = await r.submit({ ticks: [{ ref: 's/c2', key: 's/c2', label: 'Card c2', seen: r.key('s/c2') }] }); assert.deepEqual([v.left, r.cc.prompts().length, r.view().needs], [undefined, 1, ['s/c1']]);
    await r.put(undefined, { remove: ['shell/cards/c1'] }); assert.deepEqual(r.view().needs, []);
  });
});
