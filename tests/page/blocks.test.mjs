// Rule: a tap names the smallest block that a reader sees as one thing, or what is marked as one with `data-whole`; hover and tap agree on it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const point = (page) => page.getByRole('button', { name: 'Point', exact: true }).click();
const field = (page) => page.getByLabel('Your comment', { exact: true });
const cross = (page) => page.getByRole('button', { name: 'Cancel comment' });
const comments = (page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('code-surface:demo:comments:')).map(([, v]) => JSON.parse(v).v));
/** The element with the solid outline, also in free HTML: its name and its words; null where there is none. */
const solid = (page) => page.evaluate(() => {
  const all = (root) => [...root.querySelectorAll('*')].flatMap((e) => [e, ...(e.shadowRoot ? all(e.shadowRoot) : [])]);
  const e = all(document.querySelector('.canvas')).find((x) => x.dataset.aim === 'it');
  if (!e) return null;
  const s = getComputedStyle(e.matches('.contents') ? e.firstElementChild : e);
  return s.outlineStyle === 'solid' ? { tag: e.localName, words: (e.innerText ?? e.textContent).replace(/\s+/g, ' ').trim() } : null;
});
/** Hovers, taps and cancels: what was outlined, and the draft. */
async function tap(page, target, position) {
  await target.scrollIntoViewIfNeeded(); await point(page); await target.hover({ position });
  const seen = await until('the outline', () => solid(page));
  await target.click({ position }); await field(page).waitFor(); const [draft] = await comments(page);
  const kept = await solid(page); // an open box can stand in the element
  assert.ok(kept?.tag === seen.tag && kept.words.startsWith(seen.words), 'the tap keeps the outline of the hover');
  await cross(page).click(); await until('no outline', async () => !(await solid(page)));
  return { seen, draft };
}
/** Points at each, writes its number there, and gives the lines of the message. */
async function send(r, page, targets) {
  for (const [i, target] of targets.entries()) { await point(page); await target.click(); await field(page).fill(String(i)); await page.getByRole('button', { name: 'Add', exact: true }).click(); }
  await page.send(); await until('the message', () => r.cc.prompts().length); return r.cc.prompts()[0].split('\n');
}

