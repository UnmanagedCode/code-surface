// Rule: a chart draws every number where it belongs, lets the user reach and comment on each row, and refuses what it cannot draw.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const SERIES = [{ id: 'a', label: 'Median' }, { id: 'b', label: 'Slowest' }];
const chart = (rows, more = {}) => ({ kind: 'chart', title: 'Load', data: { type: 'lines', x: 'x', unit: 'ms', series: SERIES, rows, ...more } });
const row = (id, x, a = 1, b = null) => ({ id, x, a, b });
const DAYS = [row('d1', '2026-03-01', 10, 40), row('d2', '2026-03-02', 20), row('d3', '2026-03-05', 30, 60), row('d4', '2026-03-11', 40, 80)];
const slider = (page) => page.getByRole('slider', { name: 'Point to look at' });
const chosen = (page) => page.locator('.item[data-ref=x] section .part[data-ref]').getAttribute('data-ref');
const shows = (page, ref) => until(`${ref} to be chosen`, async () => await chosen(page) === ref);
/** The places of a line's points, as fractions from the left and from the bottom; `M` begins a stretch. */
const points = async (page, id) => [...(await page.locator(`[data-line=${id}]`).getAttribute('d')).matchAll(/([ML])([\d.-]+) ([\d.-]+)/g)].map(([, how, x, y]) => [how, Number(x) / 1000, 1 - Number(y) / 1000]);
const near = (got, want) => { assert.equal(got.length, want.length); got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.002, `${got} is not ${want}`)); };

test('what it cannot draw is refused, with the row and field and what to send instead', async (t) => {
  const r = await rig(t); const why = async (item) => (await r.tool('update_surface', { items: { x: item } })).error ?? '';
  const one = [row('h9', '09:00')];
  assert.match(await why(chart(one, { type: 'pie' })), /"type" is "pie"\. It can be "lines" or "bars"/);
  assert.match(await why(chart(one, { x: undefined })), /"x" must name the field of a row/);
  assert.match(await why(chart([{ id: 'h9', a: 1, b: 2 }])), /row "h9" needs a text or number as "x"/);
  assert.match(await why(chart([row('h9', null)])), /row "h9" needs a text or number as "x", its label, not null/);
  assert.match(await why(chart([{ id: 'h9', x: '09:00', a: 1 }])), /row "h9" has no "b"\. Give a number without its unit, or use null/);
  assert.match(await why(chart([row('h9', '09:00', '34 ms')])), /row "h9" has "34 ms" as "a"\. .*use null/);
  assert.match(await why(chart([{ ...one[0], note: 'deploy' }])), /row "h9" has "note", which the chart would not show\. Add it to "series", or leave it out/);
  assert.match(await why(chart([...one, ...one])), /id "h9" is used twice/);
  assert.match(await why(chart([{ x: 1 }])), /Entry 1 of "rows" has no "id"/);
  assert.match(await why(chart(one, { series: [] })), /"series" has 0 entries\. Give 1 to 4/);
  assert.match(await why(chart(one, { series: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id })) })), /"series" has 5 entries.*a chart of their own/);
  assert.match(await why(chart(one, { series: [SERIES[0], SERIES[0]] })), /id "a" is used twice/);
  assert.match(await why(chart(one, { colour: 'red' })), /no field "colour".*It takes/);
  const many = (n) => Array.from({ length: n }, (_, i) => row(`r${i}`, i, i));
  assert.match(await why(chart(many(1001))), /"rows" has 1001 entries, more than 1000\. Send fewer, such as one per hour, or draw them with `useLibrary`/);
  for (const type of ['lines', 'bars']) assert.equal(await why(chart(many(1000), { type })), '');
});

