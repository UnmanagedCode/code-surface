// Rule: whatever a component does, the workshop says what is wrong and where, and the next job works.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { WorkshopError } from '../../src/workshop/index.js';
import { built, draw, shop, versions } from './shop.mjs';

const GOOD = `import { Part, Md, useDraft, useKept } from '@surface/kit';
import { Button } from '@surface/ui';
import { useState } from 'react';
export const about = { description: 'Counts.', example: { from: 1 } };
export const check = (d) => (typeof d.from === 'number' ? null : '"from" must be a number.');
export default function Counter({ data }: { data: { from: number } }) {
  const [n, setN] = useState(data.from); const [k] = useKept('k', 1); const [d] = useDraft('fields', 'x');
  return <Part id="n" label="Number"><Md text={'**' + n + k + (d ?? '') + '**'} /><Button onClick={() => setN(n + 1)}>More</Button></Part>;
}`;
const fine = async (w) => assert.deepEqual((await draw(w, 'Counter', GOOD, { from: 1 })).problems, []);
const only = (r) => { assert.equal(r.problems.length, 1, JSON.stringify(r.problems)); return r.problems[0]; };

test('A component that uses state, the kit and the UI is drawn, and its description is read', async (t) => {
  const w = shop(t);
  const r = await draw(w, 'Counter', GOOD, { from: 1 });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.abouts.Counter, { description: 'Counts.', example: { from: 1 } });
});

test('Wrong data is refused by the component\'s own check, with the address of the part inside a layout', async (t) => {
  const w = shop(t);
  assert.deepEqual(only(await draw(w, 'Counter', GOOD, { from: 'a' })), { at: 'it', message: '"from" must be a number.' });
  const src = `import { Parts } from '@surface/kit'; export default ({ data }) => <Parts parts={data.parts} />;`;
  const p = only(await draw(w, 'Outer', src, { parts: [{ id: 'ok', kind: 'text', data: { text: 'a' } }, { id: 'bad', kind: 'text', data: {} }] }));
  assert.equal(p.at, 'it/bad');
});

test('An error while drawing names its line and column in the TSX source', async (t) => {
  const p = only(await draw(shop(t), 'Bad', `type D = { rows: string[] };\n\nexport default function Bad({ data }: { data: D }) {\n  return <p>{data.rows.length}</p>;\n}`));
  assert.match(p.message, /Cannot read properties of undefined/);
  assert.equal(p.where, 'Bad.tsx:4:24');
  assert.match(p.frame, /\^/);
});

test('Mistakes in the source are named with their place: syntax, an unknown name, an unknown module, a static web import', async (t) => {
  const w = shop(t);
  const at = async (src) => only(await draw(w, 'Bad', src));
  assert.match((await at(`export default () => <p>;`)).where, /^Bad\.tsx:1:\d+$/);
  const name = await at(`import { Knob } from '@surface/ui';\nexport default () => <Knob />;`);
  assert.match(name.message, /'ui' does not provide an export named 'Knob'/); assert.equal(name.at, 'Bad.tsx');
  assert.match((await at(`import x from 'lodash';\nexport default () => <p>{x}</p>;`)).message, /cannot be imported.*useLibrary/);
  assert.match((await at(`import x from 'https://esm.sh/d3@7.9.0';\nexport default () => <p>{x}</p>;`)).message, /useLibrary\('https:\/\/esm\.sh\/d3@7\.9\.0'\)/);
  assert.match((await at(`import X from '@surface/components/Nope';\nexport default () => <X />;`)).message, /no component named Nope/);
  assert.match((await at(`export const a = 1;`)).message, /default export/);
});

// Rule: a component gives others the components it exports, by name or as default, and says so when something else is asked of it.
test('A component file needs no default export unless it draws a kind; what others import from it is found or named', async (t) => {
  const w = shop(t); const Set = 'export const Knob = ({ n }) => <b>{n}</b>;\nexport const size = 3;';
  const use = async (source) => { const all = { Set, Use: source }; return (await w.tryOut({ components: built(all), known: ['Set'], items: [{ address: 'it', spec: { kind: 'use' }, versions: versions(all) }] })).problems; };
  assert.deepEqual(await use(`import { Knob as K } from '@surface/components/Set';\nexport default () => <K n={1} />;`), []);
  assert.match(only({ problems: await use(`import { Dial } from '@surface/components/Set';\nexport default () => <Dial />;`) }).message, /Set has no export named "Dial"/);
  assert.match(only({ problems: await use(`import Set from '@surface/components/Set';\nexport default () => <Set />;`) }).message, /Set has no default export/);
  for (const what of ['{ size }', '* as set']) { const p = only({ problems: await use(`import ${what} from '@surface/components/Set';\nexport default () => <p>{String(${what.match(/\w+(?= }|$)/)[0]})}</p>;`) }); assert.match(p.message, /by name.*start with a capital/); assert.match(p.where, /^Use\.tsx:1:/); }
  assert.match(only(await draw(w, 'Set', Set)).message, /no component as its default export/);
});

test('Loading a library from the web does not count against a component', async (t) => {
  const src = `import { useLibrary } from '@surface/kit'; import { useEffect } from 'react';
export default function Chart() { const { lib, status } = useLibrary('https://esm.sh/d3@7.9.0'); useEffect(() => { fetch('https://example.com/a.json'); import('https://esm.sh/d3@7.9.0'); }, []); return <div>{status}{lib && 'x'}</div>; }`;
  assert.deepEqual((await draw(shop(t), 'Chart', src)).problems, []);
});