const ICON = (more = '') => `<svg ${more} width="16" height="16" viewBox="0 0 8 8"><path d="M0 0h8v8H0z"/></svg>`;
const DRAWING = (inside) => `<svg width="200" height="60" viewBox="0 0 200 60">${inside}</svg>`;
const FLEX = 'style="display:flex;gap:8px"';
/** `[what, markup, tag named, quote, where in the target]`; the tap is at what has `data-t`. */
const CASES = [
  ['bold in a paragraph', '<p>Take <b data-t>two</b> cards.</p>', 'p', 'Take two cards.'],
  ['code in a paragraph', '<p>Run <code data-t>npm test</code> first.</p>', 'p', 'Run npm test first.'],
  ['a link in a paragraph', '<p>See <a data-t href="#x">the notes</a> here.</p>', 'p', 'See the notes here.'],
  ['a nested list, the inner item', '<ul><li>Outer<ul><li data-t>Inner</li></ul></li></ul>', 'li', 'Inner'],
  ["a nested list, the outer item's own text", '<ul><li data-t>Outer<ul><li>Inner</li></ul></li></ul>', 'li', 'Outer Inner', { x: 3, y: 3 }],
  ['bare wrappers in a list item', '<ul><li><div><span data-t>Deep</span></div></li></ul>', 'li', 'Deep'],
  ['an icon alone in a cell', `<table><tbody><tr><td data-c>${ICON('data-t')}</td></tr></tbody></table>`, 'td', undefined],
  ['spans in a flex row', `<div ${FLEX}><span data-t>one</span><span>two</span></div>`, 'div', 'one two'],
  ['text beside a button, on the text', `<div ${FLEX}><span data-t>Cost</span><button>Edit</button></div>`, 'div', 'Cost Edit'],
  ['text beside a button, on the button', `<div ${FLEX}><span>Cost</span><button data-t>Edit</button></div>`, 'button', 'Edit'],
  ['text beside a link, on the link', `<div ${FLEX}><span>Cost</span><a data-t href="#x">details</a></div>`, 'a', 'details'],
  ['blocks in a flex row', `<div ${FLEX}><div data-t>Left</div><div>Right</div></div>`, 'div', 'Left'],
  ['spans in a grid', '<div style="display:grid"><span data-t>first</span><span>second</span></div>', 'span', 'first'],
  ['spans in a column', '<div style="display:flex;flex-direction:column"><span data-t>above</span><span>below</span></div>', 'span', 'above'],
  ['text directly beside other blocks', '<div data-t>Loose words<p>A block</p></div>', 'div', 'Loose words A block', { x: 3, y: 3 }],
  ['a title alone on its line', '<div><b data-t>The title</b><p>The body</p></div>', 'b', 'The title'],
  ['code', '<pre><code data-t>x = 1\ny = 2</code></pre>', 'pre', 'x = 1 y = 2'],
  ['code with a span for each line', '<pre><code><span data-t>x = 1</span>\n<span>y = 2</span></code></pre>', 'pre', 'x = 1 y = 2'],
  ['code with a block for each line', '<pre><code><div data-t>x = 1</div><div>y = 2</div></code></pre>', 'div', 'x = 1'],
  ['an icon in a line', `<p>Careful ${ICON('data-t style="display:inline"')} here</p>`, 'p', 'Careful here'],
  ['an icon in a heading', `<h3 ${FLEX}>${ICON('data-t')}<span>Heading</span></h3>`, 'h3', 'Heading'],
  ['an icon in a button', `<button ${FLEX}>${ICON('data-t')}<span>Press</span></button>`, 'button', 'Press'],
  ['a span in a button', '<button><span data-t>Go</span> now</button>', 'button', 'Go now'],
  ['an icon beside a block', `<div>${ICON('data-t')}<p>Body</p></div>`, 'svg', undefined],
  ['icons side by side', `<div ${FLEX}>${ICON('data-t')}${ICON()}</div>`, 'svg', undefined],
  ['canvases side by side', `<div ${FLEX}><canvas data-t width="40" height="20"></canvas><canvas width="40" height="20"></canvas></div>`, 'canvas', undefined],
  ['a shape in a drawing with text', DRAWING('<rect data-t width="50" height="30"/><text y="50">Both</text>'), 'rect', undefined],
  ['text in a drawing', DRAWING('<rect width="50" height="30"/><text y="50"><tspan data-t>Both</tspan></text>'), 'text', 'Both'],
];
const HTML = CASES.map(([, html], i) => `<div data-case="${i}">${html}</div>`).join('');
const OWN = 'export default function Own({ data }) { return <div className="p-4" dangerouslySetInnerHTML={{ __html: data.html }} />; }';

describe('a tap names the smallest block a reader sees as one', { concurrency: 2 }, () => {
  for (const [how, item] of [['in free HTML', { kind: 'html' }], ["in an agent's component", { kind: 'own' }]]) test(how, async (t) => {
    const r = await rig(t); await r.put({ x: { ...item, title: 'Cases', data: { html: HTML } } }, { components: { Own: OWN } });
    const page = await openPage(t, r); await page.locator('[data-case="0"]').waitFor();
    for (const [i, [what, , tag, quote, position]] of CASES.entries()) {
      const { seen, draft } = await tap(page, page.locator(`[data-case="${i}"] [data-t]`), position);
      assert.deepEqual([seen.tag, draft.quote], [tag, quote], what);
      if (quote) assert.equal(seen.words, quote, what);
    }
  });
});

const MARKS = `import { Part } from '@surface/kit';
export default function Marks() {
  return <div className="p-4">
    <Part id="on" label="On a part" data-whole><p>Alpha <b>beta</b></p></Part>
    <Part id="in" label="In a part"><p>Before</p><div data-whole><b>gamma</b><p>delta</p></div></Part>
    <div data-whole><Part id="inner" label="Inner"><p>epsilon</p></Part><p>zeta</p></div>
    <div data-whole><p>eta</p><div data-whole><p>theta</p></div></div>
    <div data-whole><button type="button">iota</button></div>
    <div className="flex gap-2"><span>kappa</span><span data-whole>lambda</span></div></div>;
}`;