test('dates and numbers stand to scale and in order, other labels evenly as sent; a missing number breaks its line', async (t) => {
  const r = await rig(t, { items: { x: chart([DAYS[2], DAYS[0], DAYS[3], DAYS[1]]) } }); const page = await openPage(t, r); await slider(page).waitFor();
  const a = await points(page, 'a'); near(a.map((q) => q[1]), [0, 0.1, 0.4, 1]); near([a[1][2] - a[0][2], a[3][2] - a[0][2]], [(a[3][2] - a[0][2]) / 3, a[3][2] - a[0][2]]);
  const b = await points(page, 'b'); near(b.map((q) => q[1]), [0, 0.4, 1]); assert.deepEqual(b.map((q) => q[0]), ['M', 'M', 'L']);
  const xs = async (...values) => { await r.put({ x: chart(values.map((v, i) => row(`v${values.length}${i}`, v, i))) }); await until('the new points', async () => (await points(page, 'a')).length === values.length && (await chosen(page))?.startsWith(`x/v${values.length}`)); return (await points(page, 'a')).map((q) => q[1]); };
  near(await xs(0, 5, 100), [0, 0.05, 1]);
  near(await xs('Mon', 'Tue', 'Fri', '2026-03-11'), [0, 1 / 3, 2 / 3, 1]);
  near(await xs('2026-03-29T00:00', '2026-03-29T06:00', '2026-03-29T12:00', '2026-03-29T18:00', '2026-03-30T00:00'), [0, 0.25, 0.5, 0.75, 1]);
});

test('the slider reaches each point by keyboard, and a tap in the plot chooses the nearest; the choice outlives a reload, is in another tab and stays usable when finished', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const r = await rig(t, { items: { x: chart(DAYS) } }); const page = await openPage(t, r, { context }); await slider(page).waitFor(); await shows(page, 'x/d4');
  await slider(page).focus(); await page.keyboard.press('Home');
  for (const [i, d] of DAYS.entries()) {
    await shows(page, `x/${d.id}`); const text = await page.locator(`[data-ref="x/${d.id}"]`).innerText(); assert.ok(text.includes(d.x) && text.includes(`${d.a} ms`) && text.includes(d.b === null ? '–' : `${d.b} ms`), text);
    assert.match(await slider(page).getAttribute('aria-valuetext'), new RegExp(`^${d.x}: Median ${d.a} ms`));
    if (i < DAYS.length - 1) await page.keyboard.press('ArrowRight');
  }
  const b = await page.locator('[data-plot]').boundingBox(); await page.touchscreen.tap(b.x + b.width * 0.36, b.y + 50); await shows(page, 'x/d3');
  await page.reload(); await slider(page).waitFor(); await shows(page, 'x/d3');
  const other = await openPage(t, r, { context }); await slider(other).waitFor(); await shows(other, 'x/d3');
  await r.put(undefined, { finished: true }); await page.getByText('This surface is finished').waitFor(); await slider(page).focus(); await page.keyboard.press('ArrowLeft'); await shows(page, 'x/d2');
});

test('a comment on a point goes out under its name, also after another was chosen; rows that wait or changed are named, others not', async (t) => {
  const r = await rig(t, { items: { x: chart(DAYS) } }); const page = await openPage(t, r); await slider(page).focus(); await page.keyboard.press('Home');
  const ticks = () => page.locator('main button[aria-pressed]').evaluateAll((l) => l.map((e) => e.ariaLabel)); const marks = () => page.locator('[data-tick]').evaluateAll((l) => l.map((e) => e.dataset.tick)); assert.deepEqual(await ticks(), []);
  await page.getByRole('button', { name: 'Comment on 2026-03-01' }).click(); await page.getByLabel('Your comment on 2026-03-01').fill('why so low?');
  await slider(page).press('End'); await shows(page, 'x/d4'); assert.deepEqual([await marks(), await ticks()], [['unsent'], []]);
  await slider(page).press('Home'); assert.equal(await page.getByLabel('Your comment on 2026-03-01').inputValue(), 'why so low?');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "2026-03-01" (x/d1): why so low?');
  await r.put({ x: { ...chart(DAYS.map((d) => (d.id === 'd2' ? { ...d, a: 25 } : d))), needs_you: ['d3'] } });
  await until('both ticks', async () => (await ticks()).join() === '2026-03-05: waiting on you,2026-03-02: changed');
});

