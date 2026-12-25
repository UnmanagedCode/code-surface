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
]) test(`${what} made on another version is not shown as made, is refused, and stays until the user deals with it`, async (t) => {
  const own = !!more; const r = await rig(t); await r.put(before, more?.[0]);
  const page = await openPage(t, r); await first(page).click(); await confirmed(r);
  await r.put(after, more?.[1]);
  await page.getByText('was for an earlier version of this').waitFor();
  assert.equal(await page.locator(':checked').count(), 0);
  await page.box.fill('go'); await page.send(); await refused(page);
  assert.deepEqual(r.cc.prompts(), []); assert.equal(await page.box.inputValue(), 'go');
  // What an agent's component would send now cannot be told, so there the user enters it again.
  assert.equal(await page.getByRole('button', { name: 'Still right' }).count(), own ? 0 : 1);
  if (own) await page.getByRole('button', { name: 'Delete' }).click(); else await page.getByRole('button', { name: 'Still right' }).click();
  await page.getByText('was for an earlier version of this').waitFor({ state: 'detached' });
  await page.send(); await until('the message', () => r.cc.prompts().length === 1);
  if (what.startsWith('a tick')) assert.match(r.cc.prompts()[0], /: Original$/, 'what goes out is what was on screen when it was confirmed');
});

test('a change beside what was ticked, answered or typed asks nothing of the user', async (t) => {
  const both = (words) => ({ kind: 'page', data: { parts: [{ id: 'w', kind: 'text', data: { text: words } }, { id: 'r', ...rows('Copy') }, { id: 'f', kind: 'comment', data: { prompt: 'Why?' } }] } });
  const r = await rig(t, { items: { x: both('one') } }); const page = await openPage(t, r);
  await page.getByLabel('Tick Copy').click(); await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('because');
  await page.getByRole('button', { name: 'Comment on Other' }).click(); await page.getByLabel('Your comment on Other').fill('keep');
  const next = both('two'); next.data.parts[1].data.rows.push({ id: 'c', name: 'Third' });
  await r.put({ x: next }); await page.getByText('two', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Still right|Discard/ }).count(), 0);
  await page.send(); await until('the message', () => r.cc.prompts().length === 1);
  assert.ok(!r.cc.prompts()[0].includes('['), r.cc.prompts()[0]);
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

// Rule: a component may do what it likes with the data and drafts it is given; what was sent, and what other parts get, stays.
test('a component that sorts, extends or edits what it was given works like any other, and what it holds can be sent', async (t) => {
  const Rank = `import { useAddress, useDraft } from '@surface/kit';
export default ({ data }) => { const ref = useAddress(); const [t, setT] = useDraft('ticks', ref); data.title = 'changed'; const rows = data.rows.sort((a, b) => b.score - a.score);
  const flip = (r) => { const next = t ?? { ref, label: 'Ranking', ids: [], rows: [] }; next.ids.push(r.id); next.rows.push(r.name); setT(next); };
  return <ul>{rows.map((r) => <li key={r.id}><label><input type="checkbox" checked={!!t?.ids.includes(r.id)} onChange={() => flip(r)} />{r.name}</label></li>)}</ul>; };`;
  const data = { rows: [{ id: 'low', name: 'Low', score: 1 }, { id: 'mid', name: 'Mid', score: 5 }, { id: 'high', name: 'High', score: 9 }] };
  const r = await rig(t); await r.put({ list: { kind: 'page', data: { parts: [{ id: 'one', kind: 'rank', data }, { id: 'raw', kind: 'raw', data }] } } }, { components: { Rank, Raw: 'export default ({ data }) => <pre>{data.rows.map((r) => r.id).join()} {data.title}</pre>;' } });
  const page = await openPage(t, r); await page.getByLabel('High').click(); await page.getByLabel('Low').click(); await confirmed(r);
  assert.equal((await page.locator('pre').innerText()).trim(), 'low,mid,high'); assert.equal(await page.locator('li').first().innerText(), 'High');
  assert.equal(await page.locator(':checked').count(), 2);
  await page.reload(); await page.getByLabel('High').waitFor(); await page.box.fill('hello'); await page.send();
  await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'hello\n\nTicked in "Ranking" (list/one): High, Low');
});

