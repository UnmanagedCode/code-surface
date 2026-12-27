// Rules of an update: it writes pieces of the context and lays items out, all of it or nothing; what shows a written piece is drawn again,
// and a refusal says which path and which component do not go together, with a way out that works as it stands.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import { block, choice, plan, rig, settle, text, until } from '../rig.mjs';

const CARDS = [{ id: 'c11', title: 'Import', lane: 'todo' }, { id: 'c12', title: 'Export', lane: 'todo' }];
const LANES = [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }];
const TABLE = { kind: 'table', bind: { rows: 'board/cards' }, settings: { columns: [{ id: 'title', label: 'Task' }, { id: 'lane', label: 'Where' }] } };
const board = (cards = CARDS) => ({ layout: { work: { kind: 'board', bind: 'board' }, list: TABLE }, set: { board: { lanes: LANES, cards } } });
const start = async (t, more = {}) => { const r = await rig(t); await r.put(undefined, { ...board(), ...more }); return r; };
const say = (r, change) => r.tool('update_surface', change);
const stored = (r) => JSON.stringify(r.app.store.meta('demo'));

test('one piece that two items show changes in both, and only what was written counts as sent', async (t) => {
  const r = await start(t); const before = r.view();
  assert.deepEqual((await say(r, { set: { 'board/cards/c12/lane': 'done' } })).problems, []); const now = r.view();
  assert.deepEqual([now.items.work.data.cards[1].lane, now.items.list.data.rows[1].lane, now.items.work.data.cards[0]], ['done', 'done', before.items.work.data.cards[0]]);
  for (const name of ['work', 'list']) {
    assert.ok(now.sentAt[name] > before.sentAt[name] && now.sentAt[`${name}/c12`] > before.sentAt[`${name}/c12`], name);
    assert.equal(now.sentAt[`${name}/c11`], before.sentAt[`${name}/c11`], name); assert.equal(now.items[name].entries[`${name}/c11`], before.items[name].entries[`${name}/c11`], name);
  }
});

test('an entry is added, moved and taken out, with all beside it untouched', async (t) => {
  const r = await start(t); const ids = () => r.view().items.work.data.cards.map((c) => c.id);
  await say(r, { set: { 'board/cards/c13': { title: 'Print', lane: 'todo' } } }); assert.deepEqual(ids(), ['c11', 'c12', 'c13']);
  await say(r, { list_order: { 'board/cards': ['c13'] } }); assert.deepEqual(ids(), ['c13', 'c11', 'c12']);
  await say(r, { remove: ['board/cards/c11'] }); assert.deepEqual(ids(), ['c13', 'c12']);
});

describe('a refusal names the path, the component and the item, also for the second item, and leaves everything as it was', () => {
  const wrong = { set: { 'board/cards/c12/lane': 'dne' } };
  test('in a call', async (t) => {
    const r = await start(t); const before = stored(r); const v = await say(r, wrong);
    assert.match(v.error, /^Nothing was changed\. There is a problem:\n- board\/cards\/c12\/lane \(shown by board "work"\): .*"dne"/);
    assert.deepEqual(v.details.problems.map(({ at, path, kind }) => ({ at, path, kind })), [{ at: 'work', path: 'board/cards/c12/lane', kind: 'board' }]); assert.equal(stored(r), before);
  });
  test('of the second item, whose component falls over', async (t) => {
    const r = await start(t); const Gauge = 'export default ({ data }) => <b>{data.rows.map((x) => x.lane.toUpperCase())}</b>;';
    await r.put(undefined, { layout: { work: null, g: { kind: 'gauge', bind: { rows: 'board/cards' } } }, components: { Gauge } }); const before = stored(r);
    assert.match((await say(r, { set: { 'board/cards/c12/lane': 7 } })).error, /- Gauge\.tsx:1:\d+: .*toUpperCase.* \(drawing gauge "g" with board\/cards\/c12\/lane\)/); assert.equal(stored(r), before);
  });
  test('in a plan block', async (t) => {
    const r = await start(t); const before = stored(r);
    await r.cc.turn(() => r.cc.plan(block(wrong))); await until('the reminder', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], /board\/cards\/c12\/lane \(shown by board "work"\)/); assert.equal(stored(r), before);
  });
});