test('bars share one scale that includes zero, with a part for each row', async (t) => {
  const r = await rig(t, { items: { x: chart([row('n', 'North', 60, 30), row('s', 'South', -20, null), row('e', 'East', 0, 0)], { type: 'bars' }) } }); const page = await openPage(t, r); await page.getByText('South').waitFor();
  const bars = await page.locator('[data-bar]').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); const p = e.parentElement.getBoundingClientRect(); return [(b.left - p.left) / p.width, b.width / p.width]; }));
  near(bars.flat(), [0.25, 0.75, 0.25, 0.375, 0, 0.25]);
  assert.match((await page.locator('[data-ref="x/s"]').innerText()).replace(/\s+/g, ' '), /South Median -20 ms Slowest –/);
  await page.getByRole('button', { name: 'Comment on South' }).click(); await page.getByLabel('Your comment on South').fill('a loss?');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "South" (x/s): a loss?');
  await r.put({ x: chart([row('n', 'North', 60, 30), row('s', 'South', -10, null), row('e', 'East', 0, 0)], { type: 'bars' }) }); await page.getByText('-10 ms').waitFor();
  assert.deepEqual(await page.locator('.part .part').evaluateAll((l) => l.map((e) => e.dataset.mark ?? '')), ['', 'changed', '']);
});

test('rows come from a JSON file, and a point it adds is shown while the user chose none', async (t) => {
  const r = await rig(t); const { data: { rows: _, ...data }, ...item } = chart([]); const { file } = r.file('rows.json', []);
  assert.deepEqual((await r.put({ x: { ...item, data, files: { rows: file } } })).problems, []);
  const twice = r.file('twice.json', [DAYS[0], DAYS[0]]); assert.match(JSON.stringify(await r.tool('update_surface', { items: { y: { ...item, data, files: { rows: twice.file } } } })), /id .*d1.* is used twice in .*rows/);
  const page = await openPage(t, r); await page.getByText('No rows yet').waitFor();
  fs.writeFileSync(file.path, JSON.stringify(DAYS.slice(0, 2))); await slider(page).waitFor(); await shows(page, 'x/d2');
  fs.writeFileSync(file.path, JSON.stringify(DAYS)); await shows(page, 'x/d4'); assert.equal((await points(page, 'a')).length, 4);
});

test('long words and units stay in the card, and labels on the axis do not touch', async (t) => {
  const long = 'Verwerkingssnelheidsoptimalisatie'.repeat(3); const series = [{ id: 'a', label: long }, SERIES[1]]; const rows = Array.from({ length: 40 }, (_, i) => row(`r${i}`, i === 39 ? long : `${long} ${i}`, i * 123456, i));
  const days = Array.from({ length: 40 }, (_, i) => row(`r${i}`, new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), i));
  const r = await rig(t, { items: { x: chart(rows, { series, unit: long }), y: chart(rows.slice(0, 3), { series, unit: long, type: 'bars' }), z: chart(days) } });
  for (const width of [320, 390, 1280]) {
    const page = await openPage(t, r, { width }); await slider(page).first().waitFor();
    const found = await page.evaluate(() => {
      const box = (e) => e.getBoundingClientRect(); const out = []; if (document.querySelector('main').scrollWidth > innerWidth) out.push('the page scrolls sideways');
      for (const card of document.querySelectorAll('main section[data-ref]')) {
        for (const e of card.querySelectorAll('*')) if (box(e).width && !e.closest('.sr-only') && (box(e).right > box(card).right + 1 || box(e).left < box(card).left - 1)) out.push(`${card.dataset.ref}: ${e.tagName} sticks out`);
        const labels = [...card.querySelectorAll('[data-label-x]')].filter((e) => box(e).width); if (card.dataset.ref !== 'y' && labels.length < 3) out.push(`${card.dataset.ref}: only ${labels.length} labels`);
        labels.forEach((e, i) => { if (i && box(e).left < box(labels[i - 1]).right) out.push(`${card.dataset.ref}: labels ${i - 1} and ${i} touch`); });
      }
      return out;
    });
    assert.deepEqual(found, [], `${width} px`); assert.ok((await slider(page).first().boundingBox()).width > 150, 'the slider stays usable');
  }
});

