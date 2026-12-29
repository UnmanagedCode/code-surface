// Rule: one piece of the context is changed by its path and all beside it stays; what cannot be done is refused by name; and no change touches the tree it was given.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { change, fillIn, outline, pathsIn, stamp, stepsOf, timesIn } from '../../src/context.js';

const tree = () => ({ board: { lanes: [{ id: 'todo' }, { id: 'done' }], cards: [{ id: 'c1', lane: 'todo', owner: 'Ann' }, { id: 'c2', lane: 'todo' }], note: 'hm', none: null }, points: [[1, 2], [3, 4]], empty: [] });
const freeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const file = (path, more = {}) => ({ file: { path, project: 'work', ...more } });
/** The tree after it, which must be without problems. */
const after = (asked, sources = {}, contentOf) => { const r = change(freeze(tree()), freeze(sources), asked, contentOf); assert.deepEqual(r.problems, []); return r; };
const refused = (asked, sources = {}) => change(freeze(tree()), freeze(sources), asked).problems.map((p) => `${p.at}: ${p.message}`);

test('a path is keys and ids; "/" in front starts at the root, "." is the scope itself', () => {
  assert.deepEqual(stepsOf('a/b', ['x']), ['x', 'a', 'b']); assert.deepEqual(stepsOf('/a/b', ['x']), ['a', 'b']);
  assert.deepEqual([stepsOf('.', ['x']), stepsOf('/', ['x'])], [['x'], []]);
  for (const none of ['', 'a/', 'a//b', './a', '../a', 7, null]) assert.equal(stepsOf(none), null, JSON.stringify(none));
});

test('one value, one entry and one key are set, added and removed, and all beside them stays; the input is never changed', () => {
  const { context } = after({ set: { 'board/cards/c1/lane': 'done', 'board/cards/c3': { lane: 'todo' }, 'board/more': [1], fresh: null }, remove: ['board/lanes/todo', 'board/none'] });
  const want = tree(); want.board.cards[0].lane = 'done'; want.board.cards.push({ id: 'c3', lane: 'todo' }); want.board.lanes.shift(); delete want.board.none; want.board.more = [1]; want.fresh = null;
  assert.deepEqual(context, want);
  const whole = after({ set: { 'board/cards/c1': { lane: 'x' }, 'empty/one': { n: 1 } } }).context;
  assert.deepEqual(whole.board.cards.map((c) => c.id), ['c1', 'c2'], 'an entry that is replaced stays in its place'); assert.deepEqual([whole.board.cards[0], whole.empty], [{ id: 'c1', lane: 'x' }, [{ id: 'one', n: 1 }]]);
});

test('what is set is a copy: the same value at two paths gives entries with a path each, and changing one leaves the other', () => {
  const rows = [{ id: 'a', n: 1 }]; const { context } = after({ set: { one: rows, two: rows } }); const paths = pathsIn(context);
  assert.deepEqual([paths.get(context.one[0]), paths.get(context.two[0])], ['one/a', 'two/a']);
  const next = change(context, {}, { set: { 'one/a/n': 2 } }).context; assert.deepEqual([next.one[0].n, next.two[0].n, rows[0].n], [2, 1, 1]);
  const filled = fillIn(fillIn({}, 'one', rows).context, 'two', rows).context; assert.notEqual(filled.one[0], filled.two[0]);
});

test('the order of a list: those named come first, the rest follows as it stood', () => {
  assert.deepEqual(after({ list_order: { 'board/cards': ['c2'] } }).context.board.cards.map((c) => c.id), ['c2', 'c1']);
  assert.deepEqual(after({ set: { 'board/cards/c3': {} }, list_order: { 'board/cards': ['c3', 'c1'] } }).context.board.cards.map((c) => c.id), ['c3', 'c1', 'c2']);
  const nested = change({ groups: [{ id: 'a', cards: [{ id: '1' }, { id: '2' }] }, { id: 'b' }] }, {}, { list_order: { groups: ['b'], 'groups/a/cards': ['2'] } });
  assert.deepEqual([nested.problems, nested.context], [[], { groups: [{ id: 'b' }, { id: 'a', cards: [{ id: '2' }, { id: '1' }] }] }], 'a list and one in it');
});

test('a key with "/" in it may stand in the data, and what is in it has no path', () => {
  const { context } = after({ set: { files: { 'src/a.js': [{ id: 'l1' }], b: [{ id: 'l2' }] } } });
  assert.equal(pathsIn(context).get(context.files['src/a.js'][0]), undefined); assert.equal(pathsIn(context).get(context.files.b[0]), 'files/b/l2');
});