test('what is wrong with paths, sources and the layout is said in one refusal', async (t) => {
  const r = await start(t); const { details } = await say(r, { layout: { x: { kind: 'text', data: {} } }, set: { 'board/crds/a': 1 }, remove: ['nope'], sources: { s: { path: 'x' } }, needs_you: { q: true }, order: ['zz'] });
  assert.deepEqual(details.problems.map((p) => p.at).sort(), ['board/crds/a', 'needs_you', 'nope', 'order', 's', 'x']);
});

test('a kind that does not exist is refused, also while its data is not there', async (t) => {
  const r = await start(t);
  assert.match((await say(r, { layout: { x: { kind: 'nope', bind: 'later' } } })).error, /x: There is no component called "nope"\./);
  assert.match((await say(r, { layout: { x: { kind: 'page', parts: [{ each: 'later', kind: 'nope' }] } } })).error, /x\/later: There is no component called "nope"\./);
});

describe('a field that the kind does not know: the refusal holds a `bind` that works as it stands', () => {
  const WAY = /bind only what this one takes: "bind": (\{.*\})\./;
  const follow = async (r, name, node, more = {}) => {
    const v = await say(r, { layout: { [name]: node }, ...more }); const bind = WAY.exec(v.error); assert.ok(bind, v.error);
    assert.deepEqual((await say(r, { layout: { [name]: { ...node, bind: JSON.parse(bind[1]) } }, ...more })).problems, []); return v.error;
  };
  test('in the bound object', async (t) => {
    const r = await start(t); assert.match(await follow(r, 'n', { kind: 'text', bind: 'n' }, { set: { n: { text: 'x', owner: 'Ada' } } }), /"data" has no field "owner"/);
    assert.deepEqual(r.view().items.n.data, { text: 'x' });
  });
  test('in the entries of a list, when another component needs it', async (t) => {
    const r = await start(t, board([{ ...CARDS[0], owner: 'Ada' }, CARDS[1]].map(({ owner: _, ...c }) => c)));
    const v = await say(r, { set: { 'board/cards/c11/owner': 'Ada' } }); assert.match(v.error, /board\/cards\/c11\/owner \(shown by board "work"\): .*no field "owner"/);
    const bind = JSON.parse(WAY.exec(v.error)[1]);
    assert.deepEqual((await say(r, { layout: { work: { kind: 'board', bind } }, set: { 'board/cards/c11/owner': 'Ada' } })).problems, []);
    assert.deepEqual([r.view().items.work.data.cards, r.view().items.list.data.rows[0].owner], [CARDS, 'Ada']);
  });
  test('in a container, whose parts then need the prefix that the refusal names', async (t) => {
    const r = await start(t); const steps = [{ id: 's1', title: 'One' }]; const part = (at) => [{ id: 'risks', kind: 'table', bind: { rows: at }, settings: { columns: [{ id: 'name', label: 'Risk' }] } }];
    const set = { review: { items: steps, owner: 'Ada', risks: [{ id: 'a', name: 'Loss' }] } }; const v = await say(r, { layout: { review: { kind: 'plan', bind: 'review', parts: part('risks') } }, set });
    assert.match(v.error, /no field "owner".* The paths in its "parts" then need "review\/" in front\./);
    assert.deepEqual((await say(r, { layout: { review: { kind: 'plan', bind: JSON.parse(WAY.exec(v.error)[1]), parts: part('review/risks') } }, set })).problems, []);
    assert.deepEqual(r.view().items.review.data.parts[0].data.rows, set.review.risks);
  });
});

test('what nothing shows is a problem that stops nothing; what has no data yet is waiting, and is no problem', async (t) => {
  const r = await start(t); const v = await say(r, { layout: { x: { kind: 'text', bind: 'later' }, p: { kind: 'page', parts: [{ id: 'in', kind: 'text', bind: { text: 'deep/words' } }] } }, set: { aside: 1 } });
  assert.deepEqual([v.problems, v.no_data], [['aside: Nothing on the surface shows this.'], ['x (text)', 'p/in (text)']]);
  assert.deepEqual([r.view().items.x.waiting, r.view().items.p.data.parts], ['content', [{ id: 'in', kind: 'waiting', data: { for: 'content' } }]]);
  assert.deepEqual((await r.tool('read_surface')).no_data, v.no_data);
  const w = await say(r, { set: { later: { text: 'here' }, deep: { words: 'too' } } }); assert.deepEqual([w.problems, w.no_data, r.view().items.x.data.text], [[], [], 'here']);
});

