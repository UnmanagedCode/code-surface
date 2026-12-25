// The page in a real browser. Criteria 3 to 7, 9 to 11.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { block, choice, plan, rig, settle, sleep, text, until } from './rig.mjs';

let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

async function openPage(t, r, { width = 1100, height = 800 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  t.after(() => ctx.close());
  await page.goto(`${r.url}?s=demo`);
  await page.locator('.composer').waitFor();
  page.box = page.getByLabel('Message to the conductor');
  page.send = () => page.getByRole('button', { name: 'Send', exact: true }).click();
  return page;
}
const table = { kind: 'table', version: 1, title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Name' }, { id: 'cost', label: 'Cost' }], rows: [{ id: 'a', name: 'Alpha', cost: 10 }, { id: 'b', name: 'Beta', cost: 9 }] } };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('criterion 5: a changed file appears without a reload; typed text, focus and scroll stay', async (t) => {
  const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i}`).join('\n\n');
  const r = await rig(t, { files: { 'a.json': text('before'), 'm.json': text(long), 'z.json': { kind: 'comment', version: 1, data: { prompt: 'Your view' } } } });
  const page = await openPage(t, r);
  await page.evaluate(() => { window.sameDocument = true; });
  await page.getByLabel('Your view').fill('half a tho');
  const top = await page.locator('main').evaluate((m) => m.scrollTop);
  assert.ok(top > 500, 'the page is scrolled down');
  const y = await page.getByLabel('Your view').evaluate((e) => e.getBoundingClientRect().top);
  r.write('a.json', text('after'));
  r.write('new.json', text('brand new'));
  await page.getByText('after', { exact: true }).waitFor({ state: 'attached' });
  await page.getByText('brand new').waitFor({ state: 'attached' });
  await page.keyboard.type('ught');
  assert.equal(await page.getByLabel('Your view').inputValue(), 'half a thought');
  assert.ok(Math.abs(await page.getByLabel('Your view').evaluate((e) => e.getBoundingClientRect().top) - y) < 120, 'what the user was looking at stayed in view');
  assert.equal(await page.evaluate(() => window.sameDocument), true);
  await page.reload();
  assert.equal(await page.getByLabel('Your view').inputValue(), 'half a thought', 'a draft survives a reload');
});

test('criterion 5: a draft inside the very item that changes survives', async (t) => {
  const r = await rig(t, { files: { 'p.json': plan('Old title') } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Comment on Step two' }).click();
  await page.getByLabel('Your comment on Step two').fill('keep me');
  r.write('p.json', plan('New title'));
  await page.getByText('New title').waitFor();
  assert.equal(await page.getByLabel('Your comment on Step two').inputValue(), 'keep me');
});

test('criterion 6: every kind of broken item has a readable fallback and its neighbours work', async (t) => {
  const r = await rig(t, { files: { 'bad.json': '{"kind": ', 'odd.json': { kind: 'hologram', version: 1, data: { x: 'rawdata' } }, 'future.json': { kind: 'text', version: 9, data: { text: 'x' } }, 'wrong.json': { kind: 'table', version: 1, data: {} }, 'boom.json': { kind: 'boom', version: 1, data: {} }, 'dia.json': { kind: 'diagram', version: 1, data: { mermaid: 'graph TD; A--' } }, 'z.json': choice() },});
  r.write('../_components/boom.js', 'export default () => { throw new Error("kaboom"); }');
  const page = await openPage(t, r);
  for (const s of ['not valid JSON', 'no component called "hologram"', 'draws up to version 1', '"columns" must be a list', 'kaboom', 'This diagram could not be drawn']) await page.getByText(s).first().waitFor({ timeout: 15000 });
  await page.getByText('SQLite').click();
  await page.send();
  await until('the answer', () => r.cc.prompts().length);
  await page.getByText('You answered: SQLite').waitFor();
});

test('criterion 7: sorting, ticking, picking and typing send nothing; Send sends one message with all of it', async (t) => {
  const r = await rig(t, { files: { 't.json': table, 'q.json': choice() } });
  const page = await openPage(t, r);
  const before = r.cc.frames.length;
  await page.getByRole('button', { name: 'Cost' }).click();
  assert.match(await page.locator('tbody tr').first().innerText(), /Beta/, 'numbers sort as numbers');
  await page.getByLabel('Tick Alpha').click();
  await page.getByText('Files').click();
  await page.getByRole('button', { name: 'Comment on Beta' }).click();
  await page.getByLabel('Your comment on Beta').fill('cheap?');
  await page.box.fill('Overall yes');
  await sleep(200);
  assert.equal(r.cc.frames.length, before);
  await page.send();
  await page.getByText('Waiting for the next update').waitFor();
  assert.equal(r.cc.prompts().length, 1);
  for (const s of ['Overall yes', '(q): Files', 'On "Beta" (t/b): cheap?', 'Ticked in "Risks" (t): Alpha']) assert.ok(r.cc.prompts()[0].includes(s), s);
  assert.equal(await page.box.inputValue(), '');
  assert.match(await page.locator('tbody tr').first().innerText(), /Beta/, 'the sort is not part of what was sent');
});

test('criterion 3: a failed or stale send keeps everything on screen and says why', async (t) => {
  const r = await rig(t, { files: { 'q.json': choice() } });
  const page = await openPage(t, r);
  await page.getByText('Files').click();
  await page.box.fill('my words');
  r.cc.hooks.prompt = () => 'refuse';
  await page.send();
  await page.getByRole('alert').getByText('Nothing was sent').waitFor();
  assert.equal(await page.box.inputValue(), 'my words');
  r.write('q.json', choice('Which store?', ['Files', 'Postgres']));
  await page.getByText('This question changed after you answered it').waitFor();
  r.cc.hooks.prompt = null;
  await page.send();
  await page.getByRole('alert').getByText(/Nothing was sent.*changed after you answered it/).waitFor();
  assert.equal(await page.box.inputValue(), 'my words');
  await page.getByText('Files').click(); await page.getByText('Files').click();
  await page.send();
  await page.getByText('Waiting for the next update').waitFor();
  assert.equal(r.cc.prompts().filter((p) => p.includes('my words')).length, 2, 'one refused by cc, none for the stale one, one delivered');
});

test('criterion 3: pressing Send again after a lost reply does not send twice', async (t) => {
  const r = await rig(t);
  const page = await openPage(t, r);
  await page.box.fill('only once');
  let lost = false;
  await page.route('**/api/submit', async (route) => { if (lost) return route.continue(); lost = true; await route.fetch(); return route.abort(); });
  await page.send();
  await page.getByRole('alert').waitFor();
  await page.send();
  await until('the box to clear', async () => (await page.box.inputValue()) === '');
  assert.equal(r.cc.prompts().length, 1);
});

test('criterion 11: a missing "verified" reads as unverified, the full plan is one click away, and approving works', async (t) => {
  const r = await rig(t);
  r.cc.row.mode = 'plan';
  r.cc.turn(() => r.cc.plan(`The whole reasoning.${block({ items: { p: plan() } })}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('1 of 2 items are not verified').waitFor();
  assert.match(await page.locator('.step.unverified').innerText(), /Step two\s+Unverified/);
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), false);
  await page.getByText('Full plan text').click();
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), true);
  await page.getByRole('button', { name: 'Comment on Step two' }).click();
  await page.getByLabel('Your comment on Step two').fill('careful');
  await page.getByRole('button', { name: 'Approve with 1 note' }).click();
  await page.getByText('This plan was already approved.').waitFor();
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
  assert.equal(await page.getByRole('button', { name: 'Approve' }).isDisabled(), true);
});

