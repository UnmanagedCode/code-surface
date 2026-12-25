import fs from 'node:fs';
/** One built-in kind per file, and the page's own list must agree. */
export const BUILT_IN_KINDS = fs.readdirSync(new URL('../public/components/', import.meta.url)).map((f) => f.replace(/\.js$/, ''));
const listed = [.../BUILT_IN = \[([^\]]*)\]/.exec(fs.readFileSync(new URL('../public/surface.js', import.meta.url), 'utf8'))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
if (JSON.stringify([...listed].sort()) !== JSON.stringify([...BUILT_IN_KINDS].sort())) throw new Error('BUILT_IN in public/surface.js does not match public/components/');