test('a block that sets one step makes the whole plan one to approve, and so does the same content sent again', async (t) => {
  const r = await rig(t); const { data, ...node } = plan(); await r.put(undefined, { layout: { p: { ...node, bind: 'plan' } }, set: { plan: data } }); assert.deepEqual(r.view().plans, {});
  let last; const present = async (set) => { await r.cc.turn(() => { last = r.cc.plan(`Steps${block({ set })}`); }); await settle(); return r.view().plans.p; };
  for (const title of ['Another step', 'Another step']) { const p = await present({ 'plan/items/two/title': title }); assert.deepEqual([p?.problem, p?.toolUseId], [null, last]); }
  assert.equal((await r.submit({ plan: { item: 'p', toolUseId: last, action: 'approve' } })).ok, true);
});

test('a mark stands through `set`, is asked again by a new one, and ends with false or with its entry', async (t) => {
  const r = await start(t, { needs_you: { work: ['c11', 'c12'] } }); const needs = () => r.view().needs; assert.deepEqual(needs(), ['work/c11', 'work/c12']);
  const answer = () => r.submit({ comments: [{ ref: 'work/c12', label: 'Export', text: 'ok', ...r.words('work/c12') }] });
  await answer(); assert.deepEqual(needs(), ['work/c11']);
  await say(r, { set: { 'board/cards/c12/lane': 'done' } }); assert.deepEqual(needs(), ['work/c11'], 'writing does not ask');
  await say(r, { needs_you: { work: ['c11', 'c12'] } }); assert.deepEqual(needs(), ['work/c11', 'work/c12']);
  await say(r, { remove: ['board/cards/c11'] }); assert.deepEqual([needs(), r.app.store.record('demo', 'work').needs_you], [['work/c12'], ['c12']]);
  await say(r, { needs_you: { work: false } }); assert.deepEqual(needs(), []);
});

test('an item that is taken away leaves its data, for another to show', async (t) => {
  const r = await start(t, { set: { ...board().set, q: choice().data, n: text('x').data } }); await say(r, { layout: { work: null } });
  assert.deepEqual(Object.keys(r.view().items), ['list']); assert.equal(r.view().items.list.data.rows.length, 2);
});

// Rule: what the user entered at an address is about the piece that stood there. Once the layout puts another piece at it, nothing of it holds for that.
describe('an item bound to another piece whose entries have the same ids', () => {
  const two = { s1: board().set.board, s2: { lanes: LANES, cards: [{ id: 'c11', title: 'Another', lane: 'todo' }] } };
  const move = (r) => r.submit({ fields: [{ ref: 'work/c11', key: 'work/c11', label: 'Import', value: 'Done', start: 'To do', ...r.words('work/c11') }] });
  const unwritten = async (r) => (await say(r, { no_change: true })).unwritten.map((u) => u.path);
  const work = (more) => ({ work: { kind: 'board', bind: 's1', ...more } });
  test('counts as written there: a sent value is no longer one of it', async (t) => {
    const r = await start(t, { layout: work(), set: two }); await move(r); assert.deepEqual(await unwritten(r), ['s1/cards/c11']); const was = r.view().sentAt['work/c11'];
    await say(r, { layout: work({ title: 'New title' }) }); assert.deepEqual([await unwritten(r), r.view().sentAt['work/c11']], [['s1/cards/c11'], was], 'a new title is no other binding');
    await say(r, { layout: work({ bind: 's2' }) }); assert.ok(r.view().sentAt['work/c11'] > was); assert.deepEqual(await unwritten(r), []);
  });
  test('so does the item taken away and laid out again; a part beside the others leaves theirs, and one that goes does not', async (t) => {
    const page = (...parts) => ({ p: { kind: 'page', parts } }); const one = { id: 'b', kind: 'board', bind: 's1' }; const more = { id: 'n', kind: 'text', bind: { text: 'words' } };
    const r = await start(t, { layout: page(one), set: { ...two, words: 'x' } }); const time = () => r.view().sentAt['p/b/c11']; const first = time();
    await say(r, { layout: page(more, one) }); assert.equal(time(), first); await say(r, { layout: page(one) }); assert.ok(time() > first);
    const second = time(); await say(r, { layout: { p: null } }); await say(r, { layout: page(one) }); assert.ok(time() > second);
  });
  test('words begun on the one piece settle no mark on the other', async (t) => {
    const rows = (name) => [{ id: 'a', name }]; const table = (bind) => ({ x: { kind: 'table', bind: { rows: bind }, settings: { columns: [{ id: 'name', label: 'N' }] } } });
    const r = await start(t, { layout: table('old'), set: { old: rows('Old one'), new: rows('New one') }, needs_you: { x: ['a'] } }); const words = { ref: 'x/a', label: 'Old one', text: 'hm', ...r.words('x/a') };
    await say(r, { layout: table('new') }); await r.submit({ comments: [words] }); assert.deepEqual(r.view().needs, ['x/a']);
    await r.submit({ comments: [{ ref: 'x/a', label: 'New one', text: 'ok', ...r.words('x/a') }] }); assert.deepEqual(r.view().needs, []);
  });
});

