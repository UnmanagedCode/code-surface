// Runs after both Vite builds: the stylesheet of a page with built-in components only, and what the backend reads
// about them, so that opening such a page needs no compiler.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BUILT_IN } from '../shared/names.js';
import { sheet, shipped } from '../src/workshop/styles.js';

const front = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend');
const src = path.join(front, 'src'); const dist = path.join(front, 'dist'); const node = path.join(front, 'dist-node');
const classes = shipped(src);
fs.writeFileSync(path.join(node, 'classes.json'), JSON.stringify({ classes }));
fs.writeFileSync(path.join(dist, 'styles.css'), await sheet(src, classes));
const { abouts } = await import(pathToFileURL(path.join(node, 'trial.js')).href);
const differ = [...new Set([...BUILT_IN, ...Object.keys(abouts)])].filter((n) => !BUILT_IN.includes(n) || !Object.hasOwn(abouts, n));
if (differ.length) throw new Error(`BUILT_IN in shared/names.js and frontend/src/components/index.ts do not name the same kinds: ${differ.join(', ')}`);
const hash = crypto.createHash('sha256');
for (const dir of [dist, node]) for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== 'about.json').map((e) => path.join(e.parentPath, e.name)).sort()) hash.update(path.relative(front, f)).update(fs.readFileSync(f));
fs.writeFileSync(path.join(node, 'about.json'), JSON.stringify({ build: hash.digest('hex').slice(0, 12), abouts }));
process.exit(0); // React's renderer keeps a channel open
