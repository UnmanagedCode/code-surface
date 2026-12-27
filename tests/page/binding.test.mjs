// Rule: a change to one piece of the context shows wherever that piece is bound and nowhere else: what the user has on another piece,
// their words, focus and what they sent, stays as it is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { plan, settle, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const LANES = [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }];
const CARDS = [{ id: 'c11', title: 'Import', lane: 'todo' }, { id: 'c12', title: 'Export', lane: 'todo' }];
const work = { kind: 'board', title: 'Work', bind: 'board' };
const table = (bind) => ({ kind: 'table', title: 'All', bind: { rows: bind }, settings: { columns: [{ id: 'title', label: 'Task' }] } });
const BOARD = { board: { lanes: LANES, cards: CARDS } };
const start = async (t, layout, set = BOARD, more = {}) => { const r = await rig(t); assert.deepEqual((await r.put(undefined, { layout, set, ...more })).problems, []); return { r, page: await openPage(t, r) }; };
const item = (page, name) => page.locator(`.item[data-ref="${name}"], [data-ref="${name}"]`).first();
const lane = (page, title) => page.getByLabel(`Lane of ${title}`, { exact: true });
const set = (r, pieces) => r.put(undefined, { set: pieces });

test('one piece in two components: a change shows in both, and each has a draft of its own', async (t) => {
  const { r, page } = await start(t, { work, all: table('board/cards') }); await lane(page, 'Export').waitFor();
  await item(page, 'work').getByRole('button', { name: 'Comment on Export' }).click(); await page.getByLabel('Your comment on Export').fill('on the board');
  await set(r, { 'board/cards/c12/title': 'Export all' });
  await item(page, 'work').getByText('Export all').first().waitFor(); await item(page, 'all').getByText('Export all').waitFor();
  assert.equal(await item(page, 'all').getByRole('textbox').count(), 0); await page.send(); await until('the message', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /^On "Export" \(work\/c12\) \[written about an earlier version of it\]: on the board$/);
});

test('an entry that changes beside a half-typed comment leaves the words, the focus and where they go', async (t) => {
  const { r, page } = await start(t, { work }); await item(page, 'work').getByRole('button', { name: 'Comment on Import' }).click();
  const box = page.getByLabel('Your comment on Import'); await box.pressSequentially('half a'); await set(r, { 'board/cards/c12/title': 'Export all' }); await page.getByText('Export all').first().waitFor();
  assert.ok(await box.evaluate((e) => e === document.activeElement)); await page.keyboard.type(' word'); assert.equal(await box.inputValue(), 'half a word');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Import" (work/c11): half a word');
});

test('a card that the user moved and sent stays there while others are written, until its own entry is, also with the same value', async (t) => {
  const { r, page } = await start(t, { work }); await lane(page, 'Export').selectOption('Done'); await page.send(); await until('the message', () => r.cc.prompts().length);
  await set(r, { 'board/cards/c11/title': 'Import all', 'board/cards/c13': { title: 'Print', lane: 'todo' } }); await page.getByText('Import all').first().waitFor(); assert.equal(await lane(page, 'Export').inputValue(), 'Done');
  await page.reload(); await lane(page, 'Export').waitFor(); assert.equal(await lane(page, 'Export').inputValue(), 'Done');
  await set(r, { 'board/cards/c12/lane': 'todo' }); await until('the answer', async () => await lane(page, 'Export').inputValue() === 'To do');
});

test('a card that the user moved and sent does not move the card of the same name of another board that takes its place', async (t) => {
  const { r, page } = await start(t, { work: { ...work, bind: 's1' } }, { s1: BOARD.board });
  await set(r, { s1: BOARD.board, s2: { lanes: LANES, cards: [{ id: 'c12', title: 'Another', lane: 'todo' }] } }); await lane(page, 'Export').selectOption('Done'); await page.send(); await until('the message', () => r.cc.prompts().length);
  await r.put(undefined, { layout: { work: { ...work, bind: 's2' } } }); await lane(page, 'Another').waitFor(); assert.equal(await lane(page, 'Another').inputValue(), 'To do');
});

