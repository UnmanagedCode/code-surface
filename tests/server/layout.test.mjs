// Rule: a node of the layout and the context make one item, `{kind, title, data}`; what is not there yet waits, alone; and what cannot be bound is refused with what to write.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nodeProblems, resolve, wayOut } from '../../src/layout.js';

const context = {
  board: { lanes: [{ id: 'todo', label: 'To do' }], cards: [{ id: 'c1', title: 'Login', lane: 'todo', owner: 'Ann' }, { id: 'c2', title: 'Export', lane: 'todo' }] },
  risks: [{ id: 'r1', name: 'Lock-in' }], people: [{ id: 'ann', name: 'Ann' }], note: 'some words', name: 'Work',
  review: { name: 'The review', summary: { text: 'Fine.' }, findings: [{ id: 'f1', name: 'One', text: 'a' }, { id: 'f2', name: 'Two', text: 'b' }], extras: [{ id: 'x', kind: 'text', title: 'Own', data: { text: 'c' } }], rows: [{ id: 'q' }] },
  report: { kind: 'text', title: 'Report', data: { text: 'd' } },
};
const make = (node, more = {}) => { assert.deepEqual(nodeProblems('i', node), []); return resolve('i', node, { context, sources: {}, ...more }); };
const item = (node, more) => { const r = make(node, more); assert.deepEqual(r.problems, []); return r.item; };

test('one path gives the data, an object gives its keys, settings are added, and a title can be bound', () => {
  assert.deepEqual(item({ kind: 'board', title: 'Work', bind: 'board' }), { kind: 'board', title: 'Work', data: context.board });
  assert.deepEqual(item({ kind: 'table', bind: { rows: 'risks' }, settings: { tick: true } }), { kind: 'table', data: { rows: context.risks, tick: true } });
  assert.deepEqual(item({ kind: 'text', title: { bind: 'name' }, bind: { text: 'note' } }), { kind: 'text', title: 'Work', data: { text: 'some words' } });
  assert.deepEqual(item({ kind: 'text', title: { bind: 'nothing' }, bind: { text: 'note' } }), { kind: 'text', data: { text: 'some words' } });
  assert.deepEqual([item({ kind: 'message-bar' }), item({ bind: 'report' })], [{ kind: 'message-bar', data: {} }, context.report]);
});

test('parts: paths go from the piece around them, `each` gives one part for every entry, and "/" starts at the root', () => {
  const { data } = item({ kind: 'page', bind: 'review', parts: [
    { id: 'sum', kind: 'text', bind: 'summary' }, { each: 'findings', kind: 'finding', title: { bind: 'name' } }, { each: 'extras' }, { id: 'who', kind: 'table', bind: { rows: '/people' } },
    { id: 'in', kind: 'page', bind: 'summary', parts: [{ id: 'deep', kind: 'x', bind: { v: 'text' } }] }, { each: 'rows', kind: 'x', bind: { record: '.' } }] });
  assert.deepEqual(data, { name: 'The review', parts: [
    { id: 'sum', kind: 'text', data: { text: 'Fine.' } }, { id: 'f1', kind: 'finding', title: 'One', data: { text: 'a' } }, { id: 'f2', kind: 'finding', title: 'Two', data: { text: 'b' } },
    { id: 'x', kind: 'text', title: 'Own', data: { text: 'c' } }, { id: 'who', kind: 'table', data: { rows: context.people } },
    { id: 'in', kind: 'page', data: { parts: [{ id: 'deep', kind: 'x', data: { v: 'Fine.' } }] } }, { id: 'q', kind: 'x', data: { record: { id: 'q' } } }] }, 'a key that a part names in one step is not in the data of the item, and the id of an entry is its address');
});

test('a key that the title names is not in the data either; with an object as `bind` nothing is left out, and the parts have the scope around', () => {
  assert.deepEqual(Object.keys(item({ kind: 'own', title: { bind: 'name' }, bind: 'review' }).data), ['summary', 'findings', 'extras', 'rows']);
  const node = { kind: 'plan', bind: { items: 'review/findings' }, parts: [{ id: 'p', kind: 'table', bind: { rows: 'risks' } }] };
  assert.deepEqual(item(node).data, { items: context.review.findings, parts: [{ id: 'p', kind: 'table', data: { rows: context.risks } }] });
  const each = { each: 'review/findings', kind: 'plan', bind: { summary: 'text' }, parts: [{ id: 'p', kind: 'text', bind: { text: 'name' } }] };
  assert.deepEqual(item({ kind: 'page', parts: [each] }).data.parts[0].data, { summary: 'a', parts: [{ id: 'p', kind: 'text', data: { text: 'One' } }] }, 'in a node with `each` the scope is the entry either way');
});

