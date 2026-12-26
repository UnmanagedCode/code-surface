// Rule: what a Send would carry is worked out once for each change, however many fields a form has and however many ask.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';

const SRC = fileURLToPath(new URL('../../frontend/src/', import.meta.url));
/** The page's own state modules, as one module for Node. */
async function modules(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-state-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const file = path.join(dir, 'state.mjs');
  const bundle = await rolldown({ input: 'state', platform: 'node', resolve: { alias: { '@': SRC } }, plugins: [{ name: 'state', resolveId: (id) => (id === 'state' ? id : null), load: (id) => (id === 'state' ? ['drafts', 'entries', 'offered', 'page'].map((n) => `export * as ${n} from ${JSON.stringify(path.join(SRC, `state/${n}.ts`))};`).join('\n') : null) }] });
  await bundle.write({ file, format: 'esm' }); await bundle.close(); return import(pathToFileURL(file));
}

test('200 fields that each say their options in one drawing are told as one change, and nothing is worked out again without one', async (t) => {
  const { drafts, entries, offered, page } = await modules(t); const ids = Array.from({ length: 200 }, (_, i) => `x/f${i}`);
  const shown = (key) => ({ keys: { x: key }, entries: Object.fromEntries([['x', key], ...ids.map((id) => [id, 'same'])]) }); const show = (key) => page.setState({ name: 'demo', items: { x: { kind: 'form', data: {}, components: {}, ...shown(key) } } });
  drafts.load('demo'); show('k1'); for (const id of ids) entries.enter('fields', id, { label: id, value: 'Beta', option: true }, shown('k1'));
  let told = 0; const seen = new Set(); const look = () => { for (let i = 0; i < 50; i++) seen.add(entries.pending()); }; offered.watchOffered(() => { told++; look(); });
  const draw = async (key) => { show(key); for (const id of ids) offered.tellOptions(new Map([[id, { key, list: ['Alpha', 'Beta'] }]])); await null; };
  await draw('k1'); assert.deepEqual([told, seen.size], [1, 1]); await draw('k2'); assert.deepEqual([told, seen.size], [2, 2]);
  await draw('k2'); assert.equal(told, 2, 'the same said again is no change'); page.setState({ point: true }); look(); assert.ok(seen.size <= 3); const now = entries.pending(); page.setState({ point: false }); assert.equal(entries.pending(), now);
  assert.equal(now.fields.length, 200); offered.tellOptions(new Map([[ids[0], { key: 'k2', list: ['Alpha'] }]])); assert.equal(entries.pending().fields.length, 199, 'also before the others are told'); drafts.set('fields', ids[1], null); assert.equal(entries.pending().fields.length, 198);
});
