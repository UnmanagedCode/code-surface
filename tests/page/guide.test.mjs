// Rule: the skill, the kinds' own examples and the templates are all that a conductor reads, so every example in them
// works exactly as written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { rig, settle, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const root = new URL('../../', import.meta.url);
const guide = fs.readFileSync(new URL('conventions/use-a-surface.md', root), 'utf8');
const tsx = [...guide.matchAll(/^```tsx\n([\s\S]*?)^```/gm)].map((m) => m[1]);
const { abouts } = JSON.parse(fs.readFileSync(new URL('frontend/dist-node/about.json', root), 'utf8'));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const NOT_READY = 'This part is not ready yet';
const allConfirmed = (r, n) => until('every item to be confirmed', () => { const { items } = r.view(); return Object.keys(items).length === n && Object.values(items).every((i) => !i.unconfirmed && !i.gap); }, 20000);

test('the example that search_library gives of every kind draws as it is', async (t) => {
  const r = await rig(t);
  const kinds = (await r.tool('search_library', {})).matches.filter((m) => m.type === 'component').map((m) => m.name);
  assert.equal(kinds.length, Object.keys(abouts).length);
  const items = {};
  for (const kind of kinds) {
    const [m] = (await r.tool('search_library', { name: kind })).matches;
    assert.ok(m.description, kind);
    items[kind] = { kind, data: JSON.parse(m.format) };
  }
  if (!/^(data|https?):/.test(items.image.data.src)) items.image.data.src = PNG;
  assert.deepEqual((await r.put(items)).problems, []);
  const page = await openPage(t, r);
  await allConfirmed(r, kinds.length);
  assert.equal(await page.getByText(NOT_READY).count(), 0);
  assert.equal(await page.locator('.item').count(), kinds.length);
  assert.deepEqual((await r.quiet()).problems, []);
});

for (const name of fs.readdirSync(new URL('library/templates/', root))) test(`the template ${name} draws as it is, from built-in kinds`, async (t) => {
  const r = await rig(t);
  const [m] = (await r.tool('search_library', { name })).matches;
  assert.ok(m.guide.includes('Finished when'));
  const { order, items } = JSON.parse(m.format);
  assert.deepEqual([...order].sort(), Object.keys(items).sort());
  assert.deepEqual((await r.put(items, { template: name })).problems, []);
  assert.deepEqual([r.view().order, r.app.store.meta('demo').components], [order, {}]);
  const page = await openPage(t, r);
  await allConfirmed(r, order.length);
  assert.equal(await page.getByText(NOT_READY).count(), 0);
});

test('the skill\'s plan block can be approved', async (t) => {
  const r = await rig(t);
  const block = /````markdown\n([\s\S]*?)````/.exec(guide)[1].replace(/^ {2}/gm, '');
  await r.cc.turn(() => r.cc.plan(`# Plan\n\n${block}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('Add the schema').first().waitFor();
  await page.getByRole('button', { name: 'Approve' }).click();
  await until('the approval', () => r.cc.prompts().some((p) => p.startsWith('I approve')));
});

test('the skill\'s components work: the first as a kind of its own, the second with a library from the web', async (t) => {
  assert.equal(tsx.length, 2);
  const r = await rig(t);
  await r.put(undefined, { components: { Stops: tsx[0], Load: tsx[1] } });
  const v = await r.put({ stops: { kind: 'stops', data: { stops: [{ id: 'a', name: 'Harbour', text: 'Two **minutes**.' }] } }, load: { kind: 'load', data: { points: [[1, 2], [3, 4]] } } });
  assert.deepEqual(v.problems, []);
  assert.ok((await r.tool('propose_save', { type: 'component', name: 'stops', description: 'Stops along a line' })).proposal, 'its own example is enough to offer it');
  await r.post('dismiss', { id: r.view().proposals[0].id });
  assert.match((await r.tool('update_surface', { items: { x: { kind: 'stops', data: {} } } })).error, /"stops" must be a list/);
  // The library is a stand-in with the calls the example makes; the web is not asked.
  const lib = 'export default class { constructor(o, data, box) { this.el = document.createElement("p"); this.el.textContent = "chart of " + data[1].join(); box.append(this.el); } destroy() { this.el.remove(); } }';
  const page = await openPage(t, r, { init: (p) => p.route(/^https:/, (route) => route.fulfill({ body: route.request().url().endsWith('.css') ? '' : lib, contentType: route.request().url().endsWith('.css') ? 'text/css' : 'text/javascript', headers: { 'access-control-allow-origin': '*' } })) });
  await page.getByText('chart of 3,4').waitFor();
  await page.getByLabel('Remark on Harbour').fill('windy');
  await page.getByRole('button', { name: 'Hide' }).click();
  assert.equal(await page.getByText('Harbour').count(), 0);
  await page.getByRole('button', { name: 'Show' }).click();
  assert.equal(await page.getByLabel('Remark on Harbour').inputValue(), 'windy');
  await page.getByRole('button', { name: 'Comment on Harbour' }).click();
  await page.getByLabel('Your comment on Harbour').fill('too far');
  await page.send();
  await until('the message', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /windy/); assert.match(r.cc.prompts()[0], /too far/);
});
