// Rule: a component may load any library and data from the web. What fails to download shows in that component only.
// The web is a stand-in: requests to https addresses are answered by the test, under the page's real policy.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rig, text, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const CHART = `import { useEffect, useState } from 'react';
import { useAddress, useDraft, useLibrary } from '@surface/kit';
import { Input } from '@surface/ui';
export default function Chart() {
  const ref = useAddress(); const [f, set] = useDraft('fields', ref);
  const { lib, status } = useLibrary('https://esm.example/bars@1.2.3', { styles: 'https://esm.example/bars@1.2.3/style.css' });
  const [data, setData] = useState(null);
  useEffect(() => { fetch('https://data.example/load.json').then((r) => r.json()).then(setData, () => setData('none')); }, []);
  return <div><Input aria-label="Name" value={f?.value ?? ''} onChange={(e) => set({ ref, label: 'Name', value: e.target.value })} />
    {status}{lib && <lib.Bars values={Array.isArray(data) ? data : []} />}<i>{data === 'none' ? 'no data' : ''}</i></div>;
}`;
// A module that shares the page's React, as a library built with react as an external does.
const LIB = `import { useState, createElement } from 'react';\nexport function Bars({ values }) { const [n] = useState(values.length); return createElement('p', { className: 'bars' }, 'bars: ' + values.join('+')); }`;
const web = (state) => async (page) => {
  await page.route(/^https:/, (route) => {
    const url = route.request().url(); state.seen.push(url);
    if (state.down) return route.abort();
    const headers = { 'access-control-allow-origin': '*' };
    if (url.endsWith('load.json')) return route.fulfill({ json: [3, 4], headers });
    if (url.endsWith('.css')) return route.fulfill({ body: '.bars { color: rgb(1, 2, 3); }', contentType: 'text/css', headers });
    if (url.endsWith('old.js')) return route.fulfill({ body: 'window.OldLib = { say: () => "from a script" };', contentType: 'text/javascript', headers });
    return route.fulfill({ body: LIB, contentType: 'text/javascript', headers });
  });
};

test('a library at an exact version, its styles and data from another site work, with the page\'s own React', async (t) => {
  const r = await rig(t); const state = { seen: [], down: false };
  assert.deepEqual((await r.put({ c: { kind: 'chart' } }, { components: { Chart: CHART } })).problems, [], 'the trial before publishing does not mind');
  const page = await openPage(t, r, { init: web(state) });
  await page.getByText('bars: 3+4').waitFor();
  assert.equal(await page.locator('.bars').evaluate((e) => getComputedStyle(e).color), 'rgb(1, 2, 3)');
  await until('the confirmation', () => !r.view().items.c.unconfirmed);
  assert.deepEqual(page.errors.filter((e) => !/404/.test(e)), [], 'the policy refused nothing');
  assert.deepEqual((await r.quiet()).problems, []);
});

test('a download that fails shows in that component only, loses no input, is told to the session, and can be tried again', async (t) => {
  const r = await rig(t); const state = { seen: [], down: true };
  await r.put({ a: text('neighbour'), c: { kind: 'chart' } }, { components: { Chart: CHART }, order: ['a', 'c'] });
  const page = await openPage(t, r, { init: web(state) });
  await page.getByText('could not be downloaded').waitFor();
  await page.getByText('no data').waitFor();
  await page.getByLabel('Name').fill('still here');
  assert.ok(await page.getByText('neighbour').isVisible());
  await until('the confirmation: it draws, so it stays', () => !r.view().items.c.unconfirmed);
  assert.match((await r.quiet()).problems.join(), /bars@1\.2\.3 could not be loaded/);
  state.down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('bars:').waitFor();
  assert.equal(await page.getByLabel('Name').inputValue(), 'still here');
});

test('a script that sets a global works the same way, and a slow download is not a hang', async (t) => {
  const r = await rig(t, { options: { leaseMs: 1000 } }); const state = { seen: [], down: false };
  await r.put({ o: { kind: 'old' } }, { components: { Old: `import { useLibrary } from '@surface/kit';\nexport default () => { const { lib, status } = useLibrary('https://cdn.example/old.js', { global: 'OldLib' }); return <div>{status}{lib && <b>{lib.say()}</b>}</div>; };` } });
  const page = await openPage(t, r, { init: async (p) => { await web(state)(p); await p.route('https://cdn.example/old.js', async (route) => { await new Promise((d) => setTimeout(d, 2500)); return route.fallback(); }); } });
  await page.getByText('from a script').waitFor({ timeout: 8000 });
  await until('the confirmation', () => !r.view().items.o.unconfirmed);
  assert.deepEqual((await r.quiet()).problems, []);
});

test('a library that never returns after it arrived is caught like any endless loop', async (t) => {
  const r = await rig(t, { options: { leaseMs: 1500 } });
  await r.put({ o: { kind: 'old' } }, { components: { Old: `import { useLibrary } from '@surface/kit';\nexport default () => { const { lib, status } = useLibrary('https://cdn.example/x.js'); if (lib) for (;;) {} return <div>{status}</div>; };` } });
  await openPage(t, r, { wait: false, init: web({ seen: [], down: false }) });
  await until('the item to be given up', () => r.view().items.o.gap, 8000);
  const next = await openPage(t, r);
  await next.getByText('This part is not ready yet').waitFor();
});
