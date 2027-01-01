// Rule: every component in library/components works as it is, wherever it stands and on every screen; an agent can put its own
// version in its place; and a page that does not use one loads nothing of it. A new directory is covered by being there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { choice, text, until } from '../rig.mjs';
import { kindOf } from '../../shared/names.js';
import { openPage, rig } from './browser.mjs';

const dir = new URL('../../library/components/', import.meta.url);
const all = fs.readdirSync(dir).map((name) => ({ name, kind: kindOf(name), ...JSON.parse(fs.readFileSync(new URL(`${name}/component.json`, dir), 'utf8')) }));
const drawn = all.filter((c) => c.example);
const item = (c) => ({ kind: c.kind, title: 'What we show', data: c.example });

test('each directory holds a component of its name and a description', () => {
  assert.ok(all.length);
  for (const c of all) { assert.ok(c.description?.trim(), c.name); assert.ok('example' in c, `${c.name}: the example is data, or null for a file that only gives parts`); assert.ok(fs.existsSync(new URL(`${c.name}/${c.name}.tsx`, dir)), c.name); }
});

/** What of the item is outside its card, or cannot be told from what is behind it. */
const faults = (page) => page.locator('.item[data-ref=x]').evaluate(async (root) => {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))); // colours change with a transition
  const card = root.querySelector('section'); const edge = card.getBoundingClientRect(); const out = [];
  const brush = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  // Painted one over the other, as the browser does, so that any form of colour and transparency counts.
  const over = (colors) => { brush.clearRect(0, 0, 1, 1); for (const c of colors) { brush.fillStyle = c; brush.fillRect(0, 0, 1, 1); } return [...brush.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const light = (rgb) => { const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const e of card.querySelectorAll('*')) {
    const b = e.getBoundingClientRect(); const what = `${e.tagName} “${e.textContent.slice(0, 40)}”`;
    if (!b.width || !b.height || e.closest('.sr-only, option')) continue;
    if (!e.closest('.overflow-x-auto') && (b.left < edge.left - 1 || b.right > edge.right + 1)) out.push(`${what} sticks out`);
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && !e.matches('input, select, textarea')) continue;
    const behind = []; for (let x = e; x; x = x.parentElement) behind.unshift(getComputedStyle(x).backgroundColor);
    const [a, z] = [light(over([...behind, getComputedStyle(e).color])), light(over(behind))].sort((p, q) => q - p);
    if ((a + 0.05) / (z + 0.05) < 3) out.push(`${what} has a contrast of ${((a + 0.05) / (z + 0.05)).toFixed(1)}`);
  }
  if (document.querySelector('main').scrollWidth > innerWidth) out.push('the page scrolls sideways');
  return out;
});

/** The controls that can be used and do nothing for it: using one must change what is drawn beside it, in the item, or open a session beside the surface. */
async function idle(page) {
  const item = page.locator('.item[data-ref=x]'); const root = await item.elementHandle(); const out = [];
  const beside = (control) => root.evaluate((e, c) => { const n = [...e.querySelectorAll('*')].indexOf(c); const copy = e.cloneNode(true); copy.querySelectorAll('*')[n]?.remove(); return copy.innerHTML; }, control);
  const sessions = () => page.getByRole('dialog', { name: 'Session' }).count();
  for (const control of await item.locator(':is(input, select, textarea, button, summary):visible:enabled').elementHandles()) {
    // A session that an earlier control opened lies over part of the item.
    if (await sessions()) await page.getByRole('dialog', { name: 'Session' }).getByRole('button', { name: 'Close' }).click();
    const before = await beside(control); const open = await sessions(); const uses = [() => control.click(), ...['ArrowRight', 'ArrowDown', '1', 'Enter'].map((key) => () => page.keyboard.press(key))]; let does = false;
    for (const use of uses) { await use(); does = await beside(control) !== before || await sessions() !== open; if (does) break; }
    if (!does) out.push(await control.evaluate((e) => e.outerHTML));
  }
  return out;
}
const finish = async (page) => { await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor(); };

