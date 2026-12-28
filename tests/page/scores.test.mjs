// Rule: a scoring table counts its totals from what it shows, sends what the user changed as one message and goes on showing
// it until the conductor answers, and refuses what it cannot score.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sent, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const CRITERIA = [{ id: 'speed', label: 'Speed', weight: 3 }, { id: 'ops', label: 'Upkeep' }];
const OPTIONS = [{ id: 'sqlite', title: 'SQLite', scores: { speed: 5, ops: 4 } }, { id: 'files', title: 'JSON files', scores: { speed: 2 } }];
const scores = (data = {}) => ({ kind: 'scores', title: 'Stores', data: { max: 5, criteria: CRITERIA, options: OPTIONS, ...data } });
const at = (page, label) => page.locator('main').getByLabel(label, { exact: true });
/** The selects with these words under them. */
const cells = (page, words) => page.locator('main select').evaluateAll((l, w) => l.filter((e) => [...e.parentElement.children].some((c) => c.textContent === w)).map((e) => e.ariaLabel), words);
/** The totals as read, row by row in the order shown, with * at what is tagged as highest. */
const totals = (page) => page.locator('main tbody tr').evaluateAll((rows) => rows.map((r) => { const t = r.cells[1]; return `${r.cells[0].querySelector('[data-label]').dataset.label} ${t.querySelector('strong').textContent}${t.textContent.includes('Highest') ? '*' : ''}`; }));
const reads = (page, ...want) => until(want.join(', '), async () => (await totals(page)).join() === want.join());
const arrived = (r, n = 1) => until('the message', () => r.cc.prompts().length === n);
const waiting = (page) => page.getByText('Waiting for the next update').waitFor();
const open = async (t, item = scores(), more) => { const r = await rig(t, { items: { x: item } }); const page = await openPage(t, r, more); await at(page, 'SQLite, Speed').waitFor(); return { r, page }; };

test('totals are the weighted average and follow each change; one is highest only when all are there', async (t) => {
  const { page } = await open(t);
  await reads(page, 'SQLite 4.8', 'JSON files –'); // (3·5 + 1·4) / 4
  const shares = () => page.locator('main thead th:nth-child(n+3)').evaluateAll((l) => l.map((h) => /\d+%|–/.exec(h.textContent)[0]));
  assert.deepEqual(await shares(), ['75%', '25%']);
  await at(page, 'JSON files, Upkeep').selectOption('5'); await reads(page, 'SQLite 4.8*', 'JSON files 2.8'); // (3·2 + 1·5) / 4
  await at(page, 'Weight of Speed').selectOption('0'); await reads(page, 'SQLite 4', 'JSON files 5*'); // the rows stay where they are
  await at(page, 'Weight of Upkeep').selectOption('0'); await reads(page, 'SQLite –', 'JSON files –'); assert.deepEqual(await shares(), ['–', '–']);
});

test('by keyboard alone: one message holds scores and weights, and they and their totals stay, also after a reload and in another tab', async (t) => {
  const { r, page } = await open(t); const keys = page.keyboard;
  const on = async (label) => { for (let i = 0; i < 20; i++) { if (await at(page, label).evaluate((e) => e === document.activeElement)) return; await keys.press('Tab'); } assert.fail(`Tab does not reach ${label}`); };
  const up = async () => { await keys.press('ArrowUp'); await keys.press('ArrowUp'); };
  await on('Weight of Speed'); await up(); await on('SQLite, Speed'); await up(); await on('JSON files, Upkeep'); await keys.press('End');
  await reads(page, 'SQLite 3.5*', 'JSON files 3.5*');
  await page.send(); await arrived(r);
  assert.equal(r.cc.prompts()[0], '"Weight of Speed" (x/speed): 1\n"SQLite, Speed" (x/sqlite/speed): 3\n"JSON files, Upkeep" (x/files/ops): 5');
  await waiting(page);
  const shows = async (p) => { await reads(p, 'SQLite 3.5*', 'JSON files 3.5*'); assert.deepEqual([await at(p, 'Weight of Speed').inputValue(), await at(p, 'SQLite, Speed').inputValue(), await at(p, 'JSON files, Upkeep').inputValue()], ['1', '3', '5']); };
  await shows(page); await page.reload(); await at(page, 'SQLite, Speed').waitFor(); await shows(page);
  const other = await openPage(t, r, { context: page.context() }); await at(other, 'SQLite, Speed').waitFor(); await shows(other);
  assert.ok(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), 'nothing of it is queued again');
});

