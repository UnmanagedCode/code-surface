// docs/authoring.md is all a conductor reads: every example in it must work exactly as written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { BUILT_IN_KINDS } from './kinds.mjs';
import { rig, until } from './rig.mjs';

const guide = fs.readFileSync(new URL('../docs/authoring.md', import.meta.url), 'utf8');
const examples = Object.fromEntries([...guide.matchAll(/^### (\S+)\n[\s\S]*?^```json\n([\s\S]*?)^```/gm)].map((m) => [m[1], JSON.parse(m[2])]));

test('there is a working example of every kind, and none needs more than the guide says', async (t) => {
  assert.deepEqual(Object.keys(examples).sort(), [...BUILT_IN_KINDS].sort());
  const files = Object.fromEntries(Object.entries(examples).map(([k, v]) => [`${k}.json`, v]));
  files['route.json'] = { kind: 'route', version: 1, data: { stops: [{ id: 'x', name: 'Harbour' }] } };
  const r = await rig(t, { files });
  fs.writeFileSync(path.join(r.surfaceDir, 'chart.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  r.write('../_components/route.js', /```js\n([\s\S]*?)```/.exec(guide)[1]);
  const block = /````markdown\n([\s\S]*?)````/.exec(guide)[1].replace('pick-a-store', 'demo');
  r.cc.turn(block);
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${r.url}?s=demo`);
  await page.locator('.diagram svg').waitFor({ timeout: 15000 });
  await page.getByText('Harbour').waitFor();
  await page.getByText('Benchmarks are done.').waitFor();
  await until('everything to load', async () => !(await page.getByText('Loading…').count()));
  assert.equal(await page.locator('.fallback').count(), 0, await page.locator('.fallback').allInnerTexts().then((x) => x.join('\n')));
  assert.equal(await page.locator('.item').count(), Object.keys(files).length + 1);
});