describe('each component', { concurrency: 4 }, () => {
  for (const c of drawn) {
    test(`${c.kind}: on a phone and a desktop, in light and dark, all of it is in its card and can be read`, async (t) => {
      const r = await rig(t); assert.deepEqual((await r.put({ x: item(c) })).problems, []);
      for (const width of [390, 1280]) {
        const page = await openPage(t, r, { width }); await page.getByRole('heading', { name: 'What we show' }).waitFor();
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme }); await until(colorScheme, () => page.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, colorScheme === 'dark'));
          assert.deepEqual(await faults(page), [], `${colorScheme}, ${width} px`);
        }
      }
      assert.deepEqual((await r.quiet()).problems, []);
    });

    test(`${c.kind}: in the parts of a page it has one title, one comment button and no second frame`, async (t) => {
      const r = await rig(t); await r.put({ x: { kind: 'page', title: 'All of it', data: { parts: [{ id: 'a', ...item(c) }] } } });
      const page = await openPage(t, r); const x = page.locator('.item[data-ref=x]'); await x.getByRole('heading', { name: 'What we show' }).waitFor();
      assert.deepEqual([await x.getByRole('heading', { name: 'What we show' }).count(), await page.getByRole('button', { name: 'Comment on What we show' }).count(), await page.locator('main section[data-ref]').count()], [1, 1, 1]);
      assert.equal(await page.getByText("This part doesn't work").count(), 0);
    });

    test(`${c.kind}: its shown source, changed and sent under the same name, is what draws`, async (t) => {
      const r = await rig(t); await r.put({ x: item(c) });
      const { source } = (await r.tool('search_library', { name: c.kind, source: true })).matches[0];
      assert.ok(source.includes(`export default function ${c.name}(`), `${c.name}.tsx must have "export default function ${c.name}(": this test puts its own version around it`);
      const own = `${source.replace(`export default function ${c.name}(`, 'function Shown(')}\nexport default (p) => <div><p>My own version</p><Shown {...p} /></div>;`;
      const page = await openPage(t, r); await page.getByRole('heading', { name: 'What we show' }).waitFor(); assert.equal(await page.getByText('My own version').count(), 0);
      assert.deepEqual((await r.put(undefined, { components: { [c.name]: own } })).problems, []);
      await page.getByText('My own version').waitFor(); await page.getByRole('heading', { name: 'What we show' }).waitFor();
    });

    test(`${c.kind}: on a finished surface a control is off or chooses what to look at, and none puts anything in the queue`, async (t) => {
      const r = await rig(t); await r.put({ x: item(c) }); const page = await openPage(t, r);
      await finish(page); assert.deepEqual(await idle(page), [], 'these can be used and do nothing: disable them');
      const queue = await page.evaluate(() => Object.keys(localStorage).filter((k) => /^code-surface:demo:(text|comments|answers|ticks|fields):/.test(k))); assert.deepEqual(queue, []);
    });
  }
});

test('that check tells a control that chooses what to look at from one that is only not disabled', async (t) => {
  const Own = `import { useState } from 'react';
import { useAddress, useValues } from '@surface/kit';
export default function Own() { const at = useAddress(); const { valueOf, enter } = useValues(); const [n, look] = useState(0); return <div>
  <input type="range" aria-label="Look" min="0" max="3" value={n} onChange={(e) => look(e.target.value)} /><p>Point {n}</p>
  <input aria-label="Owner" value={valueOf(at)} onChange={(e) => enter(at, 'Owner', e.target.value)} /><input aria-label="Off" disabled /></div>; }`;
  const r = await rig(t); await r.put({ x: { kind: 'own' } }, { components: { Own } }); const page = await openPage(t, r); await finish(page);
  const found = await idle(page); assert.equal(found.length, 1); assert.match(found[0], /"Owner"/);
});

test('in a part, a Card that repeats the part draws no frame, and one with a title of its own stays a card', async (t) => {
  const r = await rig(t); const Two = `import { Card } from '@surface/kit';\nexport default ({ title }) => <><Card title={title}>the same</Card><Card>none</Card><Card title="Cost">12</Card><Card title="Risk">low</Card></>;`;
  await r.put({ x: { kind: 'page', title: 'All', data: { parts: [{ id: 'a', kind: 'two', title: 'Part A' }, { id: 'b', kind: 'two' }] } } }, { components: { Two } });
  const page = await openPage(t, r); await page.getByRole('heading', { name: 'Cost' }).first().waitFor();
  assert.deepEqual(await page.locator('main section section').evaluateAll((l) => l.map((e) => e.querySelector('h2')?.textContent)), ['Cost', 'Risk', 'Cost', 'Risk']);
  assert.equal(await page.getByRole('heading', { name: 'Part A' }).count(), 1);
});

