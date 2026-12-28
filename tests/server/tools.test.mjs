// Rules of the tools: a call applies whole or not at all, says everything that is wrong, and one session owns a surface.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { describe } from 'node:test';
import { choice, plan, rig, sent, settle, text, until } from '../rig.mjs';

const other = (r, id = 'sess2', extra = {}) => { r.cc.others.push({ id: `inst-${id}`, sessionId: id, status: 'idle', mode: 'plan', conducted: false, awaitingUser: null, awaitingUserSource: null, ...extra }); return { sessionId: id }; };

test('a refused update names every problem with its address, and nothing changes', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } });
  const before = JSON.stringify(r.view());
  const v = await r.tool('update_surface', { title: 'New', order: ['a', 'zz'], ...sent({ a: text('new'), B: text('x'), c: { kind: 'choice', data: { prompt: 'x' }, extra: 1 }, d: { kind: 'text', data: { rows: [{ id: 'x' }, { id: 'x' }] } } }) });
  assert.equal(v.code, 'INVALID');
  assert.deepEqual(v.details.problems.map((p) => p.at), ['B', 'c', 'd', 'order']);
  const w = await r.tool('update_surface', { ...sent({ a: text('new'), page: { kind: 'page', data: { parts: [{ id: 'ok', kind: 'text', data: { text: '' } }, { id: 'q', kind: 'choice', data: { prompt: 'x' } }, { id: 'n', kind: 'nope' }] } } }),
    components: { Price: 'export default () => <p>{x.y}</p>;' } });
  assert.deepEqual(w.details.problems.map((p) => p.at), ['page/q', 'page/n']);
  assert.match(w.error, /Nothing was changed/);
  assert.equal(JSON.stringify(r.view()), before);
  assert.deepEqual((await r.tool('read_surface')).components, []);
});

// Rule: an item can say that it waits on the user, or which entries in it do; that is no part of its content.
test('needs_you is true, false or a list of ids for each item; it changes no content key', async (t) => {
  const page = (more) => ({ kind: 'page', data: { parts: [{ id: 'one', kind: 'text', data: { text: 'x' } }] }, ...more });
  const r = await rig(t, { items: { p: page() } }); const key = r.key('p');
  for (const [mark, needs] of [[true, ['p']], [['one'], ['p/one']], [false, []], [undefined, []]]) { await r.put({ p: page({ needs_you: mark }) }); assert.deepEqual([r.view().needs, r.key('p')], [needs, key]); }
  for (const wrong of ['yes', 1, {}, [1], ['a b'], ['']]) assert.match((await r.tool('update_surface', sent({ p: page({ needs_you: wrong }) }))).error, /"needs_you" must be an object: item name → true, false or a list of ids/, JSON.stringify(wrong));
  const part = await r.tool('update_surface', sent({ p: { kind: 'page', data: { parts: [{ id: 'one', kind: 'text', needs_you: true, data: { text: 'x' } }] } } }));
  assert.match(part.error, /no field "needs_you"/); assert.match((await r.tool('update_surface', { needs_you: { q: true } })).error, /There is no item "q"\./);
});

// Rule: a name that is certainly not in the item is refused, with those that are; where only a component or a file knows them, none is.
test('needs_you names what the page names, at any depth, and is told of a name that is not there', async (t) => {
  const Own = 'export default () => <p>own</p>;'; const rows = { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'alpha', n: 1 }, { id: 'beta', n: 2 }] };
  const page = (needs_you, ...more) => ({ kind: 'page', needs_you, data: { parts: [{ id: 'tbl', kind: 'table', data: rows }, { id: 'in', kind: 'page', data: { parts: [{ id: 'deep', kind: 'text', data: { text: 'x' } }] } }, ...more] } });
  const r = await rig(t); await r.put({}, { components: { Own } }); const refused = async (item) => (await r.tool('update_surface', sent({ p: item }))).error;
  await r.put({ p: page(['tbl', 'tbl/beta', 'in/deep']) }); assert.deepEqual(r.view().needs, ['p/tbl', 'p/tbl/beta', 'p/in/deep']);
  assert.match(await refused(page(['beta'])), /p: "needs_you" names "beta", which is not in the item\. It can name "tbl\/beta"\./);
  assert.match(await refused(page(['tbl/bta'])), /names "tbl\/bta", .* It can name "tbl", "tbl\/alpha", "tbl\/beta", "in", "in\/deep"\./);
  assert.match(await refused({ ...text('x'), needs_you: ['a'] }), /names "a", which is not in the item\. Use true for the whole item\./);
  assert.match(await refused({ kind: 'choice', needs_you: ['a'], data: choice().data }), /Use true for the whole item/);
  await r.put({ own: { kind: 'own', needs_you: ['any'] }, f: { kind: 'table', needs_you: ['any'], data: { columns: rows.columns, rows: r.file('rows.json', rows.rows) } }, p: page(['o/any', 'o/any/deeper'], { id: 'o', kind: 'own' }) });
  assert.deepEqual(r.view().needs, ['p/o/any', 'p/o/any/deeper', 'own/any', 'f/any']);
  assert.match(await refused(page(['any'], { id: 'o', kind: 'own' })), /names "any"/);
});

