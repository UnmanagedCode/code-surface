// Rule: on a phone and on a desktop, what is wider than its card scrolls inside it and stays readable; a finished surface
// says how things ended and waits for nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, rig, settle, text, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const inside = (page) => page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth && document.documentElement.scrollWidth <= innerWidth);
/** Lines that hold fewer than `least` letters though their cell has a longer word. */
const broken = (l) => l.evaluateAll((cells) => cells.flatMap((c) => {
  const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); const out = [];
  while (walk.nextNode()) for (const w of walk.currentNode.data.matchAll(/[\p{L}\p{N}]+/gu)) { const r = document.createRange(); r.setStart(walk.currentNode, w.index); r.setEnd(walk.currentNode, w.index + w[0].length); if (r.getClientRects().length > 1) out.push(w[0]); }
  return out;
}));

test('a table keeps its words whole and scrolls inside its card, as a kind and in markdown', async (t) => {
  const heads = ['Component', 'Responsibility', 'Failure behaviour', 'Recovery', 'Owner', 'Verification'];
  const words = 'Restarts automatically after an interruption';
  const md = `| ${heads.join(' | ')} |\n|${heads.map(() => '---').join('|')}|\n| ${heads.map(() => words).join(' | ')} |`;
  const r = await rig(t, { items: { tab: { kind: 'table', data: { tick: true, columns: heads.map((h, i) => ({ id: `c${i}`, label: h })), rows: [{ id: 'a', ...Object.fromEntries(heads.map((_, i) => [`c${i}`, words])) }] } }, md: text(md), free: { kind: 'html', data: { html: `<table><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr><tr>${heads.map(() => `<td>${words}</td>`).join('')}</tr></table>` } } } });
  for (const width of [390, 1280]) {
    const page = await openPage(t, r, { width });
    for (const name of ['tab', 'md', 'free']) {
      const cells = page.locator(`.item[data-ref=${name}] :is(th, td)`); await cells.first().waitFor();
      assert.deepEqual(await broken(cells), [], `${name} at ${width} px`);
      const least = Math.min(...await cells.evaluateAll((all) => all.filter((c) => c.textContent.length > 20).map((c) => c.getBoundingClientRect().width)));
      assert.ok(least >= 90, `${name} at ${width} px: a column of prose is ${least} px wide`);
    }
    if (width === 390) for (const box of ['.item[data-ref=tab] .overflow-x-auto', '.item[data-ref=md] table', '.item[data-ref=free] table']) assert.ok(await page.locator(box).evaluate((e) => e.scrollWidth > e.clientWidth + 50 && (e.scrollLeft = 60) && e.scrollLeft === 60), `${box} scrolls`);
    assert.ok(await inside(page), `the page itself does not scroll sideways at ${width} px`);
  }
});

test('the text of a wide diagram stays readable, the diagram scrolls in its card, and it can be enlarged', async (t) => {
  const flow = (n) => `flowchart LR\n${Array.from({ length: n - 1 }, (_, i) => `  S${i}[Step number ${i}] --> S${i + 1}[Step number ${i + 1}]`).join('\n')}`;
  const r = await rig(t, { items: { six: { kind: 'diagram', data: { mermaid: flow(6), caption: 'Six' } }, many: { kind: 'diagram', data: { mermaid: flow(14) } }, small: { kind: 'diagram', data: { mermaid: 'graph TD; A-->B' } } } });
  const letters = (l) => l.evaluate((s) => { const e = [...s.querySelectorAll('.nodeLabel, text')].find((x) => x.textContent.trim()); return parseFloat(getComputedStyle(e).fontSize) * (s.getBoundingClientRect().width / s.viewBox.baseVal.width); });
  for (const width of [390, 1280]) {
    const page = await openPage(t, r, { width });
    await until('the diagrams', async () => await page.locator('.diagram svg').count() === 3, 15000);
    for (const name of ['six', 'many', 'small']) { const px = await letters(page.locator(`.item[data-ref=${name}] .diagram svg`)); assert.ok(px >= 12, `${name} at ${width} px: letters of ${px} px`); }
    assert.ok(await page.locator('.item[data-ref=many] .diagram').evaluate((e) => e.scrollWidth > e.clientWidth), 'it scrolls');
    assert.ok(await inside(page));
    const button = page.locator('.item[data-ref=six]').getByRole('button', { name: 'Enlarge' }); await button.click();
    const large = page.getByRole('dialog', { name: 'Six' }); const first = await letters(large.locator('svg').last());
    assert.ok(first >= 20, `enlarged: ${first} px`);
    await large.getByRole('button', { name: 'Larger' }).click(); assert.ok(await letters(large.locator('svg').last()) > first);
    await page.keyboard.press('Escape'); await large.waitFor({ state: 'hidden' });
  }
});