/** Types the first half of a comment on the point that is shown, lets something happen, and types the rest without a new tap. */
async function typeThrough(page, name, during) {
  await page.getByRole('button', { name: `Comment on ${name}` }).click(); const box = page.getByLabel(`Your comment on ${name}`); await box.pressSequentially('too ');
  await during(); await page.keyboard.type('high'); assert.equal(await box.inputValue(), 'too high');
}
test('a point that the user writes about stays shown when a row arrives, the item is sent again or another tab chooses', async (t) => {
  const r = await rig(t); const { data: { rows: _, ...data }, ...item } = chart([]); const { file } = r.file('rows.json', DAYS.slice(0, 3)); await r.put({ x: { ...item, data, files: { rows: file } } });
  const page = await openPage(t, r); await shows(page, 'x/d3'); const other = await openPage(t, r, { context: page.context() }); await shows(other, 'x/d3');
  const length = (n) => until('the rows', async () => (await points(page, 'a')).length === n);
  await typeThrough(page, '2026-03-05', async () => {
    fs.writeFileSync(file.path, JSON.stringify(DAYS)); await length(4);
    await r.put({ x: chart([...DAYS, row('d5', '2026-03-12')]) }); await length(5);
    await slider(other).focus(); await other.keyboard.press('Home'); await shows(other, 'x/d1');
  });
  await shows(page, 'x/d3');
});

test('a point that the user writes about with Point stays shown too', async (t) => {
  const r = await rig(t, { items: { x: chart(DAYS.slice(0, 3)) } }); const page = await openPage(t, r); await shows(page, 'x/d3'); const other = await openPage(t, r, { context: page.context() }); await shows(other, 'x/d3');
  await page.getByRole('button', { name: 'Point', exact: true }).click(); await page.locator('.part .part h3').click(); const box = page.locator('.pointed textarea'); await box.pressSequentially('too '); await page.locator('[data-tick=unsent]').waitFor();
  await r.put({ x: chart(DAYS) }); await until('the new row', async () => (await points(page, 'a')).length === 4); await slider(other).focus(); await other.keyboard.press('Home'); await shows(other, 'x/d1');
  await page.keyboard.type('high'); assert.equal(await box.inputValue(), 'too high'); await shows(page, 'x/d3');
});

test('a chart opens on a row that waits; marked rows are named in words, one tap chooses one, and the count in the strip ends there', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const rows = Array.from({ length: 30 }, (_, i) => row(`r${i}`, `Week ${i}`, i)); const item = { ...chart(rows), needs_you: ['r5'] };
  const r = await rig(t, { items: { x: item } }); const page = await openPage(t, r, { context }); await shows(page, 'x/r5');
  const named = (words) => page.locator('main').getByRole('button', { name: words, exact: true });
  await named('Week 5: waiting on you').waitFor(); await slider(page).press('End'); await shows(page, 'x/r29');
  await named('Week 5: waiting on you').tap(); await shows(page, 'x/r5'); await slider(page).press('End'); await shows(page, 'x/r29');
  await page.getByRole('button', { name: /1 waiting on you/ }).tap(); await shows(page, 'x/r5'); await until('the row to be in view', () => page.locator('.part .part[data-ref="x/r5"]').evaluate((e) => { const b = e.getBoundingClientRect(); return b.top > 0 && b.top < 500; }));
  await slider(page).press('Home'); await page.getByRole('button', { name: 'Comment on Week 0' }).tap(); await page.getByLabel('Your comment on Week 0').fill('low'); await page.locator('[data-tick=unsent]').waitFor(); assert.equal(await named('Week 0: not sent yet').count(), 0);
  const shapes = await page.locator('[data-tick]').evaluateAll((l) => l.map((e) => { const c = getComputedStyle(e); return [e.dataset.tick, `${c.width} ${c.borderWidth}`]; })); assert.equal(new Set(shapes.map((x) => x[1])).size, 2, 'waiting and unsent differ in shape');
  await page.getByRole('button', { name: 'Remove' }).tap();
  await r.put({ x: { ...item, data: { ...item.data, rows: rows.map((x, i) => (i > 9 ? { ...x, a: 99 } : x)) } } }); await named('Week 10: changed').waitFor(); await page.getByText(/and \d+ more/).waitFor();
  assert.ok(await page.locator('main').evaluate((e) => e.scrollWidth <= innerWidth));
});

test('a date and time with a space stands to scale as one with a T', async (t) => {
  const r = await rig(t, { items: { x: chart([row('p', '2026-03-02 09:00'), row('q', '2026-03-20 09:00:00'), row('s', '2026-03-11 09:00')]) } }); const page = await openPage(t, r); await slider(page).waitFor();
  near((await points(page, 'a')).map((q) => q[1]), [0, 0.5, 1]); await shows(page, 'x/q');
});