describe('a refusal names the path, and what there is', () => {
  for (const [what, asked, ...says] of [
    ['a field of the wrong shape', { set: [], remove: {}, list_order: 1, sources: 'x' }, 'set: "set" must be an object: context path → value.', 'remove: "remove" must be a list of context paths.', 'list_order: "list_order" must be an object: path of a list → ids.', 'sources: "sources" must be an object: context path → {"file": …}.'],
    ['no path', { set: { 'a//b': 1 } }, 'a//b: This is not a path: write keys and ids with "/" between them, such as "board/cards/c12".'],
    ['the whole', { set: { '.': 1 }, remove: ['/'] }, '/: This is the whole context: name a piece of it.', '.: This is the whole context: name a piece of it.'],
    ['a name at the top', { set: { '-x': 1 } }, '-x: A name at the top of the context starts with a letter, digit or _ and holds only letters, digits and . _ : -'],
    ["a name of Code Surface's, in every field", { set: { '$ask/questions': [] }, remove: ['/$answer'], sources: { $x: { file: { path: '/a.json' } } }, list_order: { '$ask/questions': [] } }, '/$answer: Names that start with "$" are written by Code Surface. "$ask" holds your latest AskUserQuestion: bind an item to it.', '$x: Names that start with "$" are written by Code Surface. "$ask" holds your latest AskUserQuestion: bind an item to it.', '$ask/questions: Names that start with "$" are written by Code Surface. "$ask" holds your latest AskUserQuestion: bind an item to it.', '$ask/questions: Names that start with "$" are written by Code Surface. "$ask" holds your latest AskUserQuestion: bind an item to it.'],
    ['a step missing at the top', { set: { 'bord/note': 1 } }, 'bord/note: There is no "bord" in the context. It has "board", "points", "empty".'],
    ['a step missing in an object', { set: { 'board/crds/c1': {} } }, 'board/crds/c1: There is no "crds" in "board". It has "lanes", "cards", "note", "none".'],
    ['a step missing in a list', { set: { 'board/cards/c99/lane': 'x' } }, 'board/cards/c99/lane: There is no entry "c99" in "board/cards". It has "c1", "c2". To add it, set "board/cards/c99" to the whole entry.'],
    ['a step into a plain value', { set: { 'board/note/x': 1, 'board/none/x': 1 } }, 'board/note/x: "board/note" is a text, so there is nothing in it to name.', 'board/none/x: "board/none" is null, so there is nothing in it to name.'],
    ['a list without ids', { set: { 'points/0': [5, 6] } }, 'points/0: The entries of "points" have no ids, so one of them cannot be named. Set the whole list.'],
    ['a bad new id', { set: { 'board/cards/c 3': {} } }, 'board/cards/c 3: An id is letters, digits and . _ : -'],
    ['an entry that is no object', { set: { 'board/cards/c3': 'x' } }, 'board/cards/c3: An entry of a list must be an object.'],
    ['another id in the value', { set: { 'board/cards/c3': { id: 'c13' }, 'board/cards/c1/id': 'c9' } }, 'board/cards/c3: The entry has the id "c13". Leave "id" out, or use it in the path.', 'board/cards/c1/id: The entry has the id "c9". Leave "id" out, or use it in the path.'],
    ['an id twice', { set: { x: { rows: [{ id: 'a' }, { id: 'a' }] } } }, 'x: The id "a" is used twice in one list. Every id must be unique.'],
    ['two paths in one another', { set: { board: {}, 'board/lanes': [] } }, 'board/lanes: "board" and "board/lanes" lie in one another: send one of them.'],
    ['nothing to remove', { remove: ['board/cards/c9'] }, 'board/cards/c9: There is nothing at this path.'],
    ['the id of an entry', { remove: ['board/cards/c1/id'] }, 'board/cards/c1/id: An entry of a list keeps its "id".'],
    ['the order of no list', { list_order: { board: ['a'] } }, 'board: This is not a list.'],
    ['an order with unknown or double ids', { list_order: { 'board/cards': ['c9'], 'board/lanes': ['todo', 'todo'] } }, 'board/cards: There is no entry "c9" in it.', 'board/lanes: It names "todo" twice.'],
    ['a source of the wrong form', { sources: { x: { path: 'a' }, y: { file: { path: 'a' } }, z: { file: { worktree: 'w', path: '/a' } } } }, 'x: A source is {"file": {"project", "worktree"?, "path", "list"?}}.', 'y: "file" needs a "project", or an absolute path.', 'z: "file" names a worktree but no project.'],
    ['two sources in one another', { sources: { a: file('a.json'), 'a/b': file('b.json') } }, 'a/b: "a" and "a/b" lie in one another: send one of them.'],
  ]) test(what, () => assert.deepEqual(refused(asked), says));
  test('at most ten names', () => assert.match(change({ o: Object.fromEntries([...'abcdefghijkl'].map((k) => [k, 1])) }, {}, { set: { 'o/x/y': 1 } }).problems[0].message, /"i", "j", …\.$/));
});

