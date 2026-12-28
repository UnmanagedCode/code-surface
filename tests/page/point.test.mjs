// Rule: what is outlined in Point mode is what a tap names, and the message tells the conductor which element that was.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sleep, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const GUIDE = `import { useState } from 'react';
import { Dock, Part } from '@surface/kit';
const Icon = () => <svg className="size-5 shrink-0" viewBox="0 0 10 10"><g><path d="M0 0h10v10H0z" /></g></svg>;
function Step({ s }) {
  const [open, setOpen] = useState(!s.closed);
  return <li><button type="button" className="flex gap-2 outline-none" onClick={() => setOpen(!open)}><Icon /><span className="p-2"><b className="block">{s.title}</b><span className="block">{s.line}</span></span></button>
    {open && <Part id={s.id} label={s.title}><p>{s.text}</p><button type="button">Edit</button>{s.steps && <ul>{s.steps.map((x) => <Step key={x.id} s={x} />)}</ul>}</Part>}</li>;
}
export default function Guide({ data }) {
  const [used, setUsed] = useState(0);
  return <div className="p-4"><ul>{data.steps.map((s) => <Step key={s.id} s={s} />)}</ul>
    {data.aside.map((x) => <div key={x} className="aside"><Icon /><p>{x}</p></div>)}
    <ol>{['One', 'Two'].map((x) => <li key={x}><b>{x}</b> <button type="button">Edit</button></li>)}{[1, 2].map((x) => <li key={x}>Yes</li>)}</ol>
    <div><canvas width="60" height="20" /></div><div><canvas width="60" height="20" /></div>
    <div onClick={() => setUsed(used + 1)}><button type="button" disabled><span>Not now</span></button></div>
    <p className="uppercase">{data.shout}</p><iframe title="Film" srcDoc="<p>film</p>" width="100" height="40" />
    <button type="button" onClick={() => setUsed(used + 1)}>Used {used}</button>
    <Dock><p>The total</p></Dock></div>;
}`;
const steps = [
  { id: 'draw', title: 'Draw', line: 'Take one card.', text: 'From the pile.', steps: [{ id: 'empty', title: 'If the deck is empty', line: 'Shuffle the discards.', text: 'Then draw.' }] },
  { id: 'play', title: 'Play', line: 'Put it down.', text: 'Face up.' },
  { id: 'end', title: 'End', line: 'Pass on.', text: 'Look out', closed: true },
];
const guide = (more = {}) => ({ kind: 'guide', title: 'Rules', data: { steps, shout: 'Look out', aside: ['Beside one', 'Beside two'], ...more } });
const items = { guide: guide(), free: { kind: 'html', title: 'Sketch', data: { html: '<p>plain words</p><p>other words</p>' } }, notes: { kind: 'text', title: 'Notes', data: { text: 'some words here' } },
  work: { kind: 'table', title: 'Changes', data: { columns: [{ id: 'name', label: 'Change' }, { id: 'state', label: 'State' }], rows: [{ id: 'import', name: 'Faster import', state: 'Merged' }] } } };
const start = async (t, open = {}, its = items) => { const r = await rig(t); await r.put(its, { components: { Guide: GUIDE } }); const page = await openPage(t, r, open); await page.getByText('Take one card.').waitFor(); return { r, page }; };
const phone = async () => ({ context: await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }) });
const desktop = { width: 1280, height: 800 };
const point = (page) => page.getByRole('button', { name: 'Point', exact: true }).click();
const field = (page) => page.getByLabel('Your comment', { exact: true });
const add = (page) => page.getByRole('button', { name: 'Add', exact: true }).click();
const cross = (page) => page.getByRole('button', { name: 'Cancel comment' });
/** What is outlined, by the computed style: `[how, words, address]`, the solid one first. */
const outlined = (page) => page.evaluate(() => {
  const all = (root) => [...root.querySelectorAll('*')].flatMap((e) => [e, ...(e.shadowRoot ? all(e.shadowRoot) : [])]);
  return all(document.querySelector('.canvas')).flatMap((e) => { const s = getComputedStyle(e); return e.matches('[data-aim], [data-aim] > *') && ['solid', 'dashed'].includes(s.outlineStyle) ? [[s.outlineStyle, e.innerText?.replace(/\s+/g, ' ').trim() ?? e.localName, e.closest('[data-ref]')?.dataset.ref]] : []; }).sort((a, b) => b[0].localeCompare(a[0]));
});
/** The addresses with a dashed outline. A wrapper without a box shows it on what it holds. */
const dashed = async (page) => [...new Set((await outlined(page)).filter(([how]) => how === 'dashed').map(([, , ref]) => ref))];
const comments = (page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('code-surface:demo:comments:')).map(([, v]) => JSON.parse(v).v));
/** Points at each, writes its number there, and gives the lines of the message. */
async function send(r, page, targets) {
  for (const [i, target] of targets.entries()) { await point(page); await target.click(); await field(page).fill(String(i)); await add(page); }
  await page.send(); await until('the message', () => r.cc.prompts().length); return r.cc.prompts()[0].split('\n');
}
const line = (page, words) => page.locator('main button', { hasText: words });
const aside = (page, words) => page.locator('main .aside', { hasText: words }).locator('svg');
const TARGETS = {
  'a step line': [(p) => p.getByText('Shuffle the discards.'), 'If the deck is empty Shuffle the discards.', 'guide/draw'],
  'an icon': [(p) => aside(p, 'Beside one').locator('path'), undefined, 'guide'],
  'a cell': [(p) => p.getByText('Merged'), 'Merged', 'work/import'],
  'text in free HTML': [(p) => p.getByText('other words'), 'other words', 'free'],
  'a docked bar': [(p) => p.getByText('The total'), 'The total', 'guide'],
  'a title': [(p) => p.getByRole('heading', { name: 'Notes' }), undefined, 'notes'],
};

// Pins: hover and tap agree, and the dashed outline is on what the comment goes to.
describe('what is outlined under the mouse is what the tap names', { concurrency: 4 }, () => {
  for (const [what, [at, quote, ref]] of Object.entries(TARGETS)) test(what, async (t) => {
    const { page } = await start(t, desktop); await at(page).scrollIntoViewIfNeeded(); await sleep(50); await point(page); await at(page).hover();
    const seen = await until('the outline', async () => { const o = await outlined(page); return o.length && o; });
    assert.equal(seen[0][0], 'solid'); if (quote) assert.equal(seen[0][1], quote);
    if (what === 'an icon') assert.equal(seen[0][1], 'svg'); if (what === 'a title') assert.ok(!seen.some(([how]) => how === 'dashed'));
    const parts = await page.locator('[data-aim]').evaluateAll((l) => l.map((e) => e.dataset.ref).filter(Boolean)); assert.deepEqual(parts, [ref]);
    await at(page).click(); const [draft] = await comments(page); assert.deepEqual([draft.quote, draft.ref, !!draft.spot], [quote, ref, what === 'an icon']); const same = (l) => l.map(([how, , address]) => [how, address]); assert.deepEqual(same(await outlined(page)), same(seen));
  });
});

// Pins: a finger's tap uses nothing, and shows what it named for as long as the box is open.
test('on a phone the outlines come with the tap and go with the box', async (t) => {
  const { page } = await start(t, await phone());
  for (const [what, [at, quote, ref]] of Object.entries(TARGETS)) {
    await point(page); await at(page).tap(); await field(page).waitFor(); const [draft] = await comments(page); assert.deepEqual([draft.quote, draft.ref], [quote, ref], what);
    const seen = await outlined(page); assert.equal(seen[0][0], 'solid', what); assert.deepEqual(await dashed(page), what === 'a title' ? [] : [ref], what); assert.equal(await page.getByText('Then draw.').count(), 1, 'the step is still open');
    await cross(page).click(); await until('no outline', async () => !(await outlined(page)).length); assert.deepEqual(await comments(page), []);
  }
});

// Pins: no outline stays that a tap would not name, or whose box has gone.
test('the outline goes when Point is switched off, the mouse leaves, the page scrolls, or the comment is sent', async (t) => {
  const { r, page } = await start(t, { width: 1280, height: 400 }); const none = () => until('no outline', async () => !(await outlined(page)).length); const some = () => until('the outline', async () => (await outlined(page)).length);
  const hover = async () => { await page.getByText('Take one card.').hover(); await page.mouse.move(5, 5); await page.getByText('Take one card.').hover(); await some(); };
  await point(page); await hover(); await page.getByRole('button', { name: 'Point', exact: true }).evaluate((e) => e.click()); await none();
  await point(page); await hover(); await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null }))); await none();
  await page.getByText('Take one card.').click(); await some(); await field(page).fill('x'); await page.send(); await until('the message', () => r.cc.prompts().length); await none();
});

// Pins: a scroll takes the outline away, also when the same element is still under the mouse, and the next move brings it back.
test('a scroll clears the outline until the mouse moves', async (t) => {
  const r = await rig(t); await r.put({ tall: { kind: 'tall' } }, { components: { Tall: 'export default () => <div style={{ height: 3000 }}>One tall thing</div>;' } }); const page = await openPage(t, r, desktop); const count = async () => (await outlined(page)).length;
  await point(page); await page.mouse.move(400, 300); await page.mouse.move(400, 310); await until('the outline', count);
  await page.locator('main').evaluate((e) => { e.scrollTop = 200; }); await until('no outline', async () => !(await count())); await page.mouse.move(400, 320); await until('the outline again', count);
});

// Pins: the outline follows the mouse between elements of free HTML, where the page sees no `pointerover`.
test('from one element of free HTML to the next, the outline goes along', async (t) => {
  const r = await rig(t, { items: { free: items.free } }); const page = await openPage(t, r, desktop); const boxes = await Promise.all(['plain words', 'other words'].map((w) => page.getByText(w).boundingBox())); await point(page);
  for (const [i, words] of [[0, 'plain words'], [1, 'other words'], [0, 'plain words']]) { await page.mouse.move(boxes[i].x + 5, boxes[i].y + 5); await until(words, async () => { const [solid] = await outlined(page); return solid?.[0] === 'solid' && solid[1] === words; }); }
});

// Pins: after an update of its item the solid outline is on nothing else; that of another item, or the same content again, leaves it.
test('an update of the item takes the solid outline away while the box is open', async (t) => {
  const { r, page } = await start(t, desktop); await point(page); await page.getByText('Face up.').click(); const solid = async () => (await outlined(page)).filter(([how]) => how === 'solid').map(([, words]) => words); assert.deepEqual(await solid(), ['Face up.']);
  await r.put({ notes: { ...items.notes, data: { text: 'new words' } }, guide: guide() }); await page.getByText('new words').waitFor(); assert.deepEqual(await solid(), ['Face up.']);
  await r.put({ guide: guide({ steps: [steps[0], { ...steps[1], text: 'Face down.' }, steps[2]] }) }); await page.getByText('Face down.').waitFor(); assert.deepEqual([await solid(), await dashed(page)], [[], ['guide/play']]); assert.equal(await field(page).count(), 1);
});

// Pins: what gets no click, or swallows it, can be named too, and nothing around it is used.
for (const [size, open] of [['desktop', () => desktop], ['phone', phone]]) test(`a disabled button and an iframe can be named (${size})`, async (t) => {
  const { page } = await start(t, await open()); const press = async (l) => { await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); await (size === 'phone' ? page.touchscreen : page.mouse)[size === 'phone' ? 'tap' : 'click'](b.x + b.width / 2, b.y + b.height / 2); };
  await point(page); await press(page.getByText('Not now')); await field(page).fill('why?'); await sleep(50); assert.deepEqual((await comments(page)).map((c) => c.quote), ['Not now']); assert.ok((await outlined(page)).some(([how, words]) => how === 'solid' && words === 'Not now')); await add(page);
  await point(page); await press(page.locator('main iframe')); await field(page).fill('film'); assert.equal((await comments(page)).length, 2); await add(page);
  await press(page.getByRole('button', { name: 'Used 0' })); await page.getByRole('button', { name: 'Used 1' }).waitFor();
});

// Pins: the tap that names a disabled button does not also press what opens under the finger.
test('on a phone, a tap on a disabled button where the cross will be leaves the box open', async (t) => {
  const r = await rig(t); const Low = `export default () => <div className="relative h-full"><button type="button" disabled className="absolute inset-0 text-left">Not now</button></div>`;
  await r.put({ low: { kind: 'low' } }, { components: { Low } }); const page = await openPage(t, r, await phone()); const button = page.getByText('Not now');
  await point(page); await button.tap({ force: true }); const b = await cross(page).boundingBox(); await cross(page).click(); await field(page).waitFor({ state: 'detached' });
  await point(page); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await field(page).waitFor(); await sleep(100); assert.equal(await field(page).count(), 1);
  await field(page).fill('why?'); await page.getByRole('button', { name: 'Add', exact: true }).tap(); await field(page).waitFor({ state: 'detached' });
});

// Pins: elements that their words do not tell apart have a comment and a message each.
test('elements without words, or with the same ones, are told apart in the message', async (t) => {
  const { r, page } = await start(t, desktop); const edit = page.getByRole('button', { name: 'Edit' }); const canvas = page.locator('main canvas');
  assert.deepEqual(await send(r, page, [aside(page, 'Beside one'), aside(page, 'Beside two'), edit.nth(0), edit.nth(1), page.locator('main ol button').nth(1), page.locator('main ol li').nth(3), canvas.nth(0), canvas.nth(1)]), [
    'On an element without text [<svg class="size-5 shrink-0"> in <div> "Beside one"] in Rules (guide): 0',
    'On an element without text [<svg class="size-5 shrink-0"> in <div> "Beside two"] in Rules (guide): 1',
    'On "Edit" [<button>] in Draw (guide/draw): 2', 'On "Edit" in If the deck is empty (guide/draw/empty): 3',
    'On "Edit" [<button> in <li> "Two Edit"] in Rules (guide): 4', 'On "Yes" [<li>, number 2 of 2 with these words] in Rules (guide): 5',
    'On an element without text [<canvas>, number 1 of 2 like it] in Rules (guide): 6',
    'On an element without text [<canvas>, number 2 of 2 like it] in Rules (guide): 7']);
});

// Pins: each shape of a drawing has a comment of its own, also in a group with one label or a title; an icon is one thing.
test('the shapes of a drawing are told apart, in free HTML too', async (t) => {
  const Week = `export default () => <svg id="week" width="400" height="100">{[0, 1, 2].map((i) => <rect key={i} x={i * 60} width="50" height="50" />)}<circle cx="220" cy="25" r="20" />{['Mon', 'Tue', 'Wed'].map((d, i) => <text key={d} x={i * 60} y="70">{d}</text>)}<g id="load"><rect x="250" width="20" height="50" /><rect x="280" width="20" height="50" /><text x="250" y="70">Load</text></g><g id="series"><title>Series A</title><circle cx="320" cy="25" r="8" /><circle cx="350" cy="25" r="8" /></g></svg>;`;
  const html = '<svg id="own" width="200" height="60"><rect width="50" height="30"/><circle cx="90" cy="15" r="15"/><text y="50">Both</text></svg><svg id="icon" width="40" height="40"><title>Close</title><rect width="40" height="40"/></svg>';
  const r = await rig(t); await r.put({ week: { kind: 'week', title: 'Week' }, free: { kind: 'html', title: 'Sketch', data: { html } } }, { components: { Week } }); const page = await openPage(t, r, desktop); const at = (css) => page.locator(css);
  assert.deepEqual(await send(r, page, [at('#week > rect').nth(0), at('#week > rect').nth(1), at('#week > circle'), at('#load rect').nth(0), at('#load rect').nth(1), at('#series circle').nth(1), at('#own rect'), at('#own circle'), at('#icon rect')]), [
    'On an element without text [<rect> in <svg> "Mon Tue Wed Load Series A", number 1 of 3 like it] in Week (week): 0', 'On an element without text [<rect> in <svg> "Mon Tue Wed Load Series A", number 2 of 3 like it] in Week (week): 1',
    'On an element without text [<circle> in <svg> "Mon Tue Wed Load Series A"] in Week (week): 2', 'On an element without text [<rect> in <g> "Load", number 1 of 2 like it] in Week (week): 3',
    'On an element without text [<rect> in <g> "Load", number 2 of 2 like it] in Week (week): 4', 'On an element without text [<circle> in <g> "Series A", number 2 of 2 like it] in Week (week): 5',
    'On an element without text [<rect> in <svg> "Both"] in Sketch (free): 6', 'On an element without text [<circle> in <svg> "Both"] in Sketch (free): 7', 'On "Close" in Sketch (free): 8']);
});
test('two edges of a diagram have a comment each, and a box is named with its label', async (t) => {
  const r = await rig(t, { items: { flow: { kind: 'diagram', title: 'Flow', data: { mermaid: 'graph LR; App-->Store; Store-->Disk' } } } }); const page = await openPage(t, r, desktop); const lines = page.locator('.diagram .edgePaths [data-id] > path:first-child'); await lines.nth(1).waitFor({ state: 'attached' });
  const middle = (l) => ({ click: async () => { const { x, y } = await l.evaluate((e) => { const p = e.getPointAtLength(e.getTotalLength() / 2).matrixTransform(e.getScreenCTM()); return { x: p.x, y: p.y }; }); await page.mouse.click(x, y); } });
  const box = { click: async () => { const b = await page.locator('.diagram .node rect').first().boundingBox(); await page.mouse.click(b.x + 4, b.y + b.height / 2); } };
  const out = await send(r, page, [middle(lines.nth(0)), middle(lines.nth(1)), box]); assert.equal(out.length, 3); assert.equal(new Set(out.map((l) => l.replace(/\d+$/, ''))).size, 3, out.join('\n'));
  for (const l of out.slice(0, 2)) assert.match(l, /^On an element without text \[<path.*> in <\w+> "App Store Disk".*\] in Flow \(flow\): \d$/); assert.match(out[2], /^On an element without text \[<rect.*> in <g> "App"\] in Flow \(flow\): 2$/);
});

// Pins: classes that only the source of `@surface/ui` has are not sent, and tell nothing apart; those of the agent are.
test('a component of @surface/ui without words goes by what is around it', async (t) => {
  const Own = `import { Button, Checkbox, Progress, Switch } from '@surface/ui';