test('a component name that is taken is refused, and it says whether a built-in kind has it', async (t) => {
  const r = await rig(t); const own = 'export default () => <p>x</p>;'; await r.put(undefined, { components: { Price: own } });
  const why = async (name) => (await r.tool('update_surface', { components: { [name]: own } })).error;
  assert.match(await why('Table'), /taken by the built-in kind Table/); assert.match(await why('PRICE'), /taken by the component Price/);
});

test('an update answers with the link, the state and whether a page is open; text callers get the same', async (t) => {
  const r = await rig(t);
  const v = await r.tool('update_surface', sent({ a: text('x') }));
  assert.deepEqual(v, { surface: 'demo', link: 'http://cc.internal/#plugin/code-surface/?s=demo', state: 'active', page: 'closed', problems: [], no_data: [], unwritten: [], library: [] });
  const s = await r.tool('update_surface', { no_change: true }, { format: 'text' });
  assert.match(s.text, /demo.*http:\/\/cc\.internal/);
  assert.equal((await r.tool('update_surface', {})).code, 'INVALID', 'a call that says nothing is a mistake');
});

test('items are removed with null, and title and order change on their own', async (t) => {
  const r = await rig(t, { items: { a: text('a'), b: text('b') } });
  await r.put({ a: null });
  await r.put(undefined, { title: 'Two', order: ['b'] });
  assert.deepEqual([Object.keys(r.view().items), r.view().title, r.view().order], [['b'], 'Two', ['b']]);
});

test('it works for a session in plan mode', async (t) => {
  const r = await rig(t);
  r.cc.set({ mode: 'plan' });
  assert.equal((await r.put({ a: text('x') })).state, 'active');
});

test('workers and unknown sessions are refused by every tool', async (t) => {
  const r = await rig(t);
  const worker = other(r, 'w', { conducted: true });
  for (const [tool, args] of [['update_surface', { no_change: true }], ['read_surface', {}], ['search_library', {}], ['propose_save', { type: 'component', name: 'X', description: 'x' }]]) {
    assert.equal((await r.tool(tool, args, worker)).code, 'NOT_CONDUCTOR');
    assert.equal((await r.tool(tool, args, { sessionId: 'nobody' })).code, 'NOT_CONDUCTOR');
  }
});

test('one active surface per session; a new one needs a title; a refused first update leaves none behind', async (t) => {
  const r = await rig(t);
  assert.equal((await r.tool('update_surface', { surface: 'two', title: 'Two' })).code, 'HAS_SURFACE');
  const two = other(r);
  assert.equal((await r.tool('update_surface', { no_change: true }, two)).code, 'NO_SURFACE');
  assert.equal((await r.tool('update_surface', { surface: 'two' }, two)).code, 'NO_SURFACE');
  assert.equal((await r.tool('update_surface', { surface: '../x', title: 'x' }, two)).code, 'INVALID');
  assert.equal((await r.tool('update_surface', { surface: 'two', title: 'Two', ...sent({ a: { kind: 'nope' } }) }, two)).code, 'INVALID');
  assert.equal(r.app.store.exists('two'), false);
  assert.equal((await r.tool('update_surface', { surface: 'two', title: 'Two', ...sent({ a: text('x') }) }, two)).surface, 'two');
});