/** Items whose parts wait: each component's example, a chart of bars, and the built-in layouts with parts. */
const words = { id: 'say', kind: 'comment', data: { prompt: 'What is missing?' } };
const chart = drawn.find((c) => c.name === 'Chart');
const WAITING = [...drawn.map((c) => [c.kind, item(c)]), ['a chart of bars', item({ kind: chart.kind, example: { ...chart.example, type: 'bars' } })],
  ['plan', { kind: 'plan', data: { items: [{ id: 'a', title: 'One', text: 'Text.', verified: true }, { id: 'b', title: 'Two' }], parts: [words] } }],
  ['compare', { kind: 'compare', data: { options: [{ id: 'a', title: 'One', summary: 'Short.' }, { id: 'b', title: 'Two' }], parts: [words] } }],
  ['idea', { kind: 'idea', data: { pitch: 'A pitch.', sections: [{ id: 'who', title: 'Who', text: 'People.', status: 'open' }], parts: [words] } }],
  ['page', { kind: 'page', data: { parts: [{ id: 'about', ...text('About it.') }, words] } }]];

describe('the parts of what comes with the plugin, waiting', { concurrency: 4 }, () => {
  // Pins: each of them has room for the label of what waits above its first line, and it lies over no other part.
  for (const [what, it] of WAITING) test(`${what}: each shows its label, within itself and over no other`, async (t) => {
    const r = await rig(t);
    for (const width of [390, 1280]) {
      await r.put({ x: it }); const page = await openPage(t, r, { width }); await page.locator('section[data-ref=x], .item[data-ref=x] section').first().waitFor(); await page.waitForLoadState('networkidle');
      const parts = await page.locator('.item[data-ref=x] .part[data-ref^="x/"]').evaluateAll((all) => all.map((e) => e.dataset.ref.slice(2)));
      if (what === 'code-diff') { assert.deepEqual(parts, []); return; } // its lines draw their own marks
      assert.ok(parts.length);
      await r.put({ x: { ...it, needs_you: parts } }); await until('the frames', async () => await page.locator('.item[data-ref=x] .frame').count() === parts.length);
      assert.deepEqual(await page.locator('.item[data-ref=x]').evaluate((root) => {
        const meet = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const all = [...root.querySelectorAll('.part[data-ref^="x/"]')];
        return all.flatMap((e) => {
          const label = e.querySelector(':scope > .frame > .mark'); if (!label) return [`${e.dataset.ref} has no label`];
          const l = label.getBoundingClientRect(); const own = e.getBoundingClientRect();
          const { borderTopWidth, paddingTop } = getComputedStyle(e);
          return [...(l.bottom > own.top + parseFloat(borderTopWidth) + parseFloat(paddingTop) + 0.5 ? [`the label of ${e.dataset.ref} reaches into what it holds`] : []),
            ...(l.left < own.left - 0.5 || l.top < own.top - 0.5 || l.right > own.right + 0.5 || l.bottom > own.bottom + 0.5 ? [`the label of ${e.dataset.ref} leaves it`] : []),
            ...all.filter((o) => o !== e && !o.contains(e) && meet(l, o.getBoundingClientRect())).map((o) => `the label of ${e.dataset.ref} is over ${o.dataset.ref}`)];
        });
      }), [], `${width} px`);
    }
  });
});

test('a page with built-in kinds only asks for no compiled component, and for neither @surface/ui nor radix-ui', async (t) => {
  const r = await rig(t, { items: { a: text('a'), q: choice() } }); const asked = [];
  const page = await openPage(t, r, { init: (p) => { p.on('request', (q) => asked.push(new URL(q.url()).pathname)); } });
  const extra = () => asked.filter((p) => /\/c\/|\/runtime\/(ui|radix-ui)\.js/.test(p));
  await page.getByText('Which store?').waitFor(); await page.waitForLoadState('networkidle').catch(() => {}); assert.deepEqual(extra(), []);
  await r.put({ x: item(drawn[0]) }); await page.getByRole('heading', { name: 'What we show' }).waitFor();
  assert.ok(extra().some((p) => p.includes(`/c/${drawn[0].name}.`)), 'one that is used is asked for, so this test would see it');
});
