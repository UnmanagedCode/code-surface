// Rule: whatever the user presses acts on the version they were looking at. If that is not the one now open, nothing is
// sent, the page says so, and what they wrote stays. The server enforces it, and nothing changes between press and release.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, plan, rig, settle, sleep, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const note = (words) => ({ components: { Note: `export default () => <p>note: ${words}</p>;` } });
const slow = { components: { Note: `import { useEffect } from 'react';\nexport default () => { useEffect(() => { const t = Date.now(); while (Date.now() - t < 2500); }, []); return <p>note: slow</p>; };` } };
const part = { id: 'n', kind: 'note' };
const ask = (b) => ({ kind: 'page', title: 'Database', data: { parts: [part, { id: 'q', kind: 'choice', data: { prompt: 'What to do?', options: [{ id: 'a', label: 'Keep it' }, { id: 'b', label: b }] } }] } });
const steps = (title) => ({ kind: 'plan', title: 'The plan', data: { ...plan(title).data, parts: [part] } });
const confirmed = (r) => until('the confirmation', () => Object.values(r.view().items).every((i) => !i.unconfirmed));
const center = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const refused = (page) => page.getByRole('alert').getByText(/Nothing was sent/).waitFor();

test('an option that is swapped while the user types is not picked by a press on the old one', async (t) => {
  const r = await rig(t); await r.put({ x: ask('Archive it') }, note('one'));
  const page = await openPage(t, r); await page.getByText('note: one').waitFor(); await confirmed(r);
  await page.getByRole('button', { name: 'Comment on n', exact: true }).click(); await page.getByLabel('Your comment on n', { exact: true }).fill('typing');
  const update = r.put({ x: ask('DELETE it for good') }, note('two'));
  await until('the new version', () => r.view().items.x.unconfirmed); await sleep(200);
  await page.getByText('Archive it').waitFor();
  await page.mouse.move(...await center(page.getByText('Archive it'))); await page.mouse.down(); await sleep(400);
  assert.equal(await page.getByText('Archive it').count(), 1, 'the content stays between press and release');
  await page.mouse.up(); await page.getByText('DELETE it for good').waitFor(); await update;
  await page.getByText('This question changed after you answered it').waitFor();
  await page.send(); await refused(page);
  assert.deepEqual(r.cc.prompts(), []);
  assert.equal(await page.getByLabel('Your comment on n', { exact: true }).inputValue(), 'typing');
});

test('Approve on a plan that was replaced while the user typed approves nothing', async (t) => {
  const r = await rig(t); r.cc.row.mode = 'plan';
  await r.put(undefined, note('one'));
  await r.cc.turn(() => r.cc.plan(block({ items: { p: steps('Archive the old database') } }))); await settle();
  const page = await openPage(t, r); await page.getByText('Archive the old database').first().waitFor(); await confirmed(r);
  await page.getByRole('button', { name: 'Comment on Step two' }).click(); await page.getByLabel('Your comment on Step two').fill('careful');
  void r.put(undefined, note('two')).catch(() => {}); await until('the new part', () => r.view().items.p.unconfirmed);
  r.cc.echo('again'); r.cc.plan(block({ items: { p: steps('DROP the old database') } })); r.cc.end();
  await until('the second plan', () => r.view().plans.p?.toolUseId === r.cc.events.findLast((e) => e.kind === 'plan_request').toolUseId, 12000); await sleep(200);
  await page.getByText('Archive the old database').first().waitFor();
  await page.getByRole('button', { name: /^Approve/ }).click(); await refused(page);
  assert.deepEqual(r.cc.acts(), []);
  await page.getByText('DROP the old database').first().waitFor();
  assert.equal(await page.getByLabel('Your comment on Step two').inputValue(), 'careful');
});