test('the axis reads what the line shows, also for large values close together', async (t) => {
  const r = await rig(t); const page = await openPage(t, r);
  for (const [i, values] of [[0, 7.5, 10], [-20, 35, 80], [1000000, 1000001], [20000.1, 20000.4], [1200000, 3400000], [0.001, 0.004]].entries()) {
    await r.put({ x: chart(values.map((v, k) => row(`v${i}${k}`, k, v))) }); await until('the points', async () => (await chosen(page).catch(() => '')) === `x/v${i}${values.length - 1}`);
    const axis = (await page.locator('[data-axis] > *').allInnerTexts()).map((s) => ({ s, v: Number(s.replace(/[,KM]/g, '')) * (s.endsWith('M') ? 1e6 : s.endsWith('K') ? 1e3 : 1) })); const [lo, hi] = [axis[0].v, axis.at(-1).v];
    near((await points(page, 'a')).map((q) => q[2]), values.map((v) => (v - lo) / (hi - lo))); near(axis.map((a) => (a.v - lo) / (hi - lo)), axis.map((_, k) => k / (axis.length - 1)));
    for (const { s } of axis) assert.match(s, /^-?([\d,]+(\.\d{1,3})?|[\d.]{1,5}[KM])$/);
  }
});

test('Tab leaves the chosen point alone and reaches its comment button, past rows that wait', async (t) => {
  const r = await rig(t, { items: { x: { ...chart(DAYS), needs_you: ['d2', 'd3'] } } }); const page = await openPage(t, r); await shows(page, 'x/d2');
  await slider(page).focus(); await page.keyboard.press('End'); await shows(page, 'x/d4'); const comment = page.getByRole('button', { name: 'Comment on 2026-03-11' });
  for (let i = 0; i < 6 && !(await comment.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  assert.ok(await comment.evaluate((e) => e === document.activeElement)); await shows(page, 'x/d4');
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Enter'); await shows(page, 'x/d3');
});

test('nothing moves while the user types, on a row without a mark, one that waits and one that changed', async (t) => {
  const r = await rig(t, { items: { x: chart(DAYS) } }); const page = await openPage(t, r, { width: 320 }); await slider(page).waitFor();
  const type = async (name) => {
    await page.getByRole('button', { name: `Comment on ${name}` }).click(); const box = page.getByLabel(`Your comment on ${name}`); await box.waitFor(); const y = () => box.evaluate((e) => e.getBoundingClientRect().top + document.querySelector('main').scrollTop);
    const before = await y(); await box.pressSequentially('a'); await page.locator('[data-tick=unsent]').waitFor(); assert.equal(await y(), before, name); await page.getByRole('button', { name: 'Remove' }).click(); await page.locator('[data-tick=unsent]').waitFor({ state: 'detached' });
  };
  await type('2026-03-11');
  await r.put({ x: { ...chart(DAYS), needs_you: ['d2'] } }); await page.getByRole('button', { name: '2026-03-02: waiting on you' }).click(); await type('2026-03-02');
  await r.put({ x: chart(DAYS.map((d) => (d.id === 'd3' ? { ...d, a: 35 } : d))) }); await page.getByRole('button', { name: '2026-03-05: changed' }).click(); await type('2026-03-05');
});

test('the values of the point stay beside the slider, however many rows wait', async (t) => {
  const rows = Array.from({ length: 60 }, (_, i) => row(`r${i}`, `A long name for week ${i}`, i)); const r = await rig(t, { items: { x: { ...chart(rows), needs_you: rows.slice(0, 40).map((x) => x.id) } } });
  const page = await openPage(t, r, { width: 320, height: 700 }); await shows(page, 'x/r0'); assert.equal(await page.locator('main button[aria-pressed]').count(), 40);
  const s = await slider(page).boundingBox(); const b = await page.locator('.part .part[data-ref]').boundingBox(); assert.ok(b.y - (s.y + s.height) < 100, `${b.y - s.y - s.height} px`);
  assert.ok(await page.locator('main').evaluate((e) => e.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: /40 waiting on you/ }).click(); await page.waitForFunction(() => document.activeElement.matches('main button[aria-pressed=true]'));
});