describe('a list with only some keys of each entry', () => {
  test('keeps the id, can give a key another name, leaves out what an entry does not have, and may hold another such list', () => {
    assert.deepEqual(item({ kind: 'board', bind: { lanes: 'board/lanes', cards: { each: 'board/cards', bind: { title: 'title', state: 'lane', who: 'owner' } } } }).data,
      { lanes: context.board.lanes, cards: [{ id: 'c1', title: 'Login', state: 'todo', who: 'Ann' }, { id: 'c2', title: 'Export', state: 'todo' }] });
    const groups = { g: [{ id: 'one', extra: 1, cards: [{ id: 'a', t: 'A', extra: 2 }] }, { id: 'two' }] };
    assert.deepEqual(item({ kind: 'x', bind: { groups: { each: 'g', bind: { cards: { each: 'cards', bind: { t: 't' } } } } } }, { context: groups }).data, { groups: [{ id: 'one', cards: [{ id: 'a', t: 'A' }] }, { id: 'two' }] });
  });
  test('shows only the paths of its keys, there or not, while the item around it shows the list', () => {
    const r = make({ kind: 'board', bind: { cards: { each: 'board/cards', bind: { title: 'title', who: 'owner' } } } });
    assert.deepEqual(r.item.data.cards.map((c) => r.made.get(c)), [['board/cards/c1/title', 'board/cards/c1/owner'], ['board/cards/c2/title', 'board/cards/c2/owner']]); assert.ok(r.binds.includes('board/cards'));
  });
});

describe('what is not there yet', () => {
  const sources = { later: { file: { path: '/later.json' } } };
  test('waits: the whole item, for content or for a file', () => {
    for (const [node, waiting] of [[{ kind: 'board', bind: 'nope' }, 'content'], [{ kind: 'x', bind: { a: 'note', b: 'nope' } }, 'content'], [{ kind: 'board', bind: 'later' }, 'file'], [{ bind: 'later/deep' }, 'file'], [{ kind: 'x', bind: { a: 'later', b: 'nope' } }, 'content']]) {
      const r = make(node, { sources }); assert.deepEqual([r.waiting, r.item.data, r.waits.map(({ at, kind }) => ({ at, kind })), r.problems], [waiting, {}, [{ at: 'i', kind: node.kind }], []]);
    }
  });
  test('waits as a part of its own, also a whole list of parts, and the rest is there', () => {
    const r = make({ kind: 'page', parts: [{ id: 'a', kind: 'text', title: 'A', bind: 'later' }, { each: 'review/none', kind: 'text' }, { id: 'c', kind: 'text', bind: { text: 'note' } }] }, { sources });
    assert.deepEqual(r.item.data.parts, [{ id: 'a', title: 'A', kind: 'waiting', data: { for: 'file' } }, { id: 'none', kind: 'waiting', data: { for: 'content', list: true } }, { id: 'c', kind: 'text', data: { text: 'some words' } }]); assert.equal(r.waiting, null);
    assert.deepEqual(r.waits.map(({ at, kind }) => ({ at, kind })), [{ at: 'i/a', kind: 'text' }, { at: 'i/none', kind: 'text' }]); assert.ok(r.binds.includes('review/none'));
  });
  const cards = { each: 'board/cards', bind: { title: 'title', who: 'owner' } };
  for (const [what, node, path, waiting] of [
    ['a key of the object that one path binds', { kind: 'x', bind: 'review' }, 'review/more', 'file'], ['the data of a piece with its own kind', { bind: 'report' }, 'report/data/more', 'file'],
    ['a key that a part takes', { kind: 'page', bind: 'review', parts: [{ id: 'm', kind: 'x', bind: 'more' }] }, 'review/more', null], ['something deeper in', { kind: 'x', bind: 'review' }, 'review/summary/more', null],
    ['a key of an entry bound whole', { kind: 'board', bind: 'board' }, 'board/cards/c2/owner', null], ['a key of an entry, with only some keys', { kind: 'board', bind: { cards } }, 'board/cards/c2/owner', null],
    ['something in a piece that a key binds', { kind: 'x', bind: { s: 'review/summary' } }, 'review/summary/more', null], ['a whole entry', { kind: 'board', bind: 'board' }, 'board/cards/c3', null],
  ]) test(`${what}: ${waiting ? 'waits' : 'does not wait'} for its file`, () => { const r = make(node, { sources: { [path]: sources.later } }); assert.equal(r.waiting, waiting); assert.ok(r.shows(path)); });
  test('a list that a file has filled does not wait for what an entry of it lacks, nor does a path in such a file count as a file to come', () => {
    const filled = { sources: { 'board/cards': sources.later } }; const r = make({ kind: 'board', bind: { cards } }, filled); assert.deepEqual([r.waiting, r.item.data.cards[1]], [null, { id: 'c2', title: 'Export' }]);
    assert.equal(make({ kind: 'x', bind: { who: 'board/cards/c2/owner' } }, filled).waiting, 'content');
  });
  test('shows a path only if its data would hold it', () => {
    const r = make({ kind: 'board', bind: { lanes: 'board/lanes', cards: { each: 'board/cards', bind: { title: 'title' } } } });
    assert.deepEqual(['board', 'board/cards', 'board/cards/c2', 'board/cards/c9', 'board/cards/c2/title', 'board/lanes/todo/label', 'board/cards/c2/owner', 'risks'].map(r.shows), [true, true, true, true, true, true, false, false]);
  });
});