test('by touch on a phone; a refused send keeps what was picked, and a value put back during a send goes out next', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const { r, page } = await open(t, scores(), { context }); const send = page.getByRole('button', { name: 'Send', exact: true });
  await at(page, 'SQLite, Speed').tap(); await at(page, 'SQLite, Speed').selectOption('1');
  r.cc.hooks.prompt = () => 'refuse'; await send.tap(); await page.getByRole('alert').waitFor();
  await reads(page, 'SQLite 1.8', 'JSON files –'); await page.getByRole('button', { name: '1 to send' }).waitFor();
  let reply; r.cc.hooks.prompt = () => new Promise((done) => { reply = done; }); await send.tap(); await until('the send', () => reply);
  await at(page, 'SQLite, Speed').selectOption('5'); r.cc.hooks.prompt = null; reply(); await arrived(r, 2);
  await page.getByRole('button', { name: '1 to send' }).waitFor(); await reads(page, 'SQLite 4.8', 'JSON files –');
  await send.tap(); await arrived(r, 3); assert.equal(r.cc.prompts()[2], '"SQLite, Speed" (x/sqlite/speed): 5');
});

test('what was sent gives way to an update, to the same item sent again and to a changed file', async (t) => {
  const r = await rig(t); await r.put({ x: scores() }); const page = await openPage(t, r);
  const change = async () => { await at(page, 'SQLite, Speed').selectOption('1'); await page.send(); await waiting(page); await reads(page, 'SQLite 1.8', 'JSON files –'); };
  const taken = scores({ options: [{ ...OPTIONS[0], scores: { speed: 2, ops: 4 } }, OPTIONS[1]] });
  await change(); await r.put({ x: taken }); await reads(page, 'SQLite 2.5', 'JSON files –');
  await change(); await r.put({ x: taken }); await reads(page, 'SQLite 2.5', 'JSON files –');
  await r.put({ x: r.file('scores.json', scores()) }); await reads(page, 'SQLite 4.8', 'JSON files –');
  await change(); r.file('scores.json', taken); await reads(page, 'SQLite 2.5', 'JSON files –');
});

test('a score above a scale that has since shrunk stays, says so in its cell, counts for no total and is still sent', async (t) => {
  const { r, page } = await open(t, scores({ max: 10 }));
  await at(page, 'SQLite, Speed').selectOption('9'); await r.put({ x: scores() });
  await reads(page, 'SQLite –', 'JSON files –'); assert.equal(await at(page, 'SQLite, Speed').inputValue(), '9');
  assert.deepEqual(await cells(page, 'Above 5'), ['SQLite, Speed']);
  await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /^"SQLite, Speed" \(x\/sqlite\/speed\).*: 9$/);
});

test('an unsent score or weight says so in its own cell until it is sent', async (t) => {
  const { r, page } = await open(t);
  assert.deepEqual(await cells(page, 'Not sent'), []);
  await at(page, 'JSON files, Upkeep').selectOption('1'); await at(page, 'Weight of Speed').selectOption('2');
  await until('the marks', async () => (await cells(page, 'Not sent')).join('; ') === 'Weight of Speed; JSON files, Upkeep');
  await page.send(); await arrived(r); await waiting(page); assert.deepEqual(await cells(page, 'Not sent'), []);
});

