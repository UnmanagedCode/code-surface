// A workshop on the built runtime with its own cache, and components written the way an agent writes them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkshop } from '../../src/workshop/index.js';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export function shop(t, options = {}) {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-shop-'));
  const w = createWorkshop({ nodeDir: path.join(root, 'frontend/dist-node'), srcDir: path.join(root, 'frontend/src'), cacheDir, ...options });
  t.after(() => { w.close(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
  return Object.assign(w, { cacheDir });
}
export const hashOf = (source) => crypto.createHash('sha256').update(source).digest('hex').slice(0, 12);
export const built = (sources) => Object.fromEntries(Object.entries(sources).map(([n, source]) => [n, { hash: hashOf(source), source }]));
export const versions = (sources) => Object.fromEntries(Object.entries(sources).map(([n, s]) => [n, hashOf(s)]));
/** Tries out one component, drawn once with `data`. */
export const draw = (w, name, source, data = {}, kind = name.toLowerCase()) => w.tryOut({ components: built({ [name]: source }), items: [{ address: 'it', spec: { kind, data }, versions: versions({ [name]: source }) }] });