// Rule: a mark lives as long as its entry is there or a file can bring that very entry.
test('a mark ends with its entry when files fill only something else in the item, and stays when one can bring it back', async (t) => {
  const r = await rig(t); const rows = [{ id: 'lock', name: 'Lock' }, { id: 'loss', name: 'Loss' }]; const columns = r.file('columns.json', [{ id: 'name', label: 'Name' }]); const own = 'export default ({ data }) => <b>{data.rows.length}</b>;';
  for (const [name, node] of [['t', { kind: 'table' }], ['o', { kind: 'own' }]]) {
    const set = { [name]: { rows } }; const sources = { [`${name}/columns`]: columns };
    await r.put(undefined, { layout: { [name]: { ...node, bind: name } }, set, sources, needs_you: { [name]: ['lock'] }, ...(name === 'o' ? { components: { Own: own } } : {}) }); assert.deepEqual(r.view().needs, [`${name}/lock`]);
    await say(r, { remove: [`${name}/rows/lock`] }); assert.deepEqual(r.view().needs, [], name);
    await say(r, { set: { [`${name}/rows/lock`]: { name: 'Lock' } }, sources: { [`${name}/rows/loss`]: r.file('loss.json', { name: 'From a file' }) }, needs_you: { [name]: ['lock'] } }); await say(r, { remove: [`${name}/rows/lock`] }); assert.deepEqual(r.view().needs, [], `${name}, another entry from a file`);
  }
  assert.match((await say(r, { needs_you: { t: ['lock'] } })).error, /"needs_you" names "lock"/);
  const f = r.file('rows.json', rows); await say(r, { remove: ['t/rows'], sources: { 't/rows': f }, needs_you: { t: ['lock'] } }); assert.deepEqual(r.view().needs, ['t/lock']);
  fs.writeFileSync(f.file.path, JSON.stringify(rows.slice(1))); await until('the file', () => r.view().items.t.data.rows.length === 1); assert.deepEqual(r.view().needs, ['t/lock']);
});

