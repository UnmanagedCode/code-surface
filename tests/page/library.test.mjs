// Rule: the user sees what would be saved, and only their Save on the card saves it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { rig as plain, sent, settle, text, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const STAMP = (body = '') => `import { useEffect } from 'react';\nexport const about = { description: 'A stamp', example: { word: 'example word' } };\nexport default function Stamp({ data }) { useEffect(() => { ${body} }, []); return <b>{data.word}</b>; }`;
const saved = (r) => fs.existsSync(path.join(r.data, 'library'));

test('the card shows the example and for whom it is; it can be commented on, declined and saved', async (t) => {
  const r = await rig(t, { offers: true, items: { a: text('hello') } });
  await r.put(undefined, { components: { Stamp: STAMP() } });
  const page = await openPage(t, r);
  const offer = () => r.tool('propose_save', { type: 'component', name: 'Stamp', description: 'Marks what is done' });
  await offer();
  const card = page.locator('.proposal');
  for (const s of ['example word', 'Marks what is done', 'A component for all projects']) await card.getByText(s).waitFor();
  await card.getByRole('button', { name: 'Not now' }).click();
  await card.waitFor({ state: 'detached' });
  assert.equal(saved(r), false);
  await offer();
  await card.getByRole('button', { name: /^Comment on Proposal/ }).click();
  await page.getByLabel(/^Your comment on Proposal/).fill('call it Seal');
  await page.send(); await until('the comment', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /call it Seal/);
  assert.equal(saved(r), false);
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await card.waitFor({ state: 'detached' });
  assert.ok(saved(r));
});

// Rule: a component is saved with an example only if it draws a kind; a file of parts is saved as it is.
test('a file that only exports parts is offered by their names, saved, found, and used on a new surface', async (t) => {
  const r = await rig(t, { offers: true }); const { source } = (await r.tool('search_library', { name: 'tabs' })).matches[0];
  await r.put(undefined, { components: { MyTabs: source } }); const page = await openPage(t, r);
  assert.match((await r.tool('propose_save', { type: 'component', name: 'MyTabs', description: ' ' })).error, /what it is for/);
  assert.ok((await r.tool('propose_save', { type: 'component', name: 'MyTabs', description: 'Folders with squared corners' })).proposal);
  const card = page.locator('.proposal'); await card.getByText('Tabs, TabsList, TabsTrigger, TabsContent').waitFor();
  await page.reload(); await card.getByRole('button', { name: 'Save', exact: true }).click(); await card.waitFor({ state: 'detached' });
  assert.deepEqual((await r.tool('search_library', { query: 'squared corners' })).matches.map((m) => m.name), ['my-tabs']);
  const { text: full } = await r.tool('search_library', { name: 'my-tabs' }, { format: 'text' });
  assert.ok(full.includes(`Import from '@surface/components/MyTabs'. Source:\n${source}`));
  await r.tool('update_surface', { finished: true });
  const use = `import { Tabs, TabsList, TabsTrigger } from '@surface/components/MyTabs';\nexport default () => <Tabs><TabsList><TabsTrigger value="a">First</TabsTrigger></TabsList></Tabs>;`;
  assert.deepEqual((await r.tool('update_surface', { surface: 'next', title: 'Next', ...sent({ u: { kind: 'use' } }), components: { Use: use } })).problems, []);
  await page.goto(`${r.url}?s=next`); await page.getByRole('tab', { name: 'First' }).waitFor();
});

test('the card of a template shows its guide, which Save stores with it', async (t) => {
  const r = await rig(t, { offers: true }); const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'template', name: 'measure', description: 'Measure something', guide: 'Ask **what** to measure.', layout: { a: { kind: 'text', bind: 'a' } }, context: { a: { text: 'example' } } });
  await page.locator('.proposal').getByText('Ask what to measure.').waitFor();
  assert.equal(await page.locator('.proposal').getByText('a place for your conductor').count(), 0);
});

