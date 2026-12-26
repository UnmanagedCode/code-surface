// Rule: on a phone and on a desktop, what is wider than its card scrolls inside it and stays readable; a finished surface
// says how things ended and waits for nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { block, choice, plan, settle, text, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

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
    const all = () => large.locator('svg').last().evaluate((s) => { const b = s.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; });
    assert.ok(await all() ? first >= 12 : first >= 20, `enlarged: ${first} px`);
    assert.equal(await all(), width === 1280, 'it opens with all of it in view where that can be read');
    await large.getByRole('button', { name: 'Fit' }).click(); assert.ok(await all(), 'Fit shows all of it');
    const fitted = await letters(large.locator('svg').last()); await large.getByRole('button', { name: 'Larger' }).click(); assert.ok(await letters(large.locator('svg').last()) > fitted);
    await page.keyboard.press('Escape'); await large.waitFor({ state: 'hidden' });
  }
});

test('in a table wider than its card, the button and the box to comment on a row are in view, and so is what is typed', async (t) => {
  const heads = ['Component', 'Responsibility', 'Failure behaviour', 'Recovery', 'Owner', 'Verification']; const words = 'Restarts automatically after an interruption';
  const r = await rig(t, { items: { tab: { kind: 'table', data: { tick: true, columns: heads.map((h, i) => ({ id: `c${i}`, label: h })), rows: ['a', 'b'].map((id) => ({ id, ...Object.fromEntries(heads.map((_, i) => [`c${i}`, i ? words : `Row ${id}`])) })) } } } });
  const page = await openPage(t, r, { width: 390 }); const card = await page.locator('section.item').boundingBox();
  const within = async (l) => { const b = await l.boundingBox(); assert.ok(b.x >= card.x && b.x + b.width <= card.x + card.width, `${b.x} to ${b.x + b.width} in ${card.x} to ${card.x + card.width}`); };
  const button = page.getByRole('button', { name: 'Comment on Row b' }); await within(button); await button.click();
  const box = page.getByLabel('Your comment on Row b'); await box.fill('A remark that is long enough to need more than one line on a phone.'); await within(box);
  await page.locator('[data-ref=tab] .overflow-x-auto').evaluate((e) => { e.scrollLeft = 300; }); await within(box); await within(button);
  assert.ok(await box.evaluate((e) => e.scrollWidth <= e.clientWidth));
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
    const out = await page.locator('section.item').evaluateAll((all) => all.flatMap((card) => { const edge = card.getBoundingClientRect(); const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT); const bad = new Set();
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
  const button = await page.getByRole('button', { name: label }).boundingBox(); const card = await page.locator('section.item').boundingBox();
  assert.ok(button.x >= card.x && button.x + button.width <= card.x + card.width, `${button.x + button.width} of ${card.x + card.width}`);
  assert.ok(await page.getByRole('button', { name: label }).evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight), 'the label is inside the button');
});

for (const [how, act, says] of [['approved', 'Approve', 'You approved this plan.'], ['sent back', 'Send back', 'You sent this plan back.'], ['left open', null, 'This plan was not decided here.']]) test(`a finished surface tells that its plan was ${how}, and waits for nothing`, async (t) => {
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
    assert.match(await page.locator('.item[data-ref=chat]').innerText(), /Not answered here/);
    assert.match(await page.locator('.item[data-ref=open]').innerText(), /Not answered here/);
    assert.equal(await page.getByText(/Waiting for|Connecting|Reconnecting|not running/).count(), 0);
    assert.equal(await page.getByRole('button', { name: /^(Approve|Send)/ }).count(), 0);
  }
  await page.getByRole('button', { name: 'Reopen' }).click(); await page.locator('[data-dock] footer').waitFor();
});

