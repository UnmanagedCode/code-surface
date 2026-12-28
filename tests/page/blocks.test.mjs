// Rule: a tap names the smallest block that a reader sees as one thing, or what is marked as one with `data-whole`; hover and tap agree on it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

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