test('the card of a template shows its example, the words that stay the same, the components it brings and its guide, and nothing of the surface\'s data', async (t) => {
  const r = await rig(t, { offers: true, items: { a: { kind: 'text', title: 'Every time', data: { text: 'secret of this job' } }, q: { kind: 'ask', bind: '$ask' } } });
  await r.put({ g: { kind: 'gauge', data: { word: 'secret number' } } }, { components: { Gauge: STAMP().replace('Stamp', 'Gauge') } });
  const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'template', name: 'measure', description: 'Measure something', guide: 'Ask first.', context: { a: { text: 'made-up words' }, g: { word: 'made-up number' } } });
  const card = page.locator('.proposal');
  for (const s of ['made-up words', 'made-up number', 'The same for every job, so none of it should be about this one: “Every time”.', 'It has a place for your conductor’s questions.', 'It brings its own components: Ask, Gauge.', 'Ask first.']) await card.getByText(s).first().waitFor();
  assert.doesNotMatch(await card.innerText(), /secret/);
});

test('an offer whose example fails in the browser shows the notice, is told, and the page goes on', async (t) => {
  const r = await rig(t, { offers: true, items: { a: text('hello') } });
  await r.put(undefined, { components: { Stamp: STAMP('null.x;') } });
  const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'component', name: 'Stamp', description: 'x' });
  await page.locator('.proposal').getByText("This part doesn't work right now").waitFor();
  assert.match((await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length && p; })).join(), /Stamp\.tsx:3/);
  assert.ok(await page.getByText('hello').isVisible());
});

// Pins: where an offer shows is the conductor's to say, and what is only an example takes nothing from the page.
test('an offer shows only where a save-offer item is; the bar in the example of a template does not hide what the page says', async (t) => {
  const r = await plain(t, { items: { a: text('hello') } }); const page = await openPage(t, r, { wait: false }); await page.getByText('hello').waitFor();
  const layout = { a: null, b: { kind: 'message-bar' }, s: { kind: 'top-strip' } };
  await r.tool('propose_save', { type: 'template', name: 'measure', description: 'Measure something', guide: 'Ask.', layout });
  await settle(); assert.equal((await page.locator('body').innerText()).trim(), 'hello');
  await r.put({ offers: { kind: 'save-offer' } }); const card = page.locator('.proposal'); await card.locator('footer').waitFor();
  const inside = await card.evaluate((c) => { const o = c.getBoundingClientRect(); return [...c.querySelectorAll('header, footer')].every((e) => { const b = e.getBoundingClientRect(); return b.top >= o.top && b.bottom <= o.bottom && b.right <= o.right; }); }); assert.ok(inside, 'its bars stay in the example');
  await r.cc.turn(r.quiet); await settle(); r.cc.set({ status: 'turn' }); r.cc.end({ isError: true, subtype: 'error_during_execution' });
  await page.locator('.message').getByText('The last turn failed').waitFor();
  await card.getByRole('button', { name: 'Save', exact: true }).click(); await card.waitFor({ state: 'detached' }); await page.getByText('Saved “measure” for all projects.').waitFor();
});

test('a ready-made kind that a component draws by its name comes with it, also inside a closed dialog', async (t) => {
  const Gate = `import { Draw } from '@surface/kit';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@surface/components/Dialog';
export default function Gate() { return <Dialog><DialogTrigger>Details</DialogTrigger><DialogContent><DialogTitle>Details</DialogTitle>
  <Draw kind="form" data={{ fields: [{ id: 'owner', label: 'Owner', type: 'text' }] }} /></DialogContent></Dialog>; }`;
  const r = await rig(t); assert.deepEqual((await r.put({ x: { kind: 'gate' } }, { components: { Gate } })).problems, []);
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Details' }).click(); await page.getByRole('dialog').getByLabel('Owner', { exact: true }).waitFor();
});