test('a plan that was only written as a file cannot be approved', async (t) => {
  const r = await rig(t, { files: { 'p.json': plan() } });
  const page = await openPage(t, r);
  await page.getByText('has not been submitted as a plan').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Approve' }).isDisabled(), true);
});

test('criteria 4 and 9: free HTML and an agent-made component work by name, and any element can be pointed at', async (t) => {
  const r = await rig(t, { files: { 'free.json': { kind: 'html', version: 1, title: 'Sketch', data: { html: '<p id="p">plain</p><button>A box</button><input data-field="size" data-label="Size"><script>document.getElementById("p").textContent = "scripted";</script>' } }, 'g.json': { kind: 'gauge', version: 1, data: { value: 7 } }, 'i.json': { kind: 'image', version: 1, data: { src: 'pic.png', alt: 'A picture' } } } });
  r.write('../_components/gauge.js', "import { html } from '../surface.js';\nexport default ({ data }) => html`<meter max=\"10\" value=${data.value}></meter><b>Gauge ${data.value}</b>`;");
  fs.writeFileSync(path.join(r.surfaceDir, 'pic.png'), PNG);
  const page = await openPage(t, r);
  await page.getByText('scripted').waitFor();
  await page.getByText('Gauge 7').waitFor();
  assert.equal(await until('the image', () => page.getByAltText('A picture').evaluate((i) => i.naturalWidth)), 1);
  await page.locator('[data-field=size]').fill('XL');
  await page.getByRole('button', { name: /Point/ }).click();
  await page.getByRole('button', { name: 'A box' }).click();
  await page.getByLabel('Your comment', { exact: true }).fill('bigger');
  await page.getByRole('button', { name: 'Done' }).click();
  r.write('free.json', { kind: 'html', version: 1, title: 'Sketch', data: { html: '<input data-field="size" data-label="Size"><i>v2</i>' } });
  await page.getByText('v2').waitFor();
  assert.equal(await page.locator('[data-field=size]').inputValue(), 'XL');
  await page.send();
  await until('the message', () => r.cc.prompts().length);
  assert.ok(r.cc.prompts()[0].includes('On "A box" in Sketch (free): bigger'), r.cc.prompts()[0]);
  assert.ok(r.cc.prompts()[0].includes('"Size" (free/size): XL'), r.cc.prompts()[0]);
});