const TICK = `import { Card, useAddress, useDraft } from '@surface/kit';
export default function Task({ data }) { const ref = useAddress(); const [on, set] = useDraft('ticks', ref);
  return <Card><label><input type="checkbox" checked={!!on} onChange={(e) => set(e.target.checked ? { ref, label: data.title } : null)} /> {data.title}</label></Card>; }`;
test('with one component per entry a tick stands while another entry changes, and goes when its own does', async (t) => {
  const { r, page } = await start(t, { list: { kind: 'page', parts: [{ each: 'board/cards', kind: 'task' }] } }, BOARD, { components: { Task: TICK } });
  const box = (name) => page.getByRole('checkbox', { name }); await box('Import').check(); await set(r, { 'board/cards/c12/title': 'Export all' }); await box('Export all').waitFor(); assert.ok(await box('Import').isChecked());
  await set(r, { 'board/cards/c11/title': 'Import all' }); await box('Import all').waitFor(); assert.ok(!await box('Import all').isChecked());
});

test('a component of an agent draws the parts that the layout names, with <Parts>', async (t) => {
  const Shell = `import { Parts } from '@surface/kit';\nexport const fields = { head: 'text', parts: 'any' };\nexport default ({ data }) => <main-ish><h3>{data.head}</h3><Parts parts={data.parts} /></main-ish>;`;
  const { r, page } = await start(t, { s: { kind: 'shell', bind: 'shell', parts: [{ id: 'one', kind: 'text', bind: 'note' }, { each: 'notes' }] } }, { shell: { head: 'Head', note: { text: 'first note' }, notes: [{ id: 'n1', kind: 'text', title: 'Mine', data: { text: 'own kind' } }] } }, { components: { Shell } });
  for (const words of ['Head', 'first note', 'Mine', 'own kind']) await item(page, 's').getByText(words, { exact: true }).waitFor();
  await set(r, { 'shell/note/text': 'second note' }); await page.getByText('second note').waitFor(); await item(page, 's/one').getByRole('button', { name: /^Comment/ }).waitFor();
});

test('what has no data yet says what it waits for, and the content comes in its place', async (t) => {
  const late = { kind: 'text', title: 'Later', bind: 'late' }; const layout = { late, p: { kind: 'page', title: 'Report', parts: [{ id: 'in', title: 'Inside', kind: 'text', bind: { text: 'deep/words' } }, { each: 'found', kind: 'text' }] } };
  const { r, page } = await start(t, layout, {}); const waits = page.getByText('Waiting for content.'); await until('all three', async () => await waits.count() === 3);
  await item(page, 'late').getByText('Later').waitFor(); await item(page, 'p').getByText('Inside').waitFor();
  await set(r, { late: { text: 'here now' }, deep: { words: 'inside now' }, found: [{ id: 'f1', text: 'found one' }] });
  for (const [ref, words] of [['late', 'here now'], ['p/in', 'inside now'], ['p/f1', 'found one']]) await item(page, ref).getByText(words).waitFor(); assert.equal(await waits.count(), 0);
  const { file } = r.file('w.txt', ''); fs.rmSync(file.path);
  await r.put(undefined, { layout: { w: { kind: 'text', bind: { text: 'filed' } } }, sources: { filed: { file } } }); await page.getByText('Waiting for a file to be written.').waitFor(); fs.writeFileSync(file.path, 'from the file'); await page.getByText('from the file').waitFor();
});

test('on a finished surface what never got its data says so', async (t) => {
  const { r, page } = await start(t, { late: { kind: 'text', bind: 'late' } }, {}); await page.getByText('Waiting for content.').waitFor(); await r.put(undefined, { finished: true }); await page.getByText('This was never filled in.').waitFor();
});

test('a plan whose layout stands already is approved after a block that sets one step', async (t) => {
  const { data, ...node } = plan(); const { r, page } = await start(t, { p: { ...node, bind: 'plan' } }, { plan: data }); assert.ok(await page.getByRole('button', { name: 'Approve' }).isDisabled());
  await r.cc.turn(() => r.cc.plan('Go on\n```surface\n{"set":{"plan/items/two/title":"Another step"}}\n```\n')); await settle(); await page.getByText('Another step').first().waitFor();
  await page.getByRole('button', { name: 'Approve' }).click(); await until('the approval', () => r.cc.prompts().some((x) => x.startsWith('I approve')));
});
