// Rules of an update: it writes pieces of the context and lays items out, all of it or nothing; what shows a written piece is drawn again,
// and a refusal says which path and which component do not go together, with a way out that works as it stands.
import assert from 'node:assert/strict';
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
  assert.deepEqual([v.problems, v.waiting], [['aside: Nothing on the surface shows this.'], ['x (text)', 'p/in (text)']]);
  assert.deepEqual([r.view().items.x.waiting, r.view().items.p.data.parts], ['content', [{ id: 'in', kind: 'waiting', data: { for: 'content' } }]]);
  assert.deepEqual((await r.tool('read_surface')).waiting, v.waiting);
  const w = await say(r, { set: { later: { text: 'here' }, deep: { words: 'too' } } }); assert.deepEqual([w.problems, w.waiting, r.view().items.x.data.text], [[], [], 'here']);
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