// Rule: words count as typed however a component keeps them; no agent has to say so.
test('text that the user typed in an agent-made form counts as typed, when it is stored by a button too; a value the button chose does not', async (t) => {
  const Form = (words) => `import { useState } from 'react'; import { useAddress, useDraft } from '@surface/kit';
export default () => { const ref = useAddress(); const [text, setText] = useState(''); const [, note] = useDraft('fields', ref + '/note'); const [, size] = useDraft('fields', ref + '/size');
  return <><p>${words}</p><textarea aria-label="Words" value={text} onChange={(e) => setText(e.target.value)} /><button onClick={() => note({ ref: ref + '/note', label: 'Note', value: text.trim() })}>Keep</button><button onClick={() => size({ ref: ref + '/size', label: 'Size', value: 'XL' })}>Big</button></>; };`;
  const r = await rig(t); await r.put({ f: { kind: 'form' } }, { components: { Form: Form('one') } });
  const page = await openPage(t, r); await page.getByLabel('Words').fill('mind the gap '); await page.getByRole('button', { name: 'Keep' }).click(); await page.getByRole('button', { name: 'Big' }).click(); await confirmed(r);
  await r.put(undefined, { components: { Form: Form('two') } }); await page.getByText('two').waitFor();
  await page.send(); await refused(page); await page.getByRole('button', { name: 'Send without this' }).click();
  await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], '"Note" (f/note) [written about an earlier version of it]: mind the gap');
});

// Rule: "Still right" sends what was on screen when it was pressed; what is gone can only be discarded; words can go out marked.
test('of several ticked rows only those that changed or went lose their tick, by name, and each is dealt with by itself', async (t) => {
  const table = (...names) => ({ kind: 'table', title: 'Cleanup', data: { tick: true, columns: [{ id: 'name', label: 'Name' }], rows: names.map(([id, name]) => ({ id, name })) } });
  const r = await rig(t, { items: { x: table(['a', 'Archive the logs'], ['b', 'Zip the rest'], ['c', 'Tell the team']) } }); const page = await openPage(t, r);
  for (const n of ['Tell the team', 'Archive the logs', 'Zip the rest']) await page.getByLabel(`Tick ${n}`).click();
  await r.put({ x: table(['a', 'Delete the logs'], ['c', 'Tell the team']) }); await page.getByText('Delete the logs', { exact: true }).waitFor();
  assert.deepEqual([await page.getByLabel('Tick Delete the logs').isChecked(), await page.getByLabel('Tick Tell the team').isChecked()], [false, true]);
  const changed = page.getByRole('status').filter({ hasText: '“Archive the logs”' }); const gone = page.getByRole('status').filter({ hasText: '“Zip the rest”' });
  assert.match(await changed.innerText(), /It now reads “Delete the logs”/); assert.match(await gone.innerText(), /was removed/);
  assert.equal(await gone.getByRole('button', { name: 'Still right' }).count(), 0);
  await gone.getByRole('button', { name: 'Discard' }).click(); await changed.getByRole('button', { name: 'Still right' }).click();
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'Ticked in "Cleanup" (x): Delete the logs, Tell the team');
});

test('a pick on a question that changed is named but not shown; a comment tells quietly that its text changed, and can be confirmed', async (t) => {
  const doc = (words) => ({ kind: 'page', data: { parts: [{ id: 'db', kind: 'text', title: 'The database', data: { text: words } }] } });
  const r = await rig(t, { items: { q: { kind: 'choice', data: ask('Archive it').data.parts[1].data }, d: doc('Back it up.') } }); const page = await openPage(t, r);
  await page.getByLabel('Archive it').click(); await page.getByRole('button', { name: 'Comment on The database' }).click(); const box = page.getByLabel('Your comment on The database'); await box.fill('yes');
  await r.put({ q: { kind: 'choice', data: ask('DELETE it').data.parts[1].data }, d: doc('Drop it.') }); await page.getByText('You had picked “Archive it”').waitFor();
  assert.equal(await page.locator(':checked').count(), 0);
  await box.fill('yes, do that'); await page.getByText('This changed since you wrote about it').waitFor(); // more typing does not make it new
  await page.getByRole('button', { name: 'Still right' }).click(); await page.getByText('This changed since you wrote about it').waitFor({ state: 'detached' });
  await page.getByLabel('DELETE it').click(); await page.send(); await until('the message', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /\(q\): DELETE it\n\nOn "The database" \(d\/db\): yes, do that$/);
});