// Pins: every tap in a mark names it, the outermost one, and the comment goes to the addressed element around the mark.
test('a mark names one whole', async (t) => {
  const r = await rig(t);
  await r.put({ m: { kind: 'marks', title: 'Marks' }, free: { kind: 'html', title: 'Sketch', data: { html: '<div data-whole><p>mu</p><p>nu</p></div>' } } }, { components: { Marks: MARKS } });
  const page = await openPage(t, r); const main = page.locator('main'); await main.getByText('lambda').waitFor();
  for (const [what, at, ref, quote] of [
    ['on a part', main.locator('b', { hasText: 'beta' }), 'm/on', undefined],
    ['in a part', main.getByText('gamma'), 'm/in', 'gamma delta'],
    ['around a part', main.getByText('epsilon'), 'm', 'epsilon zeta'],
    ['one in another', main.getByText('theta'), 'm', 'eta theta'],
    ['around a button', main.getByRole('button', { name: 'iota' }), 'm', 'iota'],
    ['one tag in a row of tags', main.getByText('lambda'), 'm', 'lambda'],
    ['in free HTML', main.getByText('nu'), 'free', 'mu nu'],
  ]) { const { draft } = await tap(page, at); assert.deepEqual([draft.ref, draft.quote], [ref, quote], what); }
  await page.getByRole('button', { name: 'Comment on Inner' }).waitFor();
});

// Pins: only what a tap can name counts as a look-alike.
test('words in a longer paragraph are not a look-alike, and the same start of two is', async (t) => {
  const long = 'The same start of two paragraphs, long enough to be cut off before they differ at all. ';
  const r = await rig(t, { items: { x: { kind: 'html', title: 'Sketch', data: { html: `<p>Yes</p><p>Say <b>Yes</b></p><p>${long}One.</p><p>${long}Two.</p>` } } } });
  const page = await openPage(t, r); const main = page.locator('main'); await main.getByText('Two.').waitFor();
  const [short, second] = await send(r, page, [main.getByText('Yes', { exact: true }).first(), main.getByText('Two.')]);
  assert.equal(short, 'On "Yes" in Sketch (x): 0');
  assert.match(second, /, number 2 of 2 with these words\] in Sketch \(x\): 1$/);
});

/** Points at the middle of it, or `dx`, `dy` from its upper left corner: a click there, on whatever is on top. */
const spot = (page, target, dx, dy) => ({ click: async () => { await target.scrollIntoViewIfNeeded(); const b = await target.boundingBox(); await page.mouse.click(b.x + (dx ?? b.width / 2), b.y + (dy ?? b.height / 2)); } });
/** Points at each, sends it on its own, and compares the line of the message. */
async function lines(r, page, cases) {
  for (const [i, [what, target, line]] of cases.entries()) {
    await point(page); await target.click(); await field(page).fill('x'); await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.send(); await until(what, () => r.cc.prompts().length > i); assert.equal(r.cc.prompts()[i], `${line}: x`, what);
  }
}
const open = async (t, items) => { const r = await rig(t); assert.deepEqual((await r.put(items)).problems, []); const page = await openPage(t, r, { width: 1280, height: 900 }); return { r, page, it: (name) => page.locator(`main .item[data-ref=${name}]`) }; };