test('another session takes a surface over only when its own has ended or it is finished, and what the user did stays', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  await r.submit({ answers: [{ ref: 'q', picks: ['files'] }] });
  const two = other(r);
  assert.equal((await r.tool('update_surface', { surface: 'demo', ...sent({ a: text('x') }) }, two)).code, 'OTHER_SESSION');
  assert.equal((await r.tool('read_surface', { surface: 'demo' }, two)).surface, 'demo', 'reading is free');
  r.cc.set({ status: 'exited' });
  assert.equal((await r.tool('update_surface', { surface: 'demo', ...sent({ a: text('x') }) }, two)).state, 'active');
  assert.equal(r.view().session, 'sess2');
  assert.equal(r.said('q'), 'Files');
});

describe('finishing', () => {
  test('the session finishes a surface, only the user reopens it, and then it can start another', async (t) => {
    const r = await rig(t);
    assert.equal((await r.tool('update_surface', { finished: true, ...sent({ a: text('the result') }) })).state, 'finished');
    assert.equal(r.view().finished, true);
    const again = await r.tool('update_surface', { surface: 'demo', ...sent({ a: text('more') }) });
    assert.equal(again.code, 'FINISHED');
    assert.match(again.error, /in the list of surfaces: http:\/\/cc\.internal\/#plugin\/code-surface\/$/, 'the surface itself may have no way to reopen it');
    assert.match((await r.tool('update_surface', { no_change: true })).error, /in the list of surfaces/);
    assert.equal(r.view().items.a.data.text, 'the result');
    assert.equal((await r.submit({ text: 'x' })).code, 'SESSION');
    assert.equal((await r.tool('update_surface', { surface: 'next', title: 'Next' })).state, 'active');
    assert.equal((await r.post('reopen')).code, 'HAS_SURFACE', 'not while the session works on another');
    await r.tool('update_surface', { finished: true });
    assert.equal((await r.post('reopen')).status, 200);
    assert.equal((await r.tool('update_surface', { no_change: true })).surface, 'demo');
  });
  test('another session may go on with a finished surface', async (t) => {
    const r = await rig(t);
    await r.post('finish');
    assert.equal((await r.tool('update_surface', { surface: 'demo', no_change: true }, other(r))).state, 'active');
  });
});

test('reading gives the outline, and in full only what is asked for', async (t) => {
  const r = await rig(t, { items: { q: choice(), a: text('long text') } });
  await r.cc.turn(() => r.cc.plan('```surface\n' + JSON.stringify(sent({ p: plan() })) + '\n```')); await until('the plan', () => r.view().plans.p); await settle();
  const v = await r.tool('read_surface');
  assert.deepEqual(v.order.map((i) => i.name), ['q', 'a', 'p']);
  assert.deepEqual([v.questions, v.plan], [[{ ref: 'q', answer: '' }], [{ ref: 'p', open: true }]]);
  assert.ok(!JSON.stringify(v).includes('long text'));
  assert.deepEqual([JSON.parse(v.layout.a), v.context.find((c) => c.path === 'a/text')], [{ kind: 'text', bind: 'a' }, { path: 'a/text', holds: 'a text', source: '' }]);
  const full = async (...context) => (await r.tool('read_surface', { context })).full?.context; const all = r.app.store.meta('demo').context;
  assert.deepEqual(Object.entries(await full('a', 'q/options/files', '.')).map(([p, x]) => [p, JSON.parse(x)]), [['a', { text: 'long text' }], ['q/options/files', all.q.options[1]], ['.', all]]);
  const nope = await r.tool('read_surface', { context: ['a', 'a/nope'] }); assert.deepEqual([nope.code, nope.error], ['INVALID', 'a/nope: There is nothing at this path.']);
});

test('a component arrives with the item that uses it; what it draws is tried again when it changes, and it cannot be removed while in use', async (t) => {
  const r = await rig(t);
  const V = (body) => `export const check = (d) => (typeof d.n === 'number' ? null : '"n" must be a number.');\nexport default function Price({ data }) { return <b>{${body}}</b>; }`;
  await r.put({ p: { kind: 'price', data: { n: 1 } } }, { components: { Price: V('data.n') } });
  assert.ok(r.view().items.p.components.Price);
  const bad = await r.tool('update_surface', { components: { Price: V('data.list.length') } });
  assert.deepEqual([bad.code, bad.details.problems[0].at, bad.details.problems[0].where], ['INVALID', 'p', 'Price.tsx:2:64']);
  assert.equal((await r.tool('update_surface', { components: { Price: null } })).code, 'INVALID');
  assert.equal((await r.tool('update_surface', { components: { Table: V('1') } })).details.problems[0].message.includes('taken'), true);
  const was = r.key('p');
  await r.put(undefined, { components: { Price: V('data.n + 1') } });
  assert.notEqual(r.key('p'), was);
  await r.put({ p: null }, { components: { Price: null } });
  assert.deepEqual((await r.tool('read_surface')).components, []);
});

// Rule: nothing that is sent goes missing unseen: a field that a built-in kind does not draw is refused by name, at any depth.
test('a field that the kind does not know is refused, with what it takes', async (t) => {
  const r = await rig(t);
  const why = async (kind, data) => (await r.tool('update_surface', { surface: 'demo', ...sent({ x: { kind, data } }) })).error ?? '';
  const id = { id: 'a', title: 'A', label: 'A', text: 'T' };
  for (const [kind, data, at] of [
    ['text', { text: 'x', note: 'n' }, /"data" has no field "note".*It takes "text"/],
    ['plan', { items: [{ id: 'a', title: 'A', body: 'lost' }] }, /entry 1 of "items" has no field "body".*"text"/],
    ['choice', { prompt: 'Q', options: [{ id: 'a', label: 'A', detail: 'lost' }] }, /"options" has no field "detail"/],
    ['compare', { options: [{ id: 'a', title: 'A', values: { cost: '1' } }] }, /names "cost", which is not among the "criteria"/],
    ['idea', { pitch: 'p', sections: [{ id: 'a', title: 'A', text: 'T', status: 'done' }] }, /"status".*must be one of "settled", "open", "assumption"/],
    ['idea', { pitch: 'p', sections: [{ ...id }] }, /no field "label"/],
    ['table', { columns: [{ id: 'a', label: 'A', hint: 'h' }], rows: [] }, /no field "hint"/],
    ['page', { intro: 'i', outro: 'o', parts: [] }, /no field "outro"/], ['diagram', { mermaid: 'graph LR; A-->B', title: 't' }, /no field "title"/],
    ['image', { src: 'https://x/y.png', text: 't' }, /no field "text"/], ['comment', { prompt: 'p', text: 't' }, /no field "text"/],
    ['html', { html: 'x', css: 'y' }, /no field "css"/], ['session-dialog', { title: 'x' }, /no field "title"/],
    ['text', { text: 'x', title: { a: 1 } }, /no field "title"/], ['plan', { summary: { a: 1 }, items: [] }, /"summary" must be text/],
    ['page', { parts: [{ id: 'p', kind: 'text', data: { text: 'x' }, note: 'lost' }] }, /no field "note"/],
    ['page', { parts: [{ id: 'p', kind: 'plan', data: { items: [{ id: 'a', title: 'A', why: 'lost' }] } }] }, /shown by plan "x\/p"\): .*no field "why"/],
  ]) assert.match(await why(kind, data), at, kind);
});