test('a second tab that still shows the old question sends nothing from it', async (t) => {
  const r = await rig(t, { options: { leaseMs: 6000 } }); await r.put({ x: ask('Archive it') }, note('one'));
  const a = await openPage(t, r); await a.getByText('note: one').waitFor(); await confirmed(r);
  const b = await openPage(t, r); await b.getByText('Archive it').waitFor();
  void r.put({ x: ask('DELETE it for good') }, slow).catch(() => {});
  await until('one tab to try it', () => r.app.store.record('demo', 'x').trying); await sleep(700);
  const old = await Promise.race([a, b].map((p) => p.evaluate(() => 1).then(() => p))); // the other one is busy drawing
  await old.getByText('Archive it').click(); await old.getByRole('button', { name: 'Send', exact: true }).click();
  await refused(old);
  assert.deepEqual(r.cc.prompts(), []);
});

// Every other input that is pressed: a version of its element that differs in what it says, or in how it is drawn.
const rows = (name) => ({ kind: 'table', title: 'Delete', data: { tick: true, columns: [{ id: 'name', label: 'Name' }], rows: [{ id: 'a', name }, { id: 'b', name: 'Other' }] } });
const html = (words) => ({ kind: 'html', data: { html: `<label><input type="checkbox" data-field="ok" data-label="Agreed"> ${words}</label>` } });
const press = (label) => `import { useAddress, useDraft } from '@surface/kit';\nexport default () => { const ref = useAddress(); const [f, set] = useDraft('fields', ref); return <button onClick={() => set({ ref, label: 'Do', value: 'yes' })}>${label} {f?.value}</button>; };`;
for (const [what, before, after, first, more] of [
  ['a tick', { x: rows('Copy') }, { x: rows('Original') }, (p) => p.getByLabel('Tick Copy')],
  ['a tick in a part', { x: { kind: 'page', data: { parts: [{ id: 'r', ...rows('Copy') }] } } }, { x: { kind: 'page', data: { parts: [{ id: 'r', ...rows('Original') }] } } }, (p) => p.getByLabel('Tick Copy')],
  ['a box in free HTML', { x: html('keep it') }, { x: html('delete it') }, (p) => p.locator('[data-field=ok]')],
  ['a button of an agent-made component', { x: { kind: 'go' } }, undefined, (p) => p.getByRole('button', { name: 'Keep' }), [{ components: { Go: press('Keep') } }, { components: { Go: press('Delete') } }]],
]) test(`${what} made on another version is refused, stays, and goes out once the user says that it is still right`, async (t) => {
  const r = await rig(t); await r.put(before, more?.[0]);
  const page = await openPage(t, r); await first(page).click(); await confirmed(r);
  await r.put(after, more?.[1]);
  await page.getByText('This changed after you filled it in').waitFor();
  await page.box.fill('go'); await page.send(); await refused(page);
  assert.deepEqual(r.cc.prompts(), []); assert.equal(await page.box.inputValue(), 'go');
  await page.getByRole('button', { name: 'Still right' }).click(); await page.send();
  await until('the message', () => r.cc.prompts().length === 1);
});

test('a change beside what was ticked, answered or typed asks nothing of the user', async (t) => {
  const both = (words) => ({ kind: 'page', data: { parts: [{ id: 'w', kind: 'text', data: { text: words } }, { id: 'r', ...rows('Copy') }, { id: 'f', kind: 'comment', data: { prompt: `${words}: why?` } }] } });
  const r = await rig(t, { items: { x: both('one') } }); const page = await openPage(t, r);
  await page.getByLabel('Tick Copy').click(); await page.getByRole('textbox', { name: 'one: why?', exact: true }).fill('because');
  await r.put({ x: both('two') }); await page.getByText('two', { exact: true }).waitFor();
  await page.send(); await until('the message', () => r.cc.prompts().length === 1);
  assert.match(r.cc.prompts()[0], /Copy[^]*"one: why\?" \(x\/f\): because/, 'words go out under what they were written for');
});

test('a proposal is saved only by a page on which its example can be seen', async (t) => {
  const r = await rig(t); await r.put(undefined, note('one'));
  await r.tool('propose_save', { type: 'component', name: 'Note', description: 'A note', example: {} });
  const page = await openPage(t, r, { init: (p) => p.route('**/api/drawing', async (route) => { await sleep(1200); return route.continue().catch(() => {}); }) });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('alert').getByText('Nothing was saved').waitFor();
  assert.equal(r.view().proposals.length, 1);
  await page.locator('.proposal').getByText('note: one').waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await until('the save', () => !r.view().proposals.length);
});