// Pins: what each kind marks or draws as one thing is named whole, and what it keeps apart is not.
describe('what each kind names', { concurrency: 4 }, () => {
  test('a question, a comment field and a comparison', async (t) => {
    const { r, page, it } = await open(t, {
      c: { kind: 'choice', data: { prompt: 'Which store?', detail: 'Pick one.\n\nIt is **kept**.', options: [{ id: 'sqlite', label: 'SQLite', description: 'One **file**.', recommended: true }] } },
      w: { kind: 'comment', data: { prompt: 'What worries you?' } },
      k: { kind: 'compare', title: 'Stores', data: { criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'sqlite', title: 'SQLite', recommended: true, values: { speed: 'Very **fast**' }, pros: ['Has `transactions`'] }] } } });
    await lines(r, page, [
      ['words in an option', it('c').getByText('file', { exact: true }), 'On "SQLite" (c/sqlite)'], ['its radio', it('c').getByRole('radio'), 'On "SQLite" (c/sqlite)'],
      ['the prompt', it('c').getByText('Which store?'), 'On "Which store?" in c (c)'], ['a paragraph of the detail', it('c').getByText('kept'), 'On "It is kept." in c (c)'],
      ['a field', it('w').locator('textarea'), 'On "What worries you?" in w (w)'], ['its prompt', it('w').getByText('What worries you?'), 'On "What worries you?" in w (w)'],
      ['a value', it('k').getByText('fast'), 'On "Speed Very fast" in SQLite (k/sqlite)'], ['its criterion', it('k').getByText('Speed', { exact: true }), 'On "Speed Very fast" in SQLite (k/sqlite)'],
      ['a pro', it('k').getByText('transactions'), 'On "Has transactions" in SQLite (k/sqlite)'], ['the title', it('k').getByRole('heading', { name: 'SQLite' }), 'On "SQLite" (k/sqlite)'], ['a tag', it('k').getByText('Recommended'), 'On "Recommended" in SQLite (k/sqlite)']]);
  });

  test('a plan, an idea and diagrams', async (t) => {
    const { r, page, it } = await open(t, {
      p: { kind: 'plan', title: 'Move', data: { items: [{ id: 'one', title: 'Add the schema', text: 'One table.', verified: true, basis: 'Ran it' }] } },
      i: { kind: 'idea', title: 'Mail', data: { pitch: 'One mail.', sections: [{ id: 'who', title: 'Who it is for', text: 'People.', status: 'assumption' }] } },
      d: { kind: 'diagram', title: 'Flow', data: { mermaid: 'graph LR; App-->Store', caption: 'Data flow' } },
      u: { kind: 'diagram', title: 'Classes', data: { mermaid: 'classDiagram\n class Store {\n +save()\n +load()\n }' } } });
    await it('d').locator('.node').first().waitFor(); await it('u').getByText('+save()').waitFor();
    await lines(r, page, [
      ['the title of a step', it('p').getByText('Add the schema'), 'On "Add the schema" (p/one)'], ['its tag', it('p').getByText('Verified', { exact: true }), 'On "Add the schema" (p/one)'],
      ['its basis', it('p').getByText('Ran it'), 'On "Basis: Ran it" in Add the schema (p/one)'], ['the tag of a section', it('i').getByText('Assumption'), 'On "Who it is for" (i/who)'],
      ['the label of a box', it('d').locator('.node').first().getByText('App'), 'On "App" in Flow (d)'], ['the box', spot(page, it('d').locator('.node rect').first(), 4), 'On "App" in Flow (d)'],
      ['a member of a class', it('u').getByText('+save()'), 'On "+save()" in Classes (u)']]);
  });

  test('a board, charts, a form, scores and a timeline', async (t) => {
    const series = [{ id: 'a', label: 'Median' }];
    const { r, page, it } = await open(t, {
      b: { kind: 'board', title: 'Work', data: { lanes: [{ id: 'todo', label: 'To do' }], cards: [{ id: 'login', title: 'Fix the login', text: 'Fails on **Safari**.', lane: 'todo' }] } },
      one: { kind: 'chart', title: 'One', data: { type: 'bars', x: 'x', series, rows: [{ id: 'r1', x: 'Alpha', a: 4 }] } },
      two: { kind: 'chart', title: 'Two', data: { type: 'bars', x: 'x', series: [...series, { id: 'b', label: 'Slowest' }], rows: [{ id: 'r1', x: 'Beta', a: 4, b: 9 }] } },
      l: { kind: 'chart', title: 'Lines', data: { type: 'lines', x: 'x', unit: 'ms', series, rows: [{ id: 'r1', x: 'Mon', a: 4 }, { id: 'r2', x: 'Tue', a: 9 }] } },
      f: { kind: 'form', title: 'Setup', data: { fields: [{ id: 'size', label: 'Size', type: 'number', unit: 'MB', min: 1, value: 3 }] } },
      s: { kind: 'scores', title: 'Scores', data: { max: 5, criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'files', title: 'JSON files', scores: { speed: 2 } }] } },
      m: { kind: 'timeline', title: 'When', data: { events: [{ id: 'go', title: 'Go live', at: '2026-03-02', state: 'done', text: 'All of it.' }] } } });
    await it('l').locator('[data-plot]').waitFor();
    await lines(r, page, [
      ['the text of a card', it('b').getByText('Safari'), 'On "Fix the login" (b/login)'], ['the title of a lane', it('b').getByRole('heading', { name: /To do/ }), 'On "To do 1" in Work (b)'],
      ['the name of a bar', it('one').getByText('Alpha'), 'On "Alpha" (one/r1)'], ['its value', it('one').getByText('4', { exact: true }), 'On "Alpha" (one/r1)'],
      ['one series of two', it('two').getByText('9', { exact: true }), 'On "Slowest 9" in Beta (two/r1)'],
      ['the plot', it('l').locator('[data-plot]'), 'On "Plot" in Lines (l)'], ['the scale', spot(page, it('l').locator('[data-axis] span').last(), 4, -2), 'On "4 6 8 10" in Lines (l)'],
      ['a label under the axis', it('l').locator('[data-label-x]:visible').first(), 'On "Mon" in Lines (l)'], ['a value in the list', it('l').locator('li span.font-semibold'), 'On "Median 9 ms" in Tue (l/r2)'],
      ['the label of a field', it('f').getByText('Size', { exact: true }), 'On "Size" (f/size)'], ['its control', it('f').locator('input'), 'On "Size" (f/size)'], ['its unit', it('f').getByText('MB'), 'On "Size" (f/size)'], ['its hint', it('f').getByText('from 1'), 'On "Size" (f/size)'],
      ['a total', it('s').getByText('Highest'), 'On "JSON files 2 out of 5 Highest" in Scores (s)'], ['a score cell', spot(page, it('s').locator('tbody td').nth(1), 3, 3), 'On "Speed" in Scores (s)'],
      ['the date of an event', it('m').locator('time'), 'On "2026-03-02 Done" in Go live (m/go)'], ['its title', it('m').getByText('Go live'), 'On "Go live" (m/go)'], ['its text', it('m').getByText('All of it.'), 'On "All of it." in Go live (m/go)'],
      ['its dot', spot(page, it('m').locator('li > span[aria-hidden]')), 'On "Go live" (m/go)']]);
  });

  test('a question of the conductor', async (t) => {
    const r = await rig(t); await r.put(undefined, { layout: { q: { kind: 'ask', bind: '$ask' } } }); r.cc.echo('go');
    r.cc.ask([{ header: 'Store', question: 'Which store?', options: [{ label: 'SQLite', description: 'One **file**.', preview: 'data/app.db' }, { label: 'Files' }] }]);
    const page = await openPage(t, r); const q = page.locator('.item[data-ref=q]'); await q.getByText('data/app.db').waitFor();
    for (const [what, at, quote] of [['the description of an option', q.getByText('file', { exact: true }), undefined], ['its preview', q.getByText('data/app.db'), undefined], ['its radio', q.getByRole('radio').first(), undefined],
      ['the question', q.getByText('Which store?', { exact: true }), undefined], ['its header', q.getByText('Store', { exact: true }), 'Store']]) {
      const { draft } = await tap(page, at); assert.deepEqual([draft.label, draft.quote], [what.startsWith('the q') ? 'Which store?' : what.includes('header') ? 'Which store?' : 'SQLite', quote], what);
    }
  });
});