test('the session dialog opens only when asked, and the page fits a phone', async (t) => {
  const r = await rig(t, { files: { 'a.json': { kind: 'compare', version: 1, data: { options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } }, 't.json': table, 'q.json': choice(), 'p.json': plan() } });
  const page = await openPage(t, r, { width: 390, height: 800 });
  assert.equal(await page.locator('iframe').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Session' }).click();
  assert.match(await page.locator('iframe').getAttribute('src'), /\?focus=sess1&in=surface$/);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await page.locator('iframe').count(), 0);
});

test('criterion 9: a value set by an agent-made component goes out with the next message, as the guide describes', async (t) => {
  const r = await rig(t, { files: { 'size.json': { kind: 'size', version: 1, data: {} } } });
  r.write('../_components/size.js', `import { html, useAddress, useDraft } from '../surface.js';
export default () => { const ref = useAddress(); const [f, set] = useDraft('fields', ref);
  return html\`<button onClick=\${() => set({ ref, label: 'Size', value: '3' })}>Three</button><i>\${f?.value ?? 'unset'}</i>\`; };`);
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Three' }).click();
  await page.getByText('3', { exact: true }).waitFor();
  assert.equal(r.cc.prompts().length, 0, 'setting it sends nothing');
  await page.send();
  await until('the message', () => r.cc.prompts().length === 1);
  assert.match(r.cc.prompts()[0], /Size.*3/s);
});

test('criterion 4: the comment button never covers the content of a named element', async (t) => {
  const r = await rig(t, { files: { 'bar.json': { kind: 'bar', version: 1, data: {} } } });
  r.write('../_components/bar.js', "import { html, Part } from '../surface.js';\nexport default () => html`<${Part} id=\"a\" label=\"Hosted\"><div style=\"display:flex;justify-content:flex-end\"><span>12 min</span></div></${Part}>`;");
  const page = await openPage(t, r, { width: 390 });
  const content = await page.getByText('12 min').boundingBox();
  const button = await page.getByRole('button', { name: 'Comment on Hosted' }).boundingBox();
  assert.ok(content.x + content.width <= button.x, `content ends at ${content.x + content.width}, button starts at ${button.x}`);
  r.write('../_components/bar.js', "import { html } from '../surface.js';\nexport default () => html`<b>redrawn</b>`;");
  await page.getByText('redrawn').waitFor(); // an edited component reloads by itself
});

