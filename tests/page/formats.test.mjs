// Rule: a store in the checked-in format, and components written for its import names, go on working in every later
// version; a store of a newer format is left as it is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../server.js';
import { rig, sent } from '../rig.mjs';
import { openPage } from './browser.mjs';

const FORMAT_1 = fileURLToPath(new URL('../fixtures/format-1', import.meta.url));
/** A rig on a copy of the store. */
async function on(t) {
  const r = await rig(t);
  await r.stop();
  fs.rmSync(r.data, { recursive: true }); fs.cpSync(FORMAT_1, r.data, { recursive: true });
  await r.boot();
  return r;
}
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => [f, fs.readFileSync(f, 'utf8')]));

test('a surface in format 1 shows its items and nothing beside them, and its component runs', async (t) => {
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
  const v = await r.tool('update_surface', { surface: 'new', title: 'New', template: 'measure', ...sent({ m: { kind: 'meter', data: { value: 1, marks: [] } } }) }, { sessionId: 'sess2' });
  assert.deepEqual([v.error, v.problems], [undefined, []]);
  assert.equal((await r.tool('search_library', { name: 'measure' })).matches[0].guide, 'Ask what to measure.');
});

for (const [which, version, says] of [['a newer', '{"format":99}', /newer version of this plugin/], ['no', '{}', /format that this plugin does not know/]]) test(`a store of ${which} format: the backend says so and writes nothing`, async (t) => {
  const r = await rig(t); await r.stop();
  const dir = path.join(r.dir, 'other'); fs.cpSync(FORMAT_1, dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'store.json'), version);
  const before = all(path.join(dir, 'surfaces'));
  await assert.rejects(startServer({ port: 0, ccUrl: r.cc.url, dataDir: dir }), says);
  assert.deepEqual(all(path.join(dir, 'surfaces')), before);
});
