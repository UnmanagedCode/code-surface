// Rule: code-conductor accepts the manifest, every tool in it has a handler and answers in its own schema, and installing
// the plugin runs no script of a package.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { choice, rig, text } from '../rig.mjs';
import { checkSchema, validate } from '../schema.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const manifest = json('conductor.plugin.json');
const { tools } = manifest.mcp;
const KEYS = ['type', 'description', 'enum', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'items', 'default'];

test('identity, and input schemas in the flat form that cc accepts', () => {
  assert.deepEqual([manifest.id, manifest.pluginApi, manifest.version, manifest.mcp.endpoint], ['code-surface', 1, json('package.json').version, '/api/mcp']);
  for (const { name, description, audience, inputSchema: s } of tools) {
    assert.ok(description && audience === 'conductor', name);
    for (const [prop, def] of Object.entries(s.properties)) {
      assert.deepEqual(Object.keys(def).filter((k) => !KEYS.includes(k)), [], `${name}.${prop}`);
      if (def.items) assert.deepEqual(Object.keys(def.items).filter((k) => !['type', 'description'].includes(k)), [], `${name}.${prop}.items`);
    }
    for (const p of s.required) assert.ok(s.properties[p], `${name} requires ${p}`);
  }
  for (const t of tools) checkSchema(t.outputSchema, t.name);
});

test('every tool has a handler and the other way round, and answers in its schema', async (t) => {
  const r = await rig(t, { items: { q: choice(), a: text('a') } });
  assert.deepEqual(Object.keys(r.app.tools).sort(), tools.map((x) => x.name).sort());
  const call = { update_surface: { no_change: true }, read_surface: { context: ['a'] }, search_library: {}, propose_save: { type: 'template', name: 'x', description: 'x', guide: 'x', layout: { a: { kind: 'text', bind: 'a' } }, context: { a: { text: 'a' } } } };
  for (const x of tools) assert.deepEqual(validate(x.outputSchema, await r.tool(x.name, call[x.name])), [], x.name);
  assert.deepEqual(validate(tools.find((x) => x.name === 'read_surface').outputSchema, await r.tool('read_surface')), []);
});

test('files the manifest names exist', () => {
  for (const c of [manifest.conventions ?? []].flat()) assert.ok(fs.existsSync(path.join(ROOT, c.file ?? c.path)), JSON.stringify(c));
});

test('no package that is installed with the plugin has an install script', () => {
  const dir = path.join(ROOT, 'node_modules');
  const lock = JSON.parse(fs.readFileSync(path.join(dir, '.package-lock.json'), 'utf8')).packages;
  assert.deepEqual(Object.entries(lock).filter(([, p]) => p.hasInstallScript && !p.os).map(([n]) => n), []);
});