// Pins: a wide table has the names in its headers alone for the eye; Point still says which option and criterion a cell is of. They scroll with their cell.
test('a wide table names option and criterion to Point, and no name widens or scrolls the page', async (t) => {
  const r = await rig(t, { items: { x: scores({ criteria: Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, label: `Criterion ${i}` })), options: [{ id: 'sqlite', title: 'SQLite', scores: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`c${i}`, 4])) }, { id: 'files', title: 'JSON files' }] }) } }); const page = await openPage(t, r, { width: 1280 }); await at(page, 'SQLite, Criterion 0').waitFor();
  const point = async (l, words) => { await page.getByRole('button', { name: 'Point', exact: true }).click(); await l.click({ position: { x: 3, y: 3 } }); await page.getByLabel('Your comment', { exact: true }).fill(words); await page.getByRole('button', { name: 'Add', exact: true }).click(); };
  const row = page.locator('main tbody tr').first(); await point(row.locator('td').nth(0), 'total'); await point(row.locator('td').nth(1), 'cell'); await page.send(); await arrived(r);
  const [total, cell] = r.cc.prompts()[0].split('\n'); assert.match(total, /^On "SQLite 4 out of 5 Highest"|^On "SQLite 4 out of 5"/); assert.match(cell, /^On "Criterion 0" \[.*SQLite.*\] in /);
  const seen = await page.evaluate(() => { const m = document.querySelector('main'); const cells = [...document.querySelectorAll('main tbody td')]; return { wide: [document.documentElement, m].some((e) => e.scrollWidth > e.clientWidth), out: cells.filter((c) => [...c.children].some((s) => getComputedStyle(s).position === 'absolute' && s.offsetParent !== c)).length, big: cells.flatMap((c) => [...c.children]).filter((s) => getComputedStyle(s).position === 'absolute' && s.offsetWidth > 1).length }; });
  assert.deepEqual(seen, { wide: false, out: 0, big: 0 });
});

// Pins: a link in the name of an option is one stop for Tab, in a wide table and a narrow one, and Point still has its words.
test('a link in an option title is reached once by Tab', async (t) => {
  const r = await rig(t, { items: { x: scores({ options: [{ ...OPTIONS[0], title: '[SQLite](https://example.com)' }] }) } });
  for (const width of [1280, 390]) {
    const page = await openPage(t, r, { width }); await page.locator('main select').first().waitFor(); const stops = await page.locator('main tbody').evaluate((e) => [...e.querySelectorAll('a')].filter((a) => { a.focus(); return document.activeElement === a; }).length); assert.equal(stops, 1, `${width} px`);
    assert.match(await page.locator('main tbody td').first().innerText(), /^SQLite/);
  }
});

test('finished, no cell shows an unsent score or says that it is not sent', async (t) => {
  const { page } = await open(t); const was = await at(page, 'SQLite, Speed').inputValue(); await at(page, 'SQLite, Speed').selectOption(was === '1' ? '2' : '1'); assert.deepEqual(await cells(page, 'Not sent'), ['SQLite, Speed']);
  await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor(); assert.deepEqual([await at(page, 'SQLite, Speed').inputValue(), await cells(page, 'Not sent')], [was, []]);
});

test('what it cannot score is refused, with the entry and what to send instead', async (t) => {
  const r = await rig(t); const why = async (data) => (await r.tool('update_surface', sent({ x: scores(data) }))).error ?? '';
  const crit = (more) => ({ criteria: [{ ...CRITERIA[0], ...more }, CRITERIA[1]] });
  const opt = (more) => ({ options: [{ ...OPTIONS[0], ...more }] });
  for (const max of [undefined, 1, 11, 4.5, '5']) assert.match(await why({ max }), /a whole number from 2 to 10, such as 5/, String(max));
  for (const weight of [-1, 11, 1.5, '2']) assert.match(await why(crit({ weight })), /"weight" of the criterion "speed".*whole number from 0 to 10, or leave it out/, String(weight));
  for (const speed of [-1, 6, 1.5, '3']) assert.match(await why(opt({ scores: { speed } })), /score of the option "sqlite" for "speed".*from 0 to 5, or leave it out/, String(speed));
  assert.equal(await why(opt({ scores: { speed: null, ops: 0 } })), '');
  assert.match(await why(opt({ scores: { cost: 1 } })), /names "cost", which is not among the "criteria"\. Their ids are "speed", "ops"/);
  assert.match(await why(opt({ scores: [5, 4] })), /"scores" of the option "sqlite" must be an object/);
  assert.match(await why(opt({ id: 'ops' })), /"ops" names both an option and a criterion/);
  assert.match(await why({ criteria: [] }), /at least one entry/); assert.match(await why({ options: [] }), /at least one entry/);
  assert.match(await why({ options: undefined }), /"options" must be a list/);
  assert.match(await why(opt({ title: undefined })), /Entry 1 of "options" has no "title"/);
  assert.match(await why(crit({ label: undefined })), /Entry 1 of "criteria" has no "label"/);
  assert.match(await why(opt({ total: 3 })), /no field "total".*It takes/);
});