test('on a finished surface nothing can be entered and nothing unsent shows; reopened, it takes input again and has the drafts', async (t) => {
  const own = `import { useAddress, useDraft } from '@surface/kit';\nexport default () => { const ref = useAddress(); const [d, set] = useDraft('fields', ref); const [on, tick] = useDraft('ticks', ref + '/t'); return <><input aria-label="Own" value={d?.value ?? ''} onChange={(e) => set({ ref, label: 'Own', value: e.target.value })} /><input type="checkbox" aria-label="Own tick" checked={!!on} onChange={() => tick(on ? null : { ref, label: 'Own tick' })} /></>; };`;
  const r = await rig(t, { items: { c: { kind: 'comment', data: { prompt: 'Why?' } }, tab: { kind: 'table', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'Row' }] } }, h: { kind: 'html', data: { html: '<input data-field="size"><input type="checkbox" data-field="ok">' } }, q: { kind: 'choice', data: { prompt: 'Which?', options: [{ id: 'f', label: 'Files' }] } } } });
  await r.put({ o: { kind: 'own' } }, { components: { Own: own } });
  const page = await openPage(t, r); const fields = { why: page.getByRole('textbox', { name: 'Why?', exact: true }), size: page.locator('[data-field=size]'), row: page.getByLabel('Your comment on Row'), own: page.getByLabel('Own', { exact: true }), words: page.getByLabel('Your own words on Which?') }; const boxes = [page.getByLabel('Tick Row'), page.locator('[data-field=ok]'), page.getByLabel('Own tick'), page.getByLabel('Files')];
  await page.getByRole('button', { name: 'Comment on Row' }).click();
  for (const [k, f] of Object.entries(fields)) await f.fill(k); for (const b of boxes) await b.click();
  await page.getByRole('button', { name: 'Point' }).click(); await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor();
  for (const f of [fields.why, fields.size, boxes[0], boxes[1], boxes[3]]) assert.ok(await f.isDisabled());
  assert.deepEqual([await fields.why.inputValue(), await fields.size.inputValue(), await fields.own.inputValue(), await fields.row.count(), await fields.words.count(), await page.locator('main :checked').count(), await page.getByText('Not sent yet').count()], ['', '', '', 0, 0, 0, 0]);
  await fields.own.fill('changed').catch(() => {}); assert.equal(await fields.own.inputValue(), '', "an agent's own field takes nothing either");
  await page.getByText('Row', { exact: true }).click(); assert.equal(await page.getByLabel('Your comment', { exact: true }).count(), 0, 'pointing ended too');
  await page.getByRole('button', { name: 'Reopen' }).click(); await page.locator('[data-dock] footer').waitFor();
  for (const [k, f] of Object.entries(fields)) { assert.equal(await f.inputValue(), k); await f.fill(`${k}!`); } for (const b of boxes) assert.ok(await b.isChecked());
  await page.send(); await until('the message', () => r.cc.prompts().length); for (const w of ['why!', 'size!', 'row!', 'own!', 'words!', 'Files', 'Own tick', 'Ticked']) assert.ok(r.cc.prompts()[0].includes(w), w);
});

test("on a finished surface an agent's own list of the queue and the word of a refused send name nothing unsent; both are back after Reopen", async (t) => {
  const Queue = `import { useQueue } from '@surface/kit';\nexport default () => { const { text, entries } = useQueue(); return <p data-testid="queue">{[text, ...entries.map((e) => e.label + ': ' + e.says)].join(' | ')}</p>; };`;
  const r = await rig(t, { items: { c: { kind: 'comment', data: { prompt: 'Why?' } } } }); await r.put({ o: { kind: 'queue' } }, { components: { Queue } }); const page = await openPage(t, r); const queue = page.getByTestId('queue'); const alert = page.getByRole('alert');
  await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('because'); await page.box.fill('hello'); const all = 'hello | Message: hello | Why?: because'; await until('the queue', async () => await queue.innerText() === all);
  r.cc.hooks.prompt = () => 'refuse'; await page.send(); await alert.getByText('because').waitFor();
  await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor(); assert.deepEqual([(await queue.innerText()).trim(), await alert.count(), await page.getByText('because').count()], ['', 0, 0]);
  await page.getByRole('button', { name: 'Reopen' }).click(); await alert.getByText('because').waitFor(); assert.equal(await queue.innerText(), all);
});

test('a list or an object where text is expected is drawn in words, never as code', async (t) => {
  const v = { list: ['alpha', 'beta'], object: { min: 1, max: { hour: 5, sure: true } } };
  const r = await rig(t);
  await r.put({ cmp: { kind: 'compare', data: { criteria: [{ id: 'l', label: 'List' }, { id: 'o', label: 'Object' }], options: [{ id: 'a', title: 'A', values: { l: v.list, o: v.object } }] } }, tab: { kind: 'table', data: { columns: [{ id: 'l', label: 'List' }, { id: 'o', label: 'Object' }], rows: [{ id: 'a', l: v.list, o: v.object }] } }, own: { kind: 'own', data: { v } } }, { components: { Own: `import { Md } from '@surface/kit';\nexport default ({ data }) => <><Md text={data.v.list} /><Md text={data.v.object} /></>;` } });
  const page = await openPage(t, r);
  for (const n of ['cmp', 'tab', 'own']) for (const words of ['alpha, beta', 'min: 1, max: (hour: 5, sure: Yes)']) await page.locator(`.item[data-ref=${n}]`).getByText(words).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /\[object|[{}]/);
});