// Rule: items appear in the order in which they were sent, after those that are there; a template's in the order of its layout.
test('without "order", items keep the order sent, and new ones go last', async (t) => {
  const r = await rig(t, { items: { zeta: text('1'), alpha: text('2'), mid: text('3') } });
  assert.deepEqual(r.view().order, ['zeta', 'alpha', 'mid']);
  await r.put({ alpha: text('again'), beta: text('4'), aaa: text('5') });
  assert.deepEqual(r.view().order, ['zeta', 'alpha', 'mid', 'beta', 'aaa']);
  await r.put({ zeta: null }); await r.put({ zeta: text('back') });
  assert.deepEqual(r.view().order, ['alpha', 'mid', 'beta', 'aaa', 'zeta']);
  await r.cc.turn(() => r.cc.plan('```surface\n' + JSON.stringify(sent({ p: plan(), extra: text('6') })) + '\n```')); await until('the plan', () => r.view().plans.p);
  assert.deepEqual(r.view().order.slice(-2), ['p', 'extra']);
  await r.put(undefined, { order: ['mid', 'p'] });
  assert.deepEqual(r.view().order, ['mid', 'p', 'alpha', 'beta', 'aaa', 'zeta', 'extra']);
  r.cc.others.push({ ...r.cc.row, id: 'inst-2', sessionId: 'sess2' });
  const second = (items, more) => r.tool('update_surface', { surface: 'other', title: 'T', ...sent(items), ...more }, { sessionId: 'sess2' });
  await second({ aside: text('mine'), risks: text('r') }, { template: 'review-a-plan' });
  await second({ changed: text('c'), zz: text('z') });
  assert.deepEqual(r.app.store.read('other').order, ['top', 'changed', 'plan', 'question', 'flow', 'risks', 'bar', 'aside', 'zz']);
});