// Pins: an option that is taller than the screen still shows both sides of its outline, and the box says which one it is.
test('a long option on a phone', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const r = await rig(t); await r.put(undefined, { layout: { q: { kind: 'ask', bind: '$ask' } } }); r.cc.echo('go');
  const preview = Array.from({ length: 80 }, (_, i) => (i === 3 ? 'x'.repeat(200) : `line ${i + 1} of the preview`)).join('\n');
  r.cc.ask([{ question: 'Which one?', options: [{ label: 'The long one', preview }, { label: 'Short' }] }]);
  const page = await openPage(t, r, { context }); const pre = page.locator('.item[data-ref=q] pre'); await pre.waitFor();
  await point(page); await pre.tap(); await field(page).waitFor(); const [draft] = await comments(page); assert.deepEqual([draft.label, draft.quote], ['The long one', undefined]);
  await page.locator('.pointed').getByText('On The long one').waitFor();
  const seen = await page.locator('[data-aim=it]').evaluate((e) => {
    const b = e.getBoundingClientRect(); const s = getComputedStyle(e); const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth); const main = document.querySelector('main');
    return { style: s.outlineStyle, height: b.height, left: b.left - out, right: b.right + out, sideways: [document.documentElement, main].some((x) => x.scrollWidth > x.clientWidth) };
  });
  assert.ok(seen.style === 'solid' && seen.height > 844 && seen.left >= 0 && seen.right <= 390 && !seen.sideways, JSON.stringify(seen));
});

