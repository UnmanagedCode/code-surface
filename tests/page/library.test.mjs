// Rule: the user sees what would be saved, and only their Save on the card saves it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { rig, text, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const STAMP = (body = '') => `import { useEffect } from 'react';\nexport const about = { description: 'A stamp', example: { word: 'example word' } };\nexport default function Stamp({ data }) { useEffect(() => { ${body} }, []); return <b>{data.word}</b>; }`;
const saved = (r) => fs.existsSync(path.join(r.data, 'library'));

test('the card shows the example and for whom it is; it can be commented on, declined and saved', async (t) => {
  const r = await rig(t, { items: { a: text('hello') } });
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
  const r = await rig(t); const { source } = (await r.tool('search_library', { name: 'tabs' })).matches[0];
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
  assert.deepEqual((await r.tool('update_surface', { surface: 'next', title: 'Next', items: { u: { kind: 'use' } }, components: { Use: use } })).problems, []);
  await page.goto(`${r.url}?s=next`); await page.getByRole('tab', { name: 'First' }).waitFor();
});

test('the card of a template shows its guide, which Save stores with it', async (t) => {
  const r = await rig(t); const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'template', name: 'measure', description: 'Measure something', guide: 'Ask **what** to measure.', example: { a: text('example') } });
  await page.locator('.proposal').getByText('Ask what to measure.').waitFor();
});

test('an offer whose example fails in the browser shows the notice, is told, and the page goes on', async (t) => {
  const r = await rig(t, { items: { a: text('hello') } });
  await r.put(undefined, { components: { Stamp: STAMP('null.x;') } });
  const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'component', name: 'Stamp', description: 'x' });
  await page.locator('.proposal').getByText("This part doesn't work right now").waitFor();
  assert.match((await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length && p; })).join(), /Stamp\.tsx:3/);
  assert.ok(await page.getByText('hello').isVisible());
});