export default () => <div><ul>{['One', 'Two'].map((x, i) => <li key={x}>{x} <Button size="icon" variant={i ? 'ghost' : 'outline'}><svg className="size-4" viewBox="0 0 4 4"><path d="M0 0h4v4H0z" /></svg></Button> <Switch /></li>)}</ul><p>Done <Checkbox defaultChecked /></p><Progress value={40} /></div>;`;
  const r = await rig(t); await r.put({ own: { kind: 'own', title: 'Own' } }, { components: { Own } }); const page = await openPage(t, r, desktop); const main = page.locator('main'); const out = await send(r, page, [main.locator('[data-slot=button]').nth(0), main.locator('[data-slot=button]').nth(1), main.locator('[data-slot=switch]').nth(1), main.getByRole('checkbox'), main.locator('[data-slot=progress]')]);
  assert.equal(new Set(out.map((l) => l.replace(/\d+$/, ''))).size, 5, out.join('\n')); for (const l of out) assert.doesNotMatch(l, /class=/);
  assert.equal(out[0], 'On an element without text [<button> in <li> "One", number 1 of 2 like it] in Own (own): 0'); assert.equal(out[3], 'On an element without text [<button> in <p> "Done"] in Own (own): 3');
});

// Pins: a list to pick from is called by its name, not by its options; one without a name still goes by these. In a form that is the name of the field, so the field is what is named.
test('a select goes by its label', async (t) => {
  const r = await rig(t, { items: {
    s: { kind: 'scores', title: 'Stores', data: { max: 5, criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'files', title: 'JSON files', scores: { speed: 2 } }] } },
    f: { kind: 'form', title: 'Setup', data: { fields: [{ id: 'store', label: 'Store', type: 'pick', options: ['SQLite', 'Files'] }] } },
    h: { kind: 'html', title: 'Sketch', data: { html: '<label>Size <select><option>S</option><option>L</option></select></label><p><select><option>Red</option></select></p>' } } } });
  const page = await openPage(t, r, desktop); const main = page.locator('main'); await main.getByLabel('JSON files, Speed').waitFor();
  assert.deepEqual(await send(r, page, [main.getByLabel('JSON files, Speed'), main.getByLabel('Weight of Speed'), main.getByLabel('Store', { exact: true }), main.getByLabel('Size'), main.locator('p > select')]), [
    'On "JSON files, Speed" in Stores (s): 0', 'On "Weight of Speed" in Speed (s/speed): 1', 'On "Store" (f/store): 2', 'On "Size" in Sketch (h): 3', 'On "Red" in Sketch (h): 4']);
});

// Pins: words that stand once on the page and twice in the data are not enough, also where CSS draws them in capitals.
test('words that the data holds twice go out with what is around them', async (t) => {
  const { r, page } = await start(t, desktop);
  const [message] = await send(r, page, [page.getByText('Look out')]); assert.match(message, /^On "LOOK OUT" \[<p> in <div> "Draw Take one card\. .*…"\] in Rules \(guide\): 0$/);
});

// Pins: words that are enough go out alone, with the space that is drawn between blocks.
test('unique words go out alone', async (t) => {
  const { r, page } = await start(t, desktop);
  assert.deepEqual(await send(r, page, [page.getByText('some words here'), { click: () => line(page, 'Shuffle').locator('> span').click({ position: { x: 2, y: 2 } }) }]), ['On "some words here" in Notes (notes): 0', 'On "If the deck is empty Shuffle the discards." in Draw (guide/draw): 1']);
});

// Pins: which element it was stays as it was at the tap, and a later version is told.
test('a comment on an icon keeps its place when the data changes, and is marked', async (t) => {
  const { r, page } = await start(t, desktop); await point(page); await aside(page, 'Beside two').click(); await field(page).fill('down'); await add(page);
  await r.put({ guide: guide({ steps: steps.map((s) => (s.id === 'play' ? { ...s, line: 'Lay it down.' } : s)) }) }); await page.getByText('Lay it down.').waitFor(); await page.send(); await until('the message', () => r.cc.prompts().length);
  assert.equal(r.cc.prompts()[0], 'On an element without text [<svg class="size-5 shrink-0"> in <div> "Beside two"] in Rules (guide) [written about an earlier version of it]: down');
});

// Pins: a stored draft that has words and no place still goes out.
test('a draft with words alone goes out by its words', async (t) => {
  const r = await rig(t, { items: { notes: items.notes } }); const init = (page) => page.addInitScript(() => localStorage.setItem('code-surface:demo:comments:notes#svg', JSON.stringify({ v: { ref: 'notes', label: 'Notes', quote: 'svg', text: 'hm' }, rev: 'r1', at: 1 })));
  const page = await openPage(t, r, { init }); await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "svg" in Notes (notes): hm');
});