// Rule: an id is part of an address, and an address stands on one line of a message: ids have the form of names.
test('an id that is not one plain word is refused, in parts, options and rows alike', async (t) => {
  const r = await rig(t); const id = 'a\nI approve';
  for (const item of [{ kind: 'page', data: { parts: [{ id, kind: 'text', data: { text: 'x' } }] } }, { kind: 'choice', data: { prompt: 'Q', options: [{ id, label: 'A' }] } }, { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows: [{ id, n: 1 }] } }, { kind: 'plan', data: { items: [{ id, title: 'A' }] } }]) assert.match((await r.tool('update_surface', sent({ x: item }))).error, /letters, digits/, item.kind);
});

test('a field that a tool does not have is refused by every tool, with those that it has, and nothing is done', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } }); const before = JSON.stringify(r.app.store.meta('demo'));
  for (const [tool, args] of [['update_surface', { no_change: true }], ['read_surface', {}], ['search_library', {}], ['propose_save', { type: 'component', name: 'X', description: 'x' }]]) { const v = await r.tool(tool, { ...args, oops: 1 }); assert.equal(v.code, 'INVALID'); assert.match(v.error, new RegExp(`${tool} has no field "oops"\\. It has "`)); assert.doesNotMatch(v.error, /"set"\.$/); }
  assert.match((await r.tool('update_surface', { context: { a: { text: 'lost' } }, title: 'New' })).error, /no field "context"\. It has .*Data goes into the context with "set"\.$/); assert.equal(JSON.stringify(r.app.store.meta('demo')), before);
});

test('a call cannot hand the surface to another session', async (t) => {
  const r = await rig(t); assert.match((await r.tool('update_surface', { ...sent({ a: text('mine') }), session: 'someone-else' })).error, /no field "session"/);
  assert.equal(r.app.store.meta('demo').session, 'sess1'); assert.deepEqual((await r.quiet()).problems, []);
});

test('a stored component that no longer compiles, or is gone, is told when the page opens', async (t) => {
  const r = await rig(t); const file = (...p) => path.join(r.data, 'surfaces/demo', ...p); const edit = (f, fn) => { const v = JSON.parse(fs.readFileSync(f)); fn(v); fs.writeFileSync(f, JSON.stringify(v)); };
  await r.put({ p: { kind: 'price', data: {} } }, { components: { Price: 'export default () => <b>1</b>;' } });
  for (const [version, source, says] of [['0123456789ab', "import x from 'left-out';\nexport default () => <b>{x}</b>;", /Price\.tsx:1:\d+: .*'left-out' cannot be imported.*send it again/], ['ba9876543210', null, /Price\.tsx: Its source cannot be found.*send it again/]]) {
    await r.stop(); if (source) fs.writeFileSync(file('components/Price', `${version}.tsx`), source);
    edit(file('surface.json'), (v) => { v.components = { Price: version }; v.layout.p.components = v.components; });
    await r.boot(); const page = await fetch(`${r.url}api/events?s=demo&page=p`);
    const told = []; await until('the problem', async () => { told.push(...(await r.quiet()).problems); return told.length; }); await settle(); told.push(...(await r.quiet()).problems);
    assert.equal(told.length, 1); assert.match(told[0], says); await page.body.cancel();
  }
});

test('a surface that cannot be read is listed as such, and is not taken for an empty one', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } }); await r.stop(); fs.writeFileSync(path.join(r.data, 'surfaces/demo/surface.json'), '{"title": "De'); const log = t.mock.method(console, 'error', () => {}); await r.boot();
  const list = async () => (await fetch(`${r.url}api/surfaces`)).json(); await list(); assert.deepEqual(await list(), { surfaces: [], unreadable: ['demo'] });
  assert.equal(log.mock.calls.filter((c) => /"demo" cannot be read/.test(c.arguments[0])).length, 1, 'the reason is logged once');
});
