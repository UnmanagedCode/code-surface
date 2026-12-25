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

test('an offer whose example fails in the browser is withdrawn and told, and the page goes on', async (t) => {
  const r = await rig(t, { items: { a: text('hello') }, options: { leaseMs: 1500 } });
  await r.put(undefined, { components: { Stamp: STAMP('null.x;') } });
  const page = await openPage(t, r);
  await r.tool('propose_save', { type: 'component', name: 'Stamp', description: 'x' });
  await until('the withdrawal', () => !r.view().proposals.length);
  assert.match((await r.quiet()).problems.join(), /Stamp\.tsx:3.*withdrawn/s);
  assert.ok(await page.getByText('hello').isVisible());
  assert.equal(await page.getByText(/Cannot read/).count(), 0);
});