const phone = async (t) => { const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close()); return { context }; };
const SIZES = [['desktop', async () => ({ width: 1280, height: 900 })], ['phone', phone]];
/** Every box for a comment: Point's and those of the elements. */
const boxes = (page) => page.locator('main textarea, .pointed textarea');
const focused = (page) => until('the focus on the box of Point', () => field(page).evaluate((e) => e === document.activeElement));

// Pins: while Point's box is open on a comment it is the only one for it; after Add the element's own box has it.
for (const [size, open] of SIZES) test(`one box for one comment (${size})`, async (t) => {
  const r = await rig(t);
  const data = (words) => ({ c: { kind: 'code-diff', title: 'The change', data: { name: 'a.js', old: 'a\n', new: 'b\n' } },
    k: { kind: 'compare', title: 'Stores', data: { criteria: [], options: [{ id: 'sqlite', title: 'SQLite', summary: words }] } },
    n: { kind: 'text', title: 'Notes', data: { text: words } },
    w: { kind: 'table', title: 'Risks', data: { columns: [{ id: 'name', label: 'Risk' }], rows: [{ id: 'lock', name: 'Lock-in' }] } },
    z: { kind: 'text', title: 'Room', data: { text: 'x\n\n'.repeat(30) } } });
  await r.put(data('One file.')); const page = await openPage(t, r, await open(t)); const main = page.locator('main'); await main.locator('[data-line]').first().waitFor();
  // At the top of the screen, clear of the box of Point at its foot.
  const press = async (l) => { await l.evaluate((e) => e.scrollIntoView({ block: 'center' })); await l.evaluate((e) => e.closest('main').scrollBy(0, 200)); await (size === 'phone' ? l.tap() : l.click()); };
  const number = main.getByRole('button', { name: 'Comment on a.js, line 1: b', exact: true });
  for (const [what, at, icon, own] of [
    ['a part', main.locator('[data-ref="k/sqlite"] h3'), main.getByRole('button', { name: 'Comment on SQLite' }), main.getByLabel('Your comment on SQLite', { exact: true })],
    ['a card', main.getByRole('heading', { name: 'Notes' }), main.getByRole('button', { name: 'Comment on Notes' }), main.getByLabel('Your comment on Notes', { exact: true })],
    ['a row', main.getByRole('cell', { name: 'Lock-in', exact: true }), main.getByRole('button', { name: 'Comment on Lock-in' }), main.getByLabel('Your comment on Lock-in', { exact: true })],
    ['a line of code', main.getByText('b', { exact: true }), number, main.getByLabel('Your comment on a.js, line 1: b', { exact: true })],
  ]) {
    await point(page); await press(at); await field(page).waitFor(); assert.equal(await boxes(page).count(), 1, what);
    await press(icon); await focused(page); assert.equal((await comments(page)).length, 1, `${what}: the empty comment stays`); assert.equal(await boxes(page).count(), 1, what);
    await field(page).fill(what); await press(icon); await focused(page); assert.equal(await boxes(page).count(), 1, what);
    await page.getByRole('button', { name: 'Add', exact: true }).click(); await own.waitFor(); assert.deepEqual([await own.inputValue(), await boxes(page).count()], [what, 1], what);
    await own.fill(''); await press(icon); await own.waitFor({ state: 'detached' });
  }
  // What the element's own box says of a change, Point's box says while it is the one.
  await point(page); await press(main.getByRole('heading', { name: 'Notes' })); await field(page).fill('why');
  await r.put({ n: data('Two files.').n }); await page.locator('.pointed').getByText('This changed since you wrote about it.').waitFor();
});

