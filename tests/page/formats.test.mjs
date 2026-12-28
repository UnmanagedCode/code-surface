// Rule: a store in the checked-in format, and components written for its import names, go on working in every later
// version; a store of another format is left as it is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../server.js';
import { rig } from '../rig.mjs';
import { openPage } from './browser.mjs';

const FORMAT_2 = fileURLToPath(new URL('../fixtures/format-2', import.meta.url));
/** A rig on a copy of the store. */
async function on(t) {
  const r = await rig(t);
  await r.stop();
  fs.rmSync(r.data, { recursive: true }); fs.cpSync(FORMAT_2, r.data, { recursive: true });
  await r.boot();
  return r;
}
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => [f, fs.readFileSync(f, 'utf8')]));

test('a stored surface shows its items and nothing beside them, and its component runs', async (t) => {
  const r = await on(t);
  const page = await openPage(t, r, { wait: false });
  for (const s of ['kept text', 'effects ran', 'Low mark', 'a part', 'You answered:']) await page.getByText(s).first().waitFor();
  assert.deepEqual([r.view().order, r.said('q')], [['a', 'q', 'm', 'p'], 'SQLite']);
  assert.deepEqual([await page.locator('[data-dock] *, .proposal').count(), r.view().proposals.length], [0, 1], 'what no item asks for is not there');
  assert.equal(await page.getByText("This part doesn't work").count(), 0);
});

test('its library entries are found and draw on another surface', async (t) => {
  const r = await on(t);
  r.cc.others.push({ ...r.cc.row, id: 'inst-2', sessionId: 'sess2' });
  const call = (a) => r.tool('update_surface', { surface: 'new', ...a }, { sessionId: 'sess2' });
  const up = await call({ title: 'New', template: 'measure' });
  assert.deepEqual([up.error, up.no_data], [undefined, ['m (meter) takes "set": {"m": {value: number, marks: []}}']]);
  const v = await call({ set: { m: { value: 1, marks: [] } } });
  assert.deepEqual([v.error, v.problems, v.no_data], [undefined, [], []]);
  assert.equal((await r.tool('search_library', { name: 'measure' })).matches[0].guide, 'Ask what to measure.');
});

for (const [which, version, says] of [['an older', '{"format":1}', /in format 1, which this version does not read\. Move that directory's content aside/], ['a newer', '{"format":99}', /newer version of this plugin/], ['no', '{}', /format that this plugin does not know/]]) test(`a store of ${which} format: the backend says so and writes nothing`, async (t) => {
  const r = await rig(t); await r.stop();
  const dir = path.join(r.dir, 'other'); fs.cpSync(FORMAT_2, dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'store.json'), version);
  const before = all(dir);
  await assert.rejects(startServer({ port: 0, ccUrl: r.cc.url, dataDir: dir }), says);
  assert.deepEqual([all(dir), fs.readdirSync(dir).sort()], [before, ['library', 'store.json', 'surfaces']]);
});