test('`window` while drawing is explained; Node is not there', async (t) => {
  const w = shop(t);
  assert.match(only(await draw(w, 'Bad', `export default () => <p>{window.innerWidth}</p>;`)).message, /use it in an effect/);
  assert.match(only(await draw(w, 'Bad', `export default () => { process.exit(3); return null; };`)).message, /process is not defined/);
  await fine(w);
});

test('A loop that never ends is stopped while loading and while drawing, the other items are still tried, and the next job works', async (t) => {
  const w = shop(t, { stepMs: 500 });
  const loop = `export default function Loop() { for (;;) {} }`;
  const r = await w.tryOut({ components: built({ Loop: loop }), items: [
    { address: 'a', spec: { kind: 'loop' }, versions: versions({ Loop: loop }) }, { address: 'b', spec: { kind: 'text', data: {} }, versions: {} }] });
  assert.deepEqual(r.problems.map((p) => p.at).sort(), ['a', 'b']);
  assert.match(r.problems.find((p) => p.at === 'a').message, /did not finish/);
  assert.equal(only(await draw(w, 'Top', `for (;;) {}\nexport default () => null;`)).at, 'Top.tsx');
  await fine(w);
});

test('A component that keeps a pick with useDraft is refused: only a question of the surface can be answered', async (t) => {
  const p = only(await draw(shop(t), 'Pick', `import { useDraft } from '@surface/kit';\nexport default () => { useDraft('answers', 'x'); return null; };`));
  assert.match(p.message, /no section "answers".*"fields".*"ticks".*"useAsk".*"choice"/); assert.match(p.where, /^Pick\.tsx:2/);
});

test('Using up the memory ends as an error, and the next job works', async (t) => {
  const w = shop(t, { stepMs: 15_000, jobMs: 60_000 });
  const p = only(await draw(w, 'Big', `export default () => { const a = []; for (;;) a.push(new Array(1e5).fill(a.length).map((x) => ({ x }))); };`));
  assert.match(p.message, /too much memory/);
  await fine(w);
});

test('A component that draws itself is stopped by the limit of the whole job, and the next job works', async (t) => {
  const w = shop(t, { jobMs: 2500 });
  await assert.rejects(draw(w, 'Self', `import { Draw } from '@surface/kit'; export default () => <Draw kind="self" />;`), /took longer than/);
  await fine(w);
});

test('A child that ends while it draws is a problem of what it drew, and the next job works; one that cannot start is an error of the workshop', async (t) => {
  const w = shop(t);
  await fine(w);
  const slow = `export default () => { const end = Date.now() + 700; while (Date.now() < end); return null; };`;
  const job = draw(w, 'Slow', slow);
  setTimeout(() => process.kill(w.pid(), 'SIGKILL'), 300);
  assert.match(only(await job).message, /process drawing it ended/);
  await fine(w);
  await assert.rejects(draw(shop(t, { nodeDir: '/nowhere' }), 'Slow', slow), WorkshopError);
});

test('A child that is slow to start is not taken for a slow component', async (t) => {
  const w = shop(t, { stepMs: 400 });
  const entry = path.join(w.cacheDir, 'slow.mjs');
  fs.writeFileSync(entry, `const end = Date.now() + 1200; while (Date.now() < end); await import(${JSON.stringify(new URL('../../src/workshop/child.js', import.meta.url).href)});`);
  await fine(shop(t, { stepMs: 400, entry }));
});

test('The child ends when idle, and starts again for the next job', async (t) => {
  const w = shop(t, { idleMs: 100 });
  await fine(w);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(w.pid(), null);
  await fine(w);
});

test('The stylesheet holds the classes of a component beside those of the shipped UI', async (t) => {
  const w = shop(t);
  await w.styles({ file: 'page.css', sources: [`<p className="mt-[37px] text-primary">`] });
  const css = fs.readFileSync(path.join(w.cacheDir, 'page.css'), 'utf8');
  assert.match(css, /37px/); assert.match(css, /\.inline-flex/);
});

// Rule: closing is final. A job that runs, waits or is still starting its child ends with an error, and no process stays behind.
for (const [when, before] of [['its child is starting', async () => {}], ['jobs run and wait', async (w) => { await fine(w); }]]) test(`Closed while ${when}, the workshop refuses the jobs and leaves no process`, async (t) => {
  const w = shop(t); await before(w);
  const jobs = Promise.allSettled([1, 2].map((n) => draw(w, 'Counter', `${GOOD}\nfor (const end = Date.now() + 500; Date.now() < end;); // ${n}`, { from: 1 }))); // takes longer than it is given
  await new Promise((r) => { setTimeout(r, 5); });
  w.close();
  const ended = await jobs;
  assert.deepEqual(ended.map((e) => e.reason instanceof WorkshopError), [true, true]);
  await assert.rejects(fine(w), /stopping/);
  await new Promise((r) => { setTimeout(r, 300); });
  const mine = () => execFileSync('ps', ['-eo', 'stat,args'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(w.cacheDir) && !l.startsWith('Z'));
  assert.deepEqual(mine(), []);
});