test('a comment on an option or a criterion goes out under its name; only what changed is marked', async (t) => {
  const { r, page } = await open(t);
  for (const [name, words] of [['JSON files', 'really?'], ['Upkeep', 'what is it?']]) { await page.getByRole('button', { name: `Comment on ${name}` }).click(); await page.getByLabel(`Your comment on ${name}`).fill(words); }
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'On "JSON files" (x/files): really?\nOn "Upkeep" (x/ops): what is it?');
  await r.put({ x: scores({ options: [OPTIONS[0], { ...OPTIONS[1], scores: { speed: 3 } }] }) }); await until('the score', async () => await at(page, 'JSON files, Speed').inputValue() === '3');
  const marked = () => page.locator('main [data-mark]').evaluateAll((l) => l.map((x) => x.dataset.ref));
  assert.deepEqual(await marked(), ['x/files']);
});

/** Whether it is on the screen with nothing over it. */
const seen = (locator) => locator.evaluate((e) => { const b = e.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return b.left >= 0 && b.right <= innerWidth && !!top && e.contains(top); });
/** Whether these words are drawn on one line wherever they are shown. */
const whole = (page, word) => page.locator('main table').evaluate((table, w) => {
  const texts = document.createTreeWalker(table, NodeFilter.SHOW_TEXT); let found = 0;
  for (let n = texts.nextNode(); n; n = texts.nextNode()) if (n.data === w && n.parentElement.checkVisibility()) { const range = document.createRange(); range.selectNodeContents(n); if (range.getClientRects().length !== 1) return false; found++; }
  return found > 0;
}, word);
const many = () => {
  const criteria = [...CRITERIA, { id: 'keep', label: 'Maintainability' }, ...['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: `Cost in year ${id}` })), { id: 'long', label: 'x'.repeat(60) }];
  const options = [...OPTIONS, ...['f', 'g', 'h', 'i'].map((id) => ({ id, title: `Store ${id}` })), { id: 'y', title: 'y'.repeat(80) }];
  return scores({ criteria, options: options.map((o) => ({ ...o, scores: Object.fromEntries(criteria.map((c) => [c.id, 3])) })) });
};

for (const [width, height] of [[320, 640], [390, 844], [844, 390]]) test(`at ${width} px the total is in view and the criterion named at every score and weight, also in the last of many rows`, async (t) => {
  const item = many(); const r = await rig(t, { items: { x: item } }); const page = await openPage(t, r, { width, height }); await at(page, 'SQLite, Speed').waitFor();
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), 'no sideways scrolling');
  assert.ok(await whole(page, 'Maintainability'));
  const { criteria, options } = item.data; const rows = page.locator('main tbody tr');
  for (const c of criteria.slice(0, 3)) {
    await at(page, `Weight of ${c.label}`).focus();
    const head = page.locator(`main thead [data-label="${c.label}"]`);
    for (const l of [at(page, `Weight of ${c.label}`), head.getByText('%')]) assert.ok(await seen(l), `${c.label}: its weight and share`);
    const b = await head.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= width, `${c.label}: its heading fits`);
    for (let i = 0; i < 3; i++) assert.ok(await seen(page.locator('main thead strong').nth(i)), `total ${i + 1} at the weight of ${c.label}`);
  }
  for (const i of [0, options.length - 1]) for (const c of [criteria[0], criteria.at(-2), criteria[0]]) { // down, and back up
    const select = at(page, `${options[i].title}, ${c.label}`); await select.focus();
    for (const l of [select, rows.nth(i).locator('strong'), rows.nth(i).getByText(c.label, { exact: true })]) assert.ok(await seen(l), `row ${i + 1}, ${c.label}`);
  }
  // With a comment box open at an option, its total still stays, and nothing lies over the scores.
  await page.getByRole('button', { name: 'Comment on SQLite' }).click(); await page.getByLabel('Your comment on SQLite').fill('one file, one writer. '.repeat(8));
  for (const c of [criteria[0], ...criteria.slice(3, 7), criteria.at(-1), criteria[3]]) {
    const select = at(page, `SQLite, ${c.label}`); await select.focus();
    for (const l of [select, rows.nth(0).locator('strong')]) assert.ok(await seen(l), `with a box open, ${c.label}`);
  }
});