describe('a file that is not there yet inside a piece that one path binds', () => {
  const later = (r, name) => { const f = r.file(name, ''); fs.rmSync(f.file.path); return f; };
  test('makes the item wait, and only that; it is no problem, and the answer names the item and the file', async (t) => {
    const r = await start(t); const f = later(r, 'cards.json'); const v = await say(r, { layout: { b: { kind: 'board', bind: 'b' } }, set: { b: { lanes: LANES } }, sources: { 'b/cards': f } });
    assert.deepEqual([v.error, v.problems, v.no_data, r.view().items.b.waiting], [undefined, [], [`b (board), from ${f.file.path}`], 'file']);
    assert.match((await r.tool('read_surface', {}, { format: 'text' })).text, /^Without data yet: b \(board\), from .*cards\.json$/m);
    fs.writeFileSync(f.file.path, JSON.stringify(CARDS)); await until('the cards', () => r.view().items.b.data.cards?.length === 2); assert.deepEqual((await say(r, { no_change: true })).no_data, []);
  });
  test('in a list it leaves the item as it is, as an entry or as a key of one, and the answer names both', async (t) => {
    const r = await start(t); const f = later(r, 'text.json'); const g = later(r, 'c13.json');
    const v = await say(r, { sources: { 'board/cards/c13': g } }); assert.deepEqual([r.view().items.work.data.cards.length, v.no_data], [2, ['work (board)', 'list (table)'].map((x) => `${x}: board/cards/c13, from ${g.file.path}`)]);
    const w = await say(r, { sources: { 'board/cards/c11/text': f } }); assert.deepEqual([w.error, r.view().items.work.waiting, r.view().items.work.data.cards.length], [undefined, undefined, 2]); assert.ok(w.no_data.includes(`work (board): board/cards/c11/text, from ${f.file.path}`));
  });
  test('and the part that would show it is named, not what is around it', async (t) => {
    const r = await start(t); const f = later(r, 'text.json'); const v = await say(r, { layout: { p: { kind: 'page', parts: [{ id: 'in', kind: 'board', bind: 'own' }] } }, set: { own: { lanes: LANES, cards: CARDS } }, sources: { 'own/cards/c11/text': f } }); assert.deepEqual(v.no_data, [`p/in (board): own/cards/c11/text, from ${f.file.path}`]);
  });
  test('that nothing shows is said to be so, and no item is named for it', async (t) => {
    const r = await start(t); const f = later(r, 'owner.json'); const some = { b: { kind: 'board', bind: { lanes: 'own/lanes', cards: { each: 'own/cards', bind: { title: 'title', lane: 'lane' } } } } };
    const v = await say(r, { layout: some, set: { own: { lanes: LANES, cards: CARDS } }, sources: { 'own/cards/c11/owner': f } }); assert.deepEqual([v.no_data, v.problems], [[], ['own/cards/c11/owner: Nothing on the surface shows this.']]);
  });
  test('without which the component cannot be drawn is named in the refusal', async (t) => {
    const r = await start(t); const f = later(r, 'title.json'); const before = stored(r); const v = await say(r, { set: { 'board/cards': [CARDS[0], { id: 'c12', lane: 'todo' }] }, sources: { 'board/cards/c12/title': f } });
    assert.match(v.error, /\(shown by board "work"\): .* Not there yet: "board\/cards\/c12\/title", from .*title\.json\./); assert.equal(stored(r), before);
  });
  test('that has filled a list: an entry without a key that is bound is shown without it', async (t) => {
    const r = await start(t); const v = await say(r, { layout: { b: { kind: 'board', bind: { lanes: 'board/lanes', cards: { each: 'filed', bind: { title: 'title', lane: 'lane', text: 'text' } } } } }, sources: { filed: r.file('cards.json', [{ ...CARDS[0], text: 'Words' }, CARDS[1]]) } });
    assert.deepEqual([v.error, v.no_data, r.view().items.b.waiting, r.view().items.b.data.cards.map((c) => c.text)], [undefined, [], undefined, ['Words', undefined]]);
  });
  test('in a key that a part shows: only the part waits', async (t) => {
    const r = await start(t); await say(r, { layout: { p: { kind: 'page', bind: 'p', parts: [{ id: 'in', kind: 'text', bind: 'sum' }] } }, set: { p: { intro: 'Here' } }, sources: { 'p/sum': later(r, 'sum.json') } });
    assert.deepEqual([r.view().items.p.waiting, r.view().items.p.data.intro, r.view().items.p.data.parts[0].kind], [undefined, 'Here', 'waiting']);
  });
});

test('a refusal names every path of the call that the component shows, taken out and put in order too, and none that it does not', async (t) => {
  const r = await start(t); await r.put(undefined, { layout: { n: { kind: 'text', bind: 'n' } }, set: { n: { text: 'x' }, 'board/cards/c12/lane': 'done' } });
  const { details } = await say(r, { remove: ['board/lanes/done'], set: { 'board/cards/c11/title': 'x', 'n/text': 'y' }, list_order: { 'board/cards': ['c12'] } });
  assert.deepEqual(details.problems.map((p) => [p.at, p.path]), [['work', 'board/lanes/done, board/cards/c11/title, board/cards']]);
});

test('a refusal names the first ten of many paths, and how many more there are', async (t) => {
  const many = Array.from({ length: 14 }, (_, i) => ({ id: `n${i}`, title: `T${i}`, lane: 'todo' })); const r = await rig(t); await r.put(undefined, board(many));
  const { details } = await say(r, { set: Object.fromEntries(many.map(({ id }) => [`board/cards/${id}/lane`, 'nope'])) }); const [p] = details.problems.filter((x) => x.at === 'work');
  assert.match(p.path, / and 4 more$/); assert.equal(p.path.split(', ').length, 10);
});

