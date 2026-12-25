// Rule: data in the checked-in format, and components written for its import names, go on working in every later version;
// data in a newer format is left as it is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../server.js';
import { rig, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const FORMAT_1 = fileURLToPath(new URL('../fixtures/format-1', import.meta.url));
/** A rig on a copy of the store, changed by `edit` before the backend reads it. */
async function on(t, edit = () => {}) {
  const r = await rig(t);
  await r.stop();
  fs.rmSync(r.data, { recursive: true }); fs.cpSync(FORMAT_1, r.data, { recursive: true });
  edit(r.data);
  await r.boot();
  return r;
}
const change = (file, patch) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...patch }));
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => [f, fs.readFileSync(f, 'utf8')]));

test('a surface in format 1 is shown as it was left, and its component runs', async (t) => {
  const r = await on(t);
  const page = await openPage(t, r);
  for (const s of ['From format 1', 'kept text', 'effects ran', 'Low mark', 'a part', 'You answered:']) await page.getByText(s).first().waitFor();
  assert.deepEqual(r.view().order.slice(0, 3), ['a', 'q', 'm']);
  await until('every item to be confirmed', () => Object.values(r.view().items).every((i) => !i.unconfirmed && !i.gap));
  await page.locator('.proposal').getByText('Offered again').waitFor();
  assert.equal(await page.getByText('This part is not ready yet').count(), 0);
});

test('library entries of api 1 are found and draw on another surface', async (t) => {
  const r = await on(t);
  r.cc.others.push({ ...r.cc.row, id: 'inst-2', sessionId: 'sess2' });
  const v = await r.tool('update_surface', { surface: 'new', title: 'New', template: 'measure', items: { m: { kind: 'meter', data: { value: 1, marks: [] } } } }, { sessionId: 'sess2' });
  assert.deepEqual([v.error, v.problems], [undefined, []]);
  assert.equal((await r.tool('search_library', { name: 'measure' })).matches[0].guide, 'Ask what to measure.');
});

test('a surface and a library entry of a newer format are left untouched, and the others work', async (t) => {
  const made = (data) => {
    fs.cpSync(path.join(data, 'surfaces/demo'), path.join(data, 'surfaces/later'), { recursive: true });
    change(path.join(data, 'surfaces/later/surface.json'), { format: 99 });
    change(path.join(data, 'library/all/components/Meter/1/entry.json'), { api: 99 });
  };
  let before;
  const r = await on(t, (data) => { made(data); before = { ...all(path.join(data, 'surfaces/later')), ...all(path.join(data, 'library')) }; });
  assert.ok(r.view().items.a);
  r.cc.others.push({ ...r.cc.row, id: 'inst-2', sessionId: 'sess2' });
  assert.match((await r.tool('update_surface', { surface: 'later', title: 'Mine', items: {} }, { sessionId: 'sess2' })).error, /newer version/);
  assert.ok(!(await r.tool('search_library', {})).matches.some((m) => m.name === 'meter'));
  const list = await (await fetch(`${r.url}api/surfaces`)).json();
  assert.match(JSON.stringify(list), /later/);
  assert.deepEqual({ ...all(path.join(r.data, 'surfaces/later')), ...all(path.join(r.data, 'library')) }, before);
});

test('a store of a newer format: the backend says so and writes nothing', async (t) => {
  const r = await rig(t); await r.stop();
  const dir = path.join(r.dir, 'newer'); fs.cpSync(FORMAT_1, dir, { recursive: true }); change(path.join(dir, 'store.json'), { format: 99 });
  const before = all(path.join(dir, 'surfaces'));
  await assert.rejects(startServer({ port: 0, ccUrl: r.cc.url, dataDir: dir }), /newer version of this plugin/);
  assert.deepEqual(all(path.join(dir, 'surfaces')), before);
});