const TITLE = 'Fix `login` **now**';
// Pins: a title with markdown names its step or section, beside a tag too.
test('a title is known as it is drawn', async (t) => {
  const { r, page, it } = await open(t, {
    p: { kind: 'plan', title: 'Move', data: { items: [{ id: 'one', title: TITLE, verified: true }] } },
    i: { kind: 'idea', title: 'Mail', data: { pitch: 'One mail.', sections: [{ id: 'who', title: TITLE, text: 'People.', status: 'open' }] } },
    k: { kind: 'compare', title: 'Stores', data: { criteria: [], options: [{ id: 'sqlite', title: TITLE, recommended: true }] } },
    m: { kind: 'timeline', title: 'When', data: { events: [{ id: 'go', title: TITLE, at: '2026-03-02' }] } },
    s: { kind: 'scores', title: 'Scores', data: { max: 5, criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'files', title: TITLE, scores: { speed: 2 } }] } } });
  const title = (name) => it(name).locator('[data-ref] code').first();
  await it('s').locator('th[scope=row] code').waitFor();
  for (const [what, at, ref] of [['a step', title('p'), 'p/one'], ['its tag', it('p').getByText('Verified', { exact: true }), 'p/one'], ['a section', title('i'), 'i/who'], ['its tag', it('i').getByText('Open', { exact: true }), 'i/who'],
    ['an option', title('k'), 'k/sqlite'], ['an event', title('m'), 'm/go'], ['an option of scores', it('s').locator('th[scope=row] code'), 's/files']]) {
    const { draft } = await tap(page, at); assert.deepEqual([draft.ref, draft.quote], [ref, undefined], what);
  }
});

// Pins: only an address that the page gave counts, and where there is none around a mark, a tap names nothing.
test('a comment goes only to an address of the page', async (t) => {
  const Away = `import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Card } from '@surface/kit';
export default function Away() {
  const [there, setThere] = useState(false); useEffect(() => setThere(true), []);
  return <><p>Here</p>{there && createPortal(<div data-whole className="fixed top-24 left-4 z-50 w-64 bg-card"><Card title="Out"><p>Far away</p></Card></div>, document.querySelector('.canvas'))}</>;
}`;
  const r = await rig(t); const html = '<div data-ref="other" data-label="Other"><p>made up</p><p data-ref="x/y" data-label="Y">own too</p></div><div data-whole data-ref="z"><p>marked</p></div>';
  await r.put({ x: { kind: 'html', title: 'Sketch', data: { html } }, a: { kind: 'away' } }, { components: { Away } });
  const page = await openPage(t, r, { width: 1280, height: 900 }); const main = page.locator('main'); await main.getByText('marked').waitFor();
  const thrown = []; page.on('pageerror', (e) => thrown.push(e.message));
  for (const [at, quote] of [['made up', 'made up'], ['own too', 'own too'], ['marked', 'marked']]) { const { draft } = await tap(page, main.getByText(at)); assert.deepEqual([draft.ref, draft.quote], ['x', quote], at); }
  await point(page); await page.getByText('Far away').hover(); await page.getByText('Far away').click(); assert.deepEqual([await field(page).count(), await solid(page), await comments(page)], [0, null, []]);
  assert.deepEqual(thrown, []);
});

// Pins: a switched-off control can be named, also one that is styled to let the pointer through, in free HTML too.
for (const [size, open] of SIZES) test(`a switched-off button is named (${size})`, async (t) => {
  const r = await rig(t);
  await r.put({ p: { kind: 'plan', title: 'Move', data: { items: [{ id: 'one', title: 'Add the schema' }] } }, x: { kind: 'html', title: 'Sketch', data: { html: '<div class="p-4"><button disabled class="disabled:pointer-events-none">Not yet</button></div>' } } });
  const page = await openPage(t, r, await open(t)); const main = page.locator('main'); await main.getByRole('button', { name: 'Not yet' }).waitFor();
  for (const [name, ref] of [['Approve', 'p'], ['Not yet', 'x']]) {
    const button = main.getByRole('button', { name }); assert.equal(await button.isDisabled(), true);
    await point(page); await button.scrollIntoViewIfNeeded(); const b = await button.boundingBox(); const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    if (size === 'phone') await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await field(page).waitFor(); const [draft] = await comments(page); assert.deepEqual([draft.ref, draft.quote], [ref, name], name); await cross(page).click();
  }
});

// Pins: `data-whole={false}` marks nothing.
test('a mark that is false is none', async (t) => {
  const Own = `export default function Own() { return <div data-whole={false}><p>first</p><p data-whole={false}>second <b>one</b></p></div>; }`;
  const r = await rig(t); await r.put({ o: { kind: 'own', title: 'Own' } }, { components: { Own } }); const page = await openPage(t, r);
  const { draft } = await tap(page, page.locator('main b')); assert.equal(draft.quote, 'second one');
});