test('data that a file holds as a whole is read leniently, also in a part; one key of it is not', () => {
  const sources = { board: { file: { path: '/b' } } };
  assert.deepEqual([{ kind: 'board', bind: 'board' }, { kind: 'page', parts: [{ id: 'p', kind: 'board', bind: 'board' }] }, { kind: 'x', bind: { cards: 'board/cards' } }, { kind: 'x', bind: 'review' }].map((n) => make(n, { sources }).lenient), [true, true, false, false]);
  const wide = { r: { kind: 'text', version: 1, data: { text: 'x' } } }; assert.deepEqual(item({ bind: 'r' }, { context: wide, sources: { r: { file: { path: '/r' } } } }), { kind: 'text', data: { text: 'x' } });
  assert.match(resolve('i', { bind: 'r' }, { context: wide, sources: {} }).problems[0].message, /^"r" has the field "version"\. Without a kind in the layout it holds "kind", "title" and "data"\.$/);
});

describe('the form of a node is refused with what to write', () => {
  const FORM = /^i: "bind" must be a path, or an object: key of the data → path, or → \{"each"/;
  for (const [what, node, says] of [
    ['no object', 'x', /^i: A layout must be an object like/], ['a field it does not have', { kind: 'text', data: {}, needs_you: true }, /^i: A layout has no field "data", "needs_you"\. .*Data goes into the context with "set"/],
    ['a kind that is no name', { kind: 'Text' }, /^i: "kind" must name a component/], ['no kind and no path', { bind: { a: 'b' } }, /^i: Without "kind", "bind" must be one path/], ['no kind and nothing', {}, /^i: Without "kind", "bind" must be one path/],
    ['no kind and more', { bind: 'a', settings: {}, title: 'x' }, /^i: Without "kind", what is bound has its own title and data: leave out "title", "settings"\./], ['a title', { kind: 'x', title: { bind: 1 } }, /^i: "title" must be words, or \{"bind": path\}/],
    ['a path', { kind: 'x', bind: 'a//b' }, FORM], ['a bind in a bind', { kind: 'x', bind: { a: { b: 'c' } } }, FORM], ['a list with one path', { kind: 'x', bind: { a: { each: 'b', bind: 'c' } } }, FORM],
    ['settings', { kind: 'x', settings: [] }, /^i: "settings" must be an object/], ['parts', { kind: 'x', parts: {} }, /^i: "parts" must be a list/],
    ['a part without address', { kind: 'x', parts: [{ id: 'a', kind: 'x' }, { kind: 'x' }] }, /^i: Entry 2 of "parts" needs either an "id".*or "each"/], ['a part with both', { kind: 'x', parts: [{ id: 'a', each: 'b', kind: 'x' }] }, /^i: Entry 1 of "parts" needs either/],
    ['something in a part', { kind: 'x', parts: [{ id: 'a', kind: 'x', parts: [{ each: 'b/c', kind: 'x', files: {} }] }] }, /^i\/a\/c: A layout has no field "files"/],
  ]) test(what, () => { const all = nodeProblems('i', node); assert.equal(all.length, 1); assert.match(`${all[0].at}: ${all[0].message}`, says); });
});

describe('what cannot be bound is refused with what to write', () => {
  for (const [what, node, says] of [
    ['a text as data', { kind: 'text', bind: 'note' }, 'i: "note" holds a text, and "data" must be an object. Bind a key to it: "bind": {"text": "note"}.'], ['a list as data', { kind: 'table', bind: 'risks' }, 'i: "risks" holds a list, and "data" must be an object. Bind a key to it: "bind": {"<key>": "risks"}.'],
    ['a piece without a kind', { bind: 'board' }, 'i: "board" must hold {"kind", "data"}, since the layout names no kind.'], ['each of no list', { kind: 'page', parts: [{ each: 'board', kind: 'text' }] }, 'i: "board" is not a list.'],
    ['each of entries without ids', { kind: 'x', bind: { a: { each: 'plain', bind: {} } } }, 'i: Every entry of "plain" needs an "id" of letters, digits and . _ : -'], ['a title that is no text', { kind: 'message-bar', title: { bind: 'risks' } }, 'i: The title at "risks" is not a text.'],
    ['a key from two places', { kind: 'board', bind: 'board', settings: { lanes: [] } }, 'i: "lanes" is in "settings" and in "board". Keep one.'], ['a key from two places, bound by itself', { kind: 'x', bind: { a: 'note' }, settings: { a: 1 } }, 'i: "a" is in "settings" and in "bind". Keep one.'],
    ['parts from two places', { kind: 'page', bind: 'held', parts: [] }, 'i: "parts" is in the layout and in "held". Keep one.'], ['a part id twice', { kind: 'page', parts: [{ id: 'r1', kind: 'message-bar' }, { each: 'risks', kind: 'x' }] }, 'i: The id "r1" is used twice among the parts.'],
  ]) test(what, () => assert.deepEqual(resolve('i', node, { context: { ...context, plain: [{ n: 1 }], held: { parts: [] } }, sources: {} }).problems.map((p) => `${p.at}: ${p.message}`), [says]));
});

test('the way out of a field that the kind does not know is a `bind` that leaves it out, and names the paths that it moves', () => {
  const BOARD = { lanes: [{ id: 'text', label: 'text' }], cards: [{ id: 'text', title: 'text', text: 'text', lane: 'text' }] };
  /** Does what it says; the field must be gone then. */
  const out = (node, takes, at = 'i') => {
    const r = make(node); const said = wayOut(r.places.get(at), at === 'i' ? r.item.data : r.item.data.parts.find((p) => `i/${p.id}` === at).data, takes);
    return { said, bind: said && JSON.parse(/"bind": (\{.*\})\./.exec(said)[1]) };
  };
  const list = { each: 'board/cards', bind: { title: 'title', lane: 'lane' } }; const one = out({ kind: 'board', bind: 'board' }, BOARD);
  assert.deepEqual(one.bind, { lanes: 'board/lanes', cards: list }); assert.doesNotMatch(one.said, /in front/); assert.equal(wayOut(make({ kind: 'board', bind: one.bind }).places.get('i'), item({ kind: 'board', bind: one.bind }).data, BOARD), '');
  assert.deepEqual(out({ kind: 'board', bind: { lanes: 'board/lanes', cards: 'board/cards' } }, BOARD).bind, { lanes: 'board/lanes', cards: list });
  assert.deepEqual(out({ kind: 'page', parts: [{ each: 'review/findings', kind: 'x' }] }, { name: 'text' }, 'i/f1').bind, { name: 'name' });
  const parts = out({ kind: 'plan', title: { bind: 'name' }, bind: 'review', parts: [{ each: 'findings', kind: 'x' }] }, { summary: 'any', parts: 'any' });
  assert.deepEqual(parts.bind, { summary: 'review/summary' }); assert.match(parts.said, / The paths in its "title" and "parts" then need "review\/" in front\.$/);
  assert.doesNotMatch(out({ kind: 'plan', bind: 'review', parts: [{ id: 'a', kind: 'table', bind: { rows: '/people' } }] }, { summary: 'any', parts: 'any' }).said, /in front/);
  assert.equal(out({ kind: 'board', bind: { cards: 'board/cards' }, settings: { lanes: [{ id: 'a', note: 'x' }] } }, BOARD).said, '', 'the settings are the agent\'s own to correct');
});
