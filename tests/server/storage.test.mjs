// Rule: an error of the disk is said, and stops nothing but the work it is in: the backend goes on, and what can be told without it is told.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { rig, sent, settle, sharedWorkshop, text, until } from '../rig.mjs';

const item = { p: { kind: 'price', data: {} } };
const good = 'export default () => <b>1</b>;';
const inDemo = (r, ...p) => path.join(r.data, 'surfaces/demo', ...p);
/** Something else in the place of a directory or file, which so can be neither read nor replaced. */
const block = (f) => { fs.renameSync(f, `${f}-away`); if (fs.statSync(`${f}-away`).isDirectory()) fs.writeFileSync(f, ''); else fs.mkdirSync(f); };
const unblock = (f) => { fs.rmSync(f, { recursive: true }); fs.renameSync(`${f}-away`, f); };
const logged = (t) => { const log = t.mock.method(console, 'error', () => {}); return (words) => log.mock.calls.filter((c) => words.test(c.arguments.map((a) => a?.message ?? a).join(' '))).length; };
/** Leaves the item with a component version that was stored by another version of the plugin. */
async function outdated(r, source, version = '0123456789ab') {
  await r.stop(); fs.writeFileSync(inDemo(r, 'components/Price', `${version}.tsx`), source);
  const f = inDemo(r, 'surface.json'); const v = JSON.parse(fs.readFileSync(f)); v.components = { Price: version }; v.layout.p.components = v.components; fs.writeFileSync(f, JSON.stringify(v));
  await r.boot();
}
const openPage = async (t, r) => { const page = await fetch(`${r.url}api/events?s=demo&page=p`); t.after(() => page.body.cancel().catch(() => {})); /* a restart has closed it */ return page; };

test('while the surfaces cannot be read the backend stays up and says so once, and goes on afterwards', async (t) => {
  const r = await rig(t, { items: { a: text('kept') } }); const count = logged(t); const root = path.join(r.data, 'surfaces');
  block(root); await until('the log', () => count(/files.*ENOTDIR/)); await settle(); assert.equal(count(/files.*ENOTDIR/), 1);
  assert.equal((await fetch(`${r.url}health`)).status, 200);
  unblock(root); await r.put({ a: text('new') }); assert.equal(r.view().items.a.data.text, 'new');
});

test('a problem that cannot be written down while a page opens is logged, and the page has what it needs', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Price: good } }); await outdated(r, "import x from 'left-out';\nexport default () => <b>{x}</b>;");
  const count = logged(t); block(inDemo(r, 'state.json')); await openPage(t, r);
  await until('the log', () => count(/preparing demo.*EISDIR/)); assert.ok(r.view().css); assert.equal((await fetch(`${r.url}health`)).status, 200);
});

test('a part that failed is told also when its source cannot be read, without the place', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Price: good } }); const count = logged(t); const { Price } = r.view().items.p.components;
  block(inDemo(r, 'components/Price')); await r.post('failed', { at: 'p', key: r.key('p'), message: 'broke', stack: `at Price (http://x/c/Price.${Price}.js:1:1)` });
  assert.match(JSON.stringify(r.app.store.state('demo').problems ?? []) + r.cc.prompts().join(), /broke/); assert.ok(count(/ENOTDIR/));
});

test('an update that was applied is no error when what is no longer used cannot be cleared away', async (t) => {
  const r = await rig(t, { items: { a: text('old') } }); const count = logged(t); fs.writeFileSync(inDemo(r, 'components'), '');
  await r.put({ a: text('new') }); assert.equal(r.view().items.a.data.text, 'new'); assert.ok(count(/ENOTDIR/));
});

test('a component that draws is not told as one that cannot be shown, whatever else the workshop says of it', async (t) => {
  const r = await rig(t); const { cacheDir } = sharedWorkshop();
  await r.put({ p: r.file('i.json', { kind: 'price', data: { n: 1 } }) }, { components: { Price: 'export const fields = ["rows"];\nexport default ({ data }) => <b>value {data.n}</b>;' } });
  await r.stop(); for (const f of fs.readdirSync(cacheDir)) if (/^(Price\.|page-)/.test(f)) fs.rmSync(path.join(cacheDir, f));
  await r.boot(); await openPage(t, r); await until('the stylesheet', () => r.view().css); await settle();
  assert.deepEqual((await r.quiet()).problems, []);
});

test('a version that no longer compiles is told once, however often a page opens or the surface changes; another version is told again', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Price: good } }); const bad = "import x from 'left-out';\nexport default () => <b>{x}</b>;"; const told = [];
  for (const version of ['0123456789ab', 'ba9876543210']) {
    await outdated(r, bad, version); told.length = 0; const hear = async () => { await settle(); told.push(...(await r.quiet()).problems); };
    await openPage(t, r); await hear(); await openPage(t, r); await hear(); told.push(...(await r.put({ a: text(version) })).problems); await r.stop(); await r.boot(); await openPage(t, r); await hear();
    assert.equal(told.length, 1, told.join('\n')); assert.match(told[0], /'left-out' cannot be imported/);
  }
});

test('a session that takes over a surface hears of a version that no longer compiles, though the one before it was told', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Price: good } }); await outdated(r, "import x from 'left-out';\nexport default () => <b>{x}</b>;");
  const put = async (words, sessionId) => (await r.tool('update_surface', { surface: 'demo', ...sent({ a: text(words) }) }, { sessionId })).problems;
  assert.match((await put('one', 'sess1')).join(), /'left-out' cannot be imported/); assert.deepEqual(await put('two', 'sess1'), []);
  r.cc.others.push({ ...r.cc.row, id: 'inst-2', sessionId: 'sess2' }); r.cc.set({ status: 'exited' });
  assert.match((await put('three', 'sess2')).join(), /'left-out' cannot be imported/); assert.deepEqual(await put('four', 'sess2'), []);
});