test('the bind suggested for the parts of one `each` keeps every known key that any of them has, and works as it stands', async (t) => {
  const r = await rig(t); const boards = [{ id: 'one', lanes: LANES, cards: [{ ...CARDS[0], text: 'Words', owner: 'Ada' }] }, { id: 'two', lanes: LANES, cards: [{ ...CARDS[1], owner: 'Ada' }] }, { id: 'three', lanes: LANES, cards: [{ id: 'c13', title: 'Print', lane: 'todo' }] }];
  const put = (bind) => say(r, { layout: { p: { kind: 'page', parts: [{ each: 'boards', kind: 'board', ...(bind ? { bind } : {}) }] } }, set: { boards } }); const v = await put();
  const bind = JSON.parse(/"bind": (\{.*\})\./.exec(v.error)[1]); assert.equal((await put(bind)).error, undefined);
  assert.deepEqual(r.view().items.p.data.parts.map((x) => x.data.cards), boards.map((b) => b.cards.map(({ owner: _, ...c }) => c)));
});

test('a field that the kind does not know is said once for all entries, and for all parts of one `each`', async (t) => {
  const cards = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, title: `T${i}`, lane: 'todo', ...(i ? { owner: 'Ada' } : {}), ...(i === 4 ? { size: 2 } : {}) })); const r = await rig(t); const count = (v, re) => v.error.match(re)?.length;
  const v = await say(r, board(cards)); assert.equal(count(v, /"owner"/g), 1, v.error); assert.match(v.error, /entry 2 of "cards" and 7 more have no field "owner", .* entry 5 of "cards" has no field "size"/);
  const w = await say(r, { layout: { p: { kind: 'page', parts: [{ each: 'notes', kind: 'text' }] } }, set: { notes: cards.map(({ id }) => ({ id, text: 'x', owner: 'Ada' })) } });
  assert.equal(w.details.problems.length, 1); assert.match(w.error, /\(shown by text "p\/c0"\): .*no field "owner".* The same goes for 8 more of these parts\./);
  const bind = JSON.parse(/"bind": (\{.*\})\./.exec(w.error)[1]); assert.deepEqual((await say(r, { layout: { p: { kind: 'page', parts: [{ each: 'notes', kind: 'text', bind }] } }, set: { notes: cards.map(({ id }) => ({ id, text: 'x', owner: 'Ada' })) } })).problems, []);
});

test('an entry that is not there: the refusal says how to add it, and that works', async (t) => {
  const r = await start(t); const v = await say(r, { set: { 'board/cards/sso/title': 'Sign in' } }); const [, at] = /To add it, set "(.*)" to the whole entry\./.exec(v.error);
  assert.equal((await say(r, { set: { [at]: { title: 'Sign in', lane: 'todo' } } })).error, undefined); assert.equal(r.view().items.work.data.cards.at(-1).id, 'sso');
});

test('the answer to an update lists what was sent and not written, with the path that writes it', async (t) => {
  const tasks = [{ id: 'audit', name: 'Audit', state: 'todo' }]; const r = await start(t, { layout: { b: { kind: 'board', bind: { lanes: 'lanes', cards: { each: 'tasks', bind: { title: 'name', lane: 'state' } } } } }, set: { lanes: LANES, tasks } });
  await r.submit({ fields: [{ ref: 'b/audit', key: 'b/audit', label: 'Audit', value: 'Done', start: 'To do', ...r.words('b/audit') }] }); const want = [{ ref: 'b/audit', label: 'Audit', value: 'Done', path: 'tasks/audit' }];
  const v = await say(r, { set: { aside: 1 } }); assert.deepEqual([v.unwritten, (await r.tool('read_surface')).unwritten], [want, want]);
  assert.match((await r.tool('update_surface', { no_change: true }, { format: 'text' })).text, /^Sent by the user and not written yet: Audit \(b\/audit\): Done, for a field of tasks\/audit$/m);
  assert.deepEqual((await say(r, { set: { [`${v.unwritten[0].path}/state`]: 'done' } })).unwritten, []);
});

test('reading a surface shows which marks still wait, and no others', async (t) => {
  const r = await start(t, { needs_you: { work: ['c11', 'c12'], list: true } }); const marks = async () => (await r.tool('read_surface')).needs_you; assert.deepEqual((await marks()).sort(), ['list', 'work/c11', 'work/c12']);
  await r.submit({ comments: [{ ref: 'work/c11', label: 'Import', text: 'ok', ...r.words('work/c11') }] }); assert.deepEqual((await marks()).sort(), ['list', 'work/c12']);
  await say(r, { layout: { q: { kind: 'choice', bind: 'q' } }, set: { q: choice().data }, needs_you: { work: false } }); assert.deepEqual(await marks(), ['list'], 'an open question is under "questions"');
});