test('criterion 3: with two tabs open no draft is lost and none goes out twice', async (t) => {
  const r = await rig(t, { files: { 'q.json': choice(), 'h.json': { kind: 'html', version: 1, data: { html: '<input data-field="size" data-label="Size">' } }, 'p.json': plan() } });
  const a = await openPage(t, r);
  const b = await a.context().newPage(); b.setDefaultTimeout(5000);
  await b.goto(`${r.url}?s=demo`); await b.locator('.composer').waitFor();
  const box = (p) => p.getByLabel('Message to the conductor');
  await box(a).fill('from A');
  await b.getByText('Files').click();
  await a.getByRole('button', { name: 'Comment on Step two' }).click();
  await a.getByLabel('Your comment on Step two').fill('why');
  await b.locator('[data-field=size]').fill('XL');
  for (const p of [a, b]) {
    await until('the drafts of both', async () => (await box(p).inputValue()) === 'from A' && (await p.locator('[data-field=size]').inputValue()) === 'XL'
      && (await p.getByLabel('Your comment on Step two').inputValue().catch(() => '')) === 'why' && (await p.getByLabel('Files').isChecked()));
  }
  await a.reload(); await a.locator('.composer').waitFor();
  assert.equal(await box(a).inputValue(), 'from A');
  // Both tabs send while the first message is still on its way.
  let release; const held = new Promise((done) => { release = done; });
  r.cc.hooks.prompt = () => held;
  const send = (p) => p.getByRole('button', { name: 'Send', exact: true }).click();
  await Promise.all([send(a), send(b)]);
  await until('the first to reach cc', () => r.cc.prompts().length); await sleep(150);
  await box(b).fill('typed meanwhile');
  release();
  await until('what was sent to clear', async () => !(await a.getByText('to send').count()) && !(await b.getByText('to send').count()));
  await sleep(100);
  assert.equal(r.cc.prompts().length, 1);
  for (const s of ['from A', 'Files', 'why', 'XL']) assert.ok(r.cc.prompts()[0].includes(s), s);
  for (const p of [a, b]) assert.equal(await box(p).inputValue(), 'typed meanwhile', 'an edit made during the send is kept');
});