for (const width of [1024, 1280]) test(`at ${width} px the table keeps the names and totals while the criteria scroll, and focus lands clear of them`, async (t) => {
  const r = await rig(t, { items: { x: many() } }); const page = await openPage(t, r, { width }); await at(page, 'SQLite, Speed').waitFor();
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), 'no sideways scrolling of the page');
  assert.ok(await whole(page, 'Maintainability'));
  await page.locator('main thead th').filter({ hasText: /^Total out of/ }).waitFor(); // the table, not the blocks
  for (const label of ['SQLite, Speed', 'SQLite, Cost in year e', 'SQLite, Upkeep', 'SQLite, Speed']) {
    await at(page, label).focus(); assert.ok(await seen(at(page, label)), label);
    const name = page.locator('main tbody [data-label="SQLite"]').getByText('SQLite'); const total = page.locator('main tbody tr').first().locator('strong');
    for (const l of [name, total, page.locator('main thead th').filter({ hasText: /^Total out of/ })]) assert.ok(await seen(l), `the name and total at ${label}`);
    const [n, t_] = [await page.locator('main tbody th').first().boundingBox(), await page.locator('main tbody td').first().boundingBox()];
    assert.ok(t_.x >= n.x + n.width - 1, `the total beside the name at ${label}`);
  }
});

test('a table wider than its place keeps both arrows in their places, and names an empty score that is out of view and goes to it', async (t) => {
  const criteria = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, label: `Criterion ${id}` }));
  const full = Object.fromEntries(criteria.map((c) => [c.id, 3]));
  const item = scores({ criteria, options: [{ id: 'sqlite', title: 'SQLite', scores: full }, { id: 'files', title: 'Files', scores: { ...full, f: null } }] });
  const r = await rig(t, { items: { x: item } }); const page = await openPage(t, r, { width: 1000 });
  const empty = at(page, 'Files, Criterion f'); const go = page.getByRole('button', { name: 'Empty score out of view: Files, Criterion f' });
  const more = page.getByRole('button', { name: /More criteria →/ }); const back = page.getByRole('button', { name: /← More criteria/ });
  const off = async (b, is) => until(`${is}`, async () => await b.getAttribute('aria-disabled') === String(is));
  const focused = (b) => b.evaluate((e) => e === document.activeElement);
  await go.waitFor(); await off(back, true); await off(more, false); assert.equal(await seen(empty), false);
  const places = async () => [await back.boundingBox(), await more.boundingBox()].map((b) => `${b.x},${b.y}`);
  const before = await places();
  // Pressed twice without moving the pointer, it goes on the same way.
  const b = await more.boundingBox(); const at_ = () => page.locator('main table').evaluate((e) => e.getBoundingClientRect().left);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); const once = await at_();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); assert.ok(await at_() <= once, 'not back'); assert.deepEqual(await places(), before);
  await more.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  await off(more, true); await off(back, false); assert.equal(await focused(more), true); assert.deepEqual(await places(), before);
  await back.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  await off(back, true); assert.equal(await focused(back), true); await go.waitFor();
  await go.click(); await go.waitFor({ state: 'detached' });
  assert.ok(await seen(empty)); assert.equal(await focused(empty), true);
  await empty.selectOption('2'); await back.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  assert.equal(await go.count(), 0, 'given, so it is not named');
  const quiet = (when) => until(`nothing said ${when}`, async () => await more.count() + await back.count() + await go.count() === 0);
  await r.put({ x: scores() }); await quiet('of a table that fits');
  await r.put({ x: item }); await more.waitFor();
  await page.setViewportSize({ width: 390, height: 800 }); await quiet('on a phone');
});