test('a short word stays whole in a tight row, and a very long one breaks inside its card, in every built-in kind', async (t) => {
  const long = 'x'.repeat(70);
  const r = await rig(t, { items: {
    row: { kind: 'html', data: { html: '<div style="display:flex;gap:12px"><div style="width:90%">bar</div><span class="n">88</span></div>' } },
    text: text(`${long}\n\n- ${long}`), q: { kind: 'choice', data: { prompt: long, options: [{ id: 'a', label: long, description: long }, { id: 'b', label: 'B' }] } },
    plan: { kind: 'plan', data: { summary: long, items: [{ id: 'a', title: long, text: long, basis: long }] } },
    cmp: { kind: 'compare', data: { criteria: [{ id: 'k', label: long }], options: [{ id: 'a', title: long, summary: long, values: { k: long }, pros: [long], cons: [long] }] } },
    idea: { kind: 'idea', data: { pitch: long, sections: [{ id: 'a', title: long, text: long, status: 'assumption' }] } },
    note: { kind: 'comment', data: { prompt: long } },
    titled: { ...text('short'), title: long },
  } });
  for (const width of [390, 1280]) {
    const page = await openPage(t, r, { width }); await page.locator('.n').waitFor();
    assert.deepEqual(await broken(page.locator('.n')), []);
    const out = await page.locator('.item').evaluateAll((all) => all.flatMap((card) => { const edge = card.getBoundingClientRect(); const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT); const bad = new Set();
      while (walk.nextNode()) { const e = walk.currentNode; if (!e.data.includes('xxx')) continue; const g = document.createRange(); g.selectNodeContents(e); for (const b of g.getClientRects()) if (b.right > edge.right + 1 && !e.parentElement.closest('.overflow-x-auto')) bad.add(`${card.dataset.ref}: ${e.parentElement.outerHTML.slice(0, 90)}`); }
      return [...bad]; }));
    assert.deepEqual(out, [], `at ${width} px`);
    assert.ok(await inside(page), `the page itself does not scroll sideways at ${width} px`);
  }
});

test('a long button label wraps inside its card', async (t) => {
  const label = `Watch the worker that is moving the old invoices ${'x'.repeat(60)}`;
  const r = await rig(t, { items: { s: { kind: 'session-dialog', data: { label } } } });
  const page = await openPage(t, r, { width: 390 });
  const button = await page.getByRole('button', { name: label }).boundingBox(); const card = await page.locator('.item').boundingBox();
  assert.ok(button.x >= card.x && button.x + button.width <= card.x + card.width, `${button.x + button.width} of ${card.x + card.width}`);
  assert.ok(await page.getByRole('button', { name: label }).evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight), 'the label is inside the button');
});

for (const [how, act, says] of [['approved', 'Approve', 'You approved this plan.'], ['sent back', 'Send back', 'You sent this plan back.'], ['left open', null, 'This plan was not decided.']]) test(`a finished surface tells that its plan was ${how}, and waits for nothing`, async (t) => {
  const r = await rig(t);
  await r.cc.turn(() => r.cc.plan(block({ items: { p: plan(), q: choice(), chat: choice('In chat?', ['Yes', 'No']), open: choice('Never answered?', ['Yes', 'No']) } }))); await settle();
  const page = await openPage(t, r);
  await page.locator('.item[data-ref=q]').getByText('Files').click();
  await page.getByRole('button', { name: act ? new RegExp(`^${act}`) : 'Send', exact: !act }).click();
  await page.getByText('Waiting for the next update').waitFor();
  r.cc.end(); await r.cc.turn(r.quiet, () => r.cc.ask([{ question: 'In chat?', options: [{ label: 'Yes' }, { label: 'No' }] }])); r.cc.echo('Answer to "In chat?": "Yes"'); await r.submit({ text: 'bye' }); await settle();
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByText('This surface is finished').waitFor();
  for (const again of [false, true]) {
    if (again) { await r.stop(); await r.boot(r.app.port); await page.reload(); await page.getByText('This surface is finished').waitFor(); }
    await page.getByText(says).waitFor();
    assert.match(await page.locator('.item[data-ref=q]').innerText(), /You answered: Files/);
    assert.match(await page.locator('.item[data-ref=chat]').innerText(), /Answered in chat/);
    assert.match(await page.locator('.item[data-ref=open]').innerText(), /Not answered/);
    assert.equal(await page.getByText(/Waiting for|Connecting|Reconnecting|not running/).count(), 0);
    assert.equal(await page.getByRole('button', { name: /^(Approve|Send)/ }).count(), 0);
  }
  await page.getByRole('button', { name: 'Reopen' }).click(); await page.locator('.composer').waitFor();
});