test('criterion 11: a plan inside another layout has the full text and the decision, and can be approved', async (t) => {
  const r = await rig(t);
  r.cc.row.mode = 'plan';
  r.cc.turn(() => r.cc.plan(`The whole reasoning.${block({ items: { p: { kind: 'page', version: 1, data: { parts: [{ id: 'steps', kind: 'plan', data: plan().data }] } } } })}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('Full plan text').click();
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), true);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByText('This plan was already approved.').waitFor();
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
});

test('criterion 6: an image that is missing says so every time, and appears once the item is rewritten', async (t) => {
  const item = { kind: 'image', version: 1, data: { src: 'none.png', alt: 'Late' } };
  const r = await rig(t, { files: { 'i.json': item } });
  const page = await openPage(t, r);
  for (let i = 0; i < 8; i++) { await page.getByText('This image could not be loaded').waitFor(); await page.reload(); await page.locator('.composer').waitFor(); }
  fs.writeFileSync(path.join(r.surfaceDir, 'none.png'), PNG);
  r.write('i.json', item);
  assert.equal(await until('the image', () => page.getByAltText('Late').evaluate((i) => i.naturalWidth)), 1);
});

test('a free-HTML field goes back to what its HTML says once sent, and a refused send leaves it alone', async (t) => {
  const r = await rig(t, { files: { 'h.json': { kind: 'html', version: 1, data: { html: '<input data-field="size" value="M"><input type="checkbox" data-field="ok"><select data-field="c"><option>red</option><option>blue</option></select>' } } } });
  const page = await openPage(t, r);
  const size = page.locator('[data-field=size]');
  await size.fill('XL'); await page.locator('[data-field=ok]').click(); await page.locator('select').selectOption('blue');
  r.cc.hooks.prompt = () => 'refuse';
  await page.send(); await page.getByRole('alert').waitFor();
  assert.equal(await size.inputValue(), 'XL');
  r.cc.hooks.prompt = null;
  await page.send(); await page.getByText('Waiting for the next update').waitFor();
  await until('the field to reset', async () => (await size.inputValue()) === 'M');
  assert.equal(await page.locator('[data-field=ok]').isChecked(), false);
  assert.equal(await page.locator('select').inputValue(), 'red');
});

// Invariant: a comment button covers no text, no control and no other button, in any layout.
test('no comment button covers anything, in every layout, at both widths, for short and long content', async (t) => {
  const r = await rig(t);
  const words = 'interoperability and reasonably long words that fill the line up to its right edge '.repeat(5);
  const names = [];
  for (const [size, w] of [['short', 'Hi'], ['long', words]]) for (const title of [undefined, w]) {
    const t1 = title && { title };
    const md = { text: w }; const ask = { prompt: w, options: [{ id: 'a', label: w }, { id: 'b', label: 'B' }] };
    const rows = { tick: true, columns: [{ id: 'name', label: w.slice(0, 40) }, { id: 'days', label: 'Days' }], rows: [{ id: 'x', name: w, days: 3 }] };
    const options = [{ id: 'a', title: w, summary: w, recommended: true, pros: [w] }, { id: 'b', title: w }];
    const steps = [{ id: 'a', title: w, detail: w, verified: true, basis: w }, { id: 'b', title: w }];
    const leaves = [['text', md], ['choice', ask], ['table', rows], ['comment', { prompt: w }], ['html', { html: `<p>${w}</p>` }], ['session-dialog', { label: 'Open' }],
      ['html', { html: `<div style="position:relative;background:#eee;padding:8px">${w}</div>` }, 'relative'], ['html', { html: `<header style="position:sticky;top:0;z-index:10;background:#fde">${w}</header>` }, 'sticky'], ['image', { src: `data:image/png;base64,${PNG.toString('base64')}`, caption: w }], ['diagram', { mermaid: 'graph LR; A-->B', caption: w }]];
    const parts = leaves.map(([kind, data, also = '']) => ({ id: `p-${kind}${also}`, kind, ...t1, data }));
    const layouts = [['idea', { pitch: w, sections: [{ id: 's', title: w, text: w, status: 'open' }], parts }], ['compare', { options, parts }], ['plan', { summary: w, items: steps, parts }], ['page', { parts }]];
    const nested = ['page', { parts: layouts.map(([kind, data]) => ({ id: `n-${kind}`, kind, ...t1, data })) }];
    for (const [kind, data, also = ''] of [...leaves, ...layouts, nested]) {
      const name = `${size}-${title ? 'titled' : 'untitled'}-${kind}${also}${data === nested[1] ? '-nested' : ''}`;
      names.push(name); r.write(`${name}.json`, { kind, version: 1, ...t1, data });
    }
  }
  for (const width of [1280, 390]) {
    const page = await openPage(t, r, { width });
    await until('everything to be drawn', async () => await page.locator('.diagram svg').count() === 4 * 9 && !(await page.getByText('Loading…').count()), 15000);
    const { bad, buttons } = await page.evaluate(() => {
      // What a scrolling box or the item cuts off is not on screen.
      const seen = (el, q) => { let { left, right, top, bottom } = q; for (let p = el; p && p.tagName !== 'MAIN'; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { const c = p.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); } return { left, right, top, bottom }; };
      const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      const bad = []; let buttons = 0;
      for (const item of document.querySelectorAll('.item')) {
        const bs = [...item.querySelectorAll('.comment-btn')]; const rects = bs.map((b) => b.getBoundingClientRect());
        buttons += bs.length;
        const report = (what, el, q) => rects.forEach((b, i) => { if (bs[i] !== el && hit(b, q)) bad.push(`${item.dataset.ref}: ${bs[i].parentElement.dataset.ref ?? 'row'} covers ${what}`); });
        const walk = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const n = walk.currentNode; const el = n.parentElement;
          if (!n.data.trim() || el.closest('.comment-btn, style')) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          for (const q of range.getClientRects()) report(`text "${n.data.slice(0, 15)}"`, null, seen(el, q));
        }
        for (const c of item.querySelectorAll('button, input, textarea, img')) report(c.className || c.tagName, c, seen(c.parentElement, c.getBoundingClientRect()));
        const box = item.getBoundingClientRect();
        rects.forEach((b, i) => { if (!bs[i].closest('.scroll') && (b.right > box.right || b.left < box.left || b.top < box.top || b.bottom > box.bottom)) bad.push(`${item.dataset.ref}: a button is outside its item`); if (b.width < 30 || b.height < 35) bad.push(`${item.dataset.ref}: a button is small`); });
      }
      return { bad: [...new Set(bad)], buttons };
    });
    assert.ok(buttons > names.length, 'the buttons are there');
    assert.deepEqual(bad, [], `${width} px: ${bad.length}`);
  }
});

// Invariant: a tap on a comment button reaches it, whatever a part holds, and the page's own layers stay above it.
test('positioned free HTML takes no tap from a comment button, and the page\'s own layers cover the buttons', async (t) => {
  const free = (style) => ({ kind: 'html', version: 1, data: { html: `<div style="${style};background:#eee;padding:8px">A banner</div>` } });
  const r = await rig(t, { files: { 'a.json': free('position:relative'), 'b.json': free('position:sticky;top:0;z-index:10'), 'c.json': { kind: 'page', version: 1, data: { parts: [{ id: 'x', ...free('position:relative;z-index:99') }] } }, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`t${i}.json`, text('Filler')])) } });
  for (const width of [1280, 390]) {
    const page = await openPage(t, r, { width });
    await page.getByText('A banner').nth(2).waitFor();
    const missed = await page.evaluate(() => [...document.querySelectorAll('.comment-btn')].flatMap((b) => {
      b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect();
      return [[0.5, 0.5], [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]].filter(([x, y]) => document.elementFromPoint(q.left + q.width * x, q.top + q.height * y) !== b).map(() => b.parentElement.dataset.ref);
    }));
    assert.deepEqual(missed, [], `${width} px`);
    // The box that point mode opens and the session panel, laid over the buttons.
    await page.getByRole('button', { name: '💬 Point' }).click();
    await page.getByText('Filler').last().click();
    await page.getByRole('button', { name: 'Session', exact: true }).click();
    for (const layer of ['.pointed', '.dialog']) {
      const over = await page.evaluate((sel) => {
        const box = document.querySelector(sel); box.style.cssText = 'inset: 0; width: 100%; height: 100%; transform: none;';
        const wrong = [...document.querySelectorAll('.comment-btn')].filter((b) => { const q = b.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return e && b.contains(e); }).length;
        return wrong;
      }, layer);
      assert.equal(over, 0, `${layer} at ${width} px`);
    }
    const bars = await page.evaluate(() => { document.querySelectorAll('.pointed, .dialog').forEach((e) => { e.style.display = 'none'; }); const m = document.querySelector('main'); let wrong = 0; for (let y = 0; y <= m.scrollHeight; y += 7) { m.scrollTop = y; for (const b of document.querySelectorAll('.comment-btn')) { const q = b.getBoundingClientRect(); for (const s of ['.top', '.composer']) { const c = document.querySelector(s).getBoundingClientRect(); const py = Math.max(q.top, c.top) + 2; if (py < Math.min(q.bottom, c.bottom) - 2 && b.contains(document.elementFromPoint(q.left + q.width / 2, py))) wrong++; } } } return wrong; });
    assert.equal(bars, 0, `the bars at ${width} px`);
  }
});