describe('a piece that a file fills', () => {
  const sources = { risks: file('risks.json'), 'board/cards': file('cards.json') }; const RISKS = '"risks" is filled from risks.json in work. Change the file, or name "risks" in "remove" and set all of it.';
  const CARDS = 'This would overwrite "board/cards", which is filled from cards.json in work. Set the pieces beside it, or name "board/cards" in "remove".';
  test('is not set or ordered at it, in it or around it, nor filled twice', () => {
    assert.deepEqual(refused({ set: { risks: [], 'board/cards/c1/lane': 'x' } }, sources), [`risks: ${RISKS}`, `board/cards/c1/lane: ${RISKS.replaceAll('"risks"', '"board/cards"').replace('risks.json', 'cards.json')}`]);
    assert.deepEqual(refused({ set: { board: {} } }, sources), [`board: ${CARDS}`]);
    assert.match(refused({ list_order: { 'board/cards': ['c2'] } }, sources)[0], /is filled from cards\.json/); assert.match(refused({ remove: ['board/cards/c1'] }, sources)[0], /is filled from cards\.json/);
    assert.deepEqual(refused({ sources: { board: file('b.json') } }, sources), ['board: "board/cards" and "board" would both be filled from files. One piece has one source.']);
  });
  test('is ended by removing its path, or what is around it; removed and set in one call, it is the agent\'s', () => {
    const ended = after({ remove: ['board/cards'], set: { 'board/cards': [] } }, sources); assert.deepEqual([ended.context.board.cards, Object.keys(ended.sources)], [[], ['risks']]);
    assert.deepEqual(Object.keys(after({ remove: ['board', 'risks'] }, sources).sources), [], 'also one that was never read');
  });
  test('what is around it is set together with it', () => {
    const { context, sources: now } = after({ set: { board: { lanes: [] } }, sources: { 'board/cards': file('cards.json') } }, { 'board/cards': { ...file('cards.json'), hash: 'h1' } }, () => ({ value: [{ id: 'f' }], hash: 'h2' }));
    assert.deepEqual([context.board, now['board/cards'].hash], [{ lanes: [], cards: [{ id: 'f' }] }, 'h2']);
  });
  test('keeps what it held when the same file is named again and cannot be read, and is empty with another file', () => {
    const had = { 'board/cards': { ...file('cards.json'), hash: 'h' } };
    assert.deepEqual([after({ sources: { 'board/cards': file('cards.json') } }, had).context.board.cards.length, after({ sources: { 'board/cards': file('cards.json') } }, had).sources['board/cards'].hash], [2, 'h']);
    const other = after({ sources: { 'board/cards': file('other.json') } }, had); assert.deepEqual([other.context.board.cards, other.sources], [undefined, { 'board/cards': file('other.json') }]);
    assert.equal(after({ set: { board: {} }, sources: { 'board/cards': file('cards.json') } }, had).sources['board/cards'].hash, undefined, 'what was overwritten is read again');
  });
  test('may be one entry of a list, which must be an object', () => {
    const fill = (value) => change(tree(), {}, { sources: { 'board/cards/c1': file('c.json'), 'board/cards/c7': file('c.json') } }, () => ({ value, hash: 'h' }));
    assert.deepEqual(fill({ n: 1 }).context.board.cards, [{ id: 'c1', n: 1 }, { id: 'c2', lane: 'todo' }, { id: 'c7', n: 1 }]); assert.equal(fill([1]).problems[0].message, 'An entry of a list must be an object.');
  });
});

test('the time of a piece is that of the newest write at, in or around it; losing or moving an entry is of the list, not of the others', () => {
  const w1 = stamp({}, after({ set: { board: {}, x: 1 } }).touched, 1); const time = (w, ...paths) => timesIn(w)(paths);
  assert.deepEqual([time(w1, 'board/cards/c1'), time(w1, 'points'), time(w1, 'points', 'x')], [1, 0, 1]);
  const w2 = stamp(w1, after({ set: { 'board/cards/c1/lane': 'x' } }).touched, 2); assert.deepEqual(['board/cards/c1', 'board/cards/c1/lane', 'board/cards/c1/owner', 'board/cards', 'board', 'board/cards/c2'].map((p) => time(w2, p)), [2, 2, 1, 2, 2, 1]);
  const w3 = stamp(w2, after({ remove: ['board/cards/c2'] }).touched, 3); assert.deepEqual(['board/cards', 'board/cards/c1'].map((p) => time(w3, p)), [3, 2]);
  const w4 = stamp(w3, after({ list_order: { 'board/cards': ['c2'] } }).touched, 4); assert.deepEqual(['board/cards', 'board/cards/c1'].map((p) => time(w4, p)), [4, 2]);
  const w5 = stamp(w4, after({ remove: ['board/cards/c1/owner'] }).touched, 5); assert.equal(time(w5, 'board/cards/c1/owner'), 5, 'a key that has gone was written');
  assert.deepEqual(stamp(w5, after({ set: { board: {} } }).touched, 6), { board: 6, x: 1 }, 'a write makes the times in it void');
});

test('the outline names the pieces, what they hold and where that comes from, without the data', () => {
  assert.deepEqual(outline({ board: { cards: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, text: 'secret' })), points: [1] }, note: 'secret' }, { 'board/cards/c1': file('c.json'), later: file('later.json') }), [
    { path: 'board', holds: '2 keys: cards, points', source: '' }, { path: 'board/cards', holds: '12 entries: c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, …', source: '' }, { path: 'board/points', holds: '1 entry without ids', source: '' },
    { path: 'note', holds: 'a text', source: '' }, { path: 'board/cards/c1', holds: '2 keys: id, text', source: 'c.json in work' }, { path: 'later', holds: 'nothing yet', source: 'later.json in work' }]);
});
