// Rule: a card stands in the lane that the user last chose for it, a move reaches the conductor under the card's title and the
// lane's label, and whoever moved a card, or was in it when it moved, is still on it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sent, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const LANES = [{ id: 'todo', label: 'To do' }, { id: 'busy', label: 'Busy' }, { id: 'done', label: 'Done' }];
const CARDS = [{ id: 'login', title: 'Fix the login', text: 'Fails on Safari.', lane: 'todo' }, { id: 'export', title: 'Export', lane: 'todo' }, { id: 'search', title: 'Search', lane: 'busy' }];
/** `patch`: card id → what differs. */
const board = (patch = {}, lanes = LANES, cards = CARDS) => ({ kind: 'board', title: 'Work', data: { lanes, cards: cards.map((c) => ({ ...c, ...patch[c.id] })) } });
const lane = (page, title) => page.getByLabel(`Lane of ${title}`, { exact: true });
/** Lane label → the titles in it, from the top. */
const standing = (page) => page.locator('main [role=group]').evaluateAll((l) => Object.fromEntries(l.map((g) => [g.getAttribute('aria-label'), [...g.querySelectorAll('h4')].map((h) => h.textContent)])));
const START = { 'To do': ['Fix the login', 'Export'], Busy: ['Search'], Done: [] };
const stands = (page, want) => until(JSON.stringify(want), async () => JSON.stringify(await standing(page)) === JSON.stringify(want));
const focused = (page, title) => until(`the focus on the lane of ${title}`, () => lane(page, title).evaluate((e) => e === document.activeElement));
const arrived = (r, n = 1) => until('the message', () => r.cc.prompts().length === n);
const queued = (page, n) => (n ? page.getByRole('button', { name: `${n} to send`, exact: true }).waitFor() : page.getByRole('button', { name: /to send$/ }).waitFor({ state: 'detached' }));
const open = async (t, item = board(), more) => { const r = await rig(t, { items: { x: item } }); const page = await openPage(t, r, more); await page.locator('main h4').first().waitFor(); return { r, page }; };

test('by keyboard: a moved card goes to the end of its lane and keeps the focus; one message has all moves, and they stay after the send, a reload and in another tab', async (t) => {
  const { r, page } = await open(t); assert.deepEqual(await standing(page), START);
  await lane(page, 'Fix the login').focus(); await page.keyboard.press('b'); await focused(page, 'Fix the login');
  await stands(page, { 'To do': ['Export'], Busy: ['Search', 'Fix the login'], Done: [] });
  await page.keyboard.press('d'); await focused(page, 'Fix the login'); await page.keyboard.press('b'); await focused(page, 'Fix the login');
  await lane(page, 'Search').focus(); await page.keyboard.press('d'); await focused(page, 'Search');
  const moved = { 'To do': ['Export'], Busy: ['Fix the login'], Done: ['Search'] }; await stands(page, moved);
  assert.equal(await page.locator('main li').getByText('Not sent yet').count(), 2);
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Fix the login" (x/login): Busy\n"Search" (x/search): Done');
  await page.getByText('Waiting for the next update').waitFor(); await queued(page, 0); await stands(page, moved);
  await page.reload(); await page.locator('main h4').first().waitFor(); await stands(page, moved);
  const other = await openPage(t, r, { context: page.context() }); await stands(other, moved);
});

test('the old lane takes a move back; a refused send keeps it queued', async (t) => {
  const { r, page } = await open(t); await lane(page, 'Export').selectOption('Done'); await queued(page, 1);
  await lane(page, 'Export').selectOption('To do'); await queued(page, 0); await stands(page, START);
  await lane(page, 'Export').selectOption('Done'); r.cc.hooks.prompt = () => 'refuse'; await page.send(); await page.getByRole('alert').waitFor();
  assert.equal(await lane(page, 'Export').inputValue(), 'Done'); await queued(page, 1);
});

test('a move put back while its send is on its way is queued and goes out next', async (t) => {
  const { r, page } = await open(t); await lane(page, 'Export').selectOption('Done');
  let reply; r.cc.hooks.prompt = () => new Promise((done) => { reply = done; });
  await page.send(); await until('the send to be on its way', () => reply);
  await lane(page, 'Export').selectOption('To do'); r.cc.hooks.prompt = null; reply(); await arrived(r); await queued(page, 1);
  await stands(page, START); await page.send(); await arrived(r, 2); assert.equal(r.cc.prompts()[1], '"Export" (x/export): To do');
});

test('text in an open comment can be selected with the mouse: that drags no card', async (t) => {
  const { page } = await open(t); await page.getByRole('button', { name: 'Comment on Export' }).click();
  const box = page.getByLabel('Your comment on Export'); await box.fill('when is it due');
  const b = await box.boundingBox(); await page.mouse.move(b.x + 12, b.y + 16); await page.mouse.down(); await page.mouse.move(b.x + 90, b.y + 16, { steps: 8 }); await page.mouse.up();
  assert.ok(await box.evaluate((e) => e.selectionEnd > e.selectionStart));
});

test('by touch: a tap on the list and a lane picked from it go out', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const { r, page } = await open(t, board(), { context });
  await lane(page, 'Export').tap(); await lane(page, 'Export').selectOption('Busy'); await focused(page, 'Export');
  await page.getByRole('button', { name: 'Send', exact: true }).tap(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Export" (x/export): Busy');
});

test('with the mouse a card is dragged onto a lane and keeps the focus; dropped on its own lane it is not moved', async (t) => {
  const { r, page } = await open(t);
  const drag = (title, to) => page.locator('main h4', { hasText: title }).dragTo(page.getByRole('group', { name: to }));
  await drag('Export', 'To do'); await queued(page, 0);
  await drag('Export', 'Done'); await stands(page, { 'To do': ['Fix the login'], Busy: ['Search'], Done: ['Export'] }); await focused(page, 'Export');
  await drag('Search', 'Done'); await focused(page, 'Search');
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Export" (x/export): Done\n"Search" (x/search): Done');
});

test('a card that the conductor moves keeps the focus and the words of an open comment', async (t) => {
  const { r, page } = await open(t); await page.getByRole('button', { name: 'Comment on Export' }).click();
  const box = page.getByLabel('Your comment on Export'); await box.pressSequentially('when is');
  await r.put({ x: board({ export: { lane: 'done' } }) }); await stands(page, { 'To do': ['Fix the login'], Busy: ['Search'], Done: ['Export'] });
  await until('the focus', () => box.evaluate((e) => e === document.activeElement)); await page.keyboard.type(' it due?');
  assert.equal(await box.inputValue(), 'when is it due?');
});

test('a queued move stays in its lane, with the focus, when the conductor changes another card', async (t) => {
  const { r, page } = await open(t); await lane(page, 'Export').selectOption('Done'); await lane(page, 'Export').focus();
  await r.put({ x: board({ search: { text: 'Slow.' } }) }); await page.getByText('Slow.').waitFor();
  await stands(page, { 'To do': ['Fix the login'], Busy: ['Search'], Done: ['Export'] }); await focused(page, 'Export'); await queued(page, 1);
  await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /^"Export" \(x\/export\).*: Done$/);
});

test('after a comment is removed, a redraw neither takes the focus nor scrolls, also when that card moves', async (t) => {
  const many = [...CARDS, ...Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, lane: 'busy' }))];
  const { r, page } = await open(t, board({}, LANES, many), { width: 390 });
  await page.getByRole('button', { name: 'Comment on Export' }).click(); await page.getByRole('button', { name: 'Remove' }).click();
  const top = () => page.locator('main').evaluate((e) => e.scrollTop);
  await page.locator('main').evaluate((e) => e.scrollTo(0, 1500)); const at = await top(); assert.ok(at > 1000);
  for (const [patch, words] of [[{ search: { text: 'Slow.' } }, 'Slow.'], [{ search: { text: 'Slow.' }, export: { lane: 'done', text: 'Moved.' } }, 'Moved.']]) {
    await r.put({ x: board(patch, LANES, many) }); await page.getByText(words).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, words); assert.ok(Math.abs(await top() - at) < 300, `${words}: scrolled to ${await top()}`); // the view follows its content by a card at most
  }
});

test('a card that the conductor moves keeps the caret and the selection where they were', async (t) => {
  const { r, page } = await open(t); await page.getByRole('button', { name: 'Comment on Export' }).click();
  const box = page.getByLabel('Your comment on Export'); await box.pressSequentially('when is due');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await r.put({ x: board({ export: { lane: 'done' } }) }); await stands(page, { 'To do': ['Fix the login'], Busy: ['Search'], Done: ['Export'] });
  await page.keyboard.type('it '); assert.equal(await box.inputValue(), 'when is it due');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await r.put({ x: board({ export: { lane: 'busy' } }) }); await stands(page, { 'To do': ['Fix the login'], Busy: ['Export', 'Search'], Done: [] });
  assert.deepEqual(await box.evaluate((e) => [e === document.activeElement, e.value.slice(e.selectionStart, e.selectionEnd)]), [true, 'due']);
});

test('a label with extra white space is the lane it names', async (t) => {
  const lanes = [LANES[0], { id: 'busy', label: 'In  review' }, { id: 'done', label: 'Done ' }, { id: 'ship', label: 'Ready\nto ship' }];
  const { r, page } = await open(t, board({}, lanes));
  const chosen = (title) => lane(page, title).evaluate((e) => e.selectedIndex);
  assert.equal(await chosen('Search'), 1);
  for (const i of [2, 3, 1]) { await lane(page, 'Export').selectOption({ index: i }); await until(`lane ${i}`, async () => (await page.locator('main [role=group]').nth(i).locator('[data-card=export]').count()) === 1); assert.equal(await chosen('Export'), i); }
  await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /In\s+review$/);
});

test('a drag that an update cut short moves no card later, when text is dropped on a lane', async (t) => {
  const { r, page } = await open(t); await page.getByRole('button', { name: 'Comment on Search' }).click(); await page.getByLabel('Your comment on Search').fill('selected words');
  const from = await page.locator('main h4', { hasText: 'Export' }).boundingBox(); await page.mouse.move(from.x + 5, from.y + 5); await page.mouse.down(); await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
  await r.put({ x: board({ export: { lane: 'busy' } }) }); await stands(page, { 'To do': ['Fix the login'], Busy: ['Export', 'Search'], Done: [] }); await page.mouse.up();
  const box = page.getByLabel('Your comment on Search'); await box.selectText(); const b = await box.boundingBox(); const to = await page.getByRole('group', { name: 'Done' }).boundingBox();
  await page.mouse.move(b.x + 40, b.y + 18); await page.mouse.down(); await page.mouse.move(to.x + 30, to.y + 20, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(200); assert.equal(await lane(page, 'Export').inputValue(), 'Busy'); await queued(page, 1);
});

test('a move to a lane that is gone is none: the card is back, the page says so, nothing of it is sent, and it is there again with the lane', async (t) => {
  const { r, page } = await open(t, board()); await lane(page, 'Export').selectOption('Busy');
  await r.put({ x: board({ search: { lane: 'todo' } }, [LANES[0], LANES[2]], CARDS.map((c) => (c.id === 'search' ? { ...c, lane: 'todo' } : c))) });
  await page.getByRole('group', { name: 'Busy' }).waitFor({ state: 'detached' });
  assert.equal(await lane(page, 'Export').inputValue(), ''); await page.getByText('“Busy” is no longer a lane').waitFor(); await queued(page, 0); await page.getByRole('group', { name: 'To do' }).getByLabel('Lane of Export').waitFor();
  await r.put({ x: board() }); await page.getByRole('group', { name: 'Busy' }).getByLabel('Lane of Export').waitFor(); assert.equal(await lane(page, 'Export').inputValue(), 'Busy'); await queued(page, 1); assert.equal(await page.getByText('is no longer a lane').count(), 0);
  await lane(page, 'Export').selectOption('To do'); await queued(page, 0);
});

describe('what was sent ends', { concurrency: 4 }, () => {
  const begin = async (t, items) => { const r = await rig(t); await r.put(items(r)); const page = await openPage(t, r); await lane(page, 'Export').selectOption('Done'); await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor(); return { r, page, shows: (v) => until(v, async () => await lane(page, 'Export').inputValue() === v) }; };
  test('with an update that puts the card elsewhere', async (t) => {
    const { r, shows } = await begin(t, () => ({ x: board() })); await r.put({ x: board({ export: { lane: 'busy' } }) }); await shows('Busy');
  });
  test('with the same item sent again: the conductor did not take the move over', async (t) => {
    const { r, shows } = await begin(t, () => ({ x: board() })); await r.put({ x: board() }); await shows('To do');
  });
  test('with a changed file', async (t) => {
    const { r, shows } = await begin(t, (r2) => ({ x: r2.file('board.json', board()) })); await shows('Done');
    r.file('board.json', board({ export: { lane: 'busy' } })); await shows('Busy');
  });
});

test('a comment on a card goes out under its title; only the card that changed is marked', async (t) => {
  const { r, page } = await open(t);
  await page.getByRole('button', { name: 'Comment on Search' }).click(); await page.getByLabel('Your comment on Search').fill('how fast?');
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'On "Search" (x/search): how fast?');
  await r.put({ x: board({ export: { lane: 'done' } }) }); await stands(page, { 'To do': ['Fix the login'], Busy: ['Search'], Done: ['Export'] });
  assert.deepEqual(await page.locator('main li[data-mark]').evaluateAll((l) => l.map((x) => x.dataset.ref)), ['x/export']);
});

test('what it cannot place is refused, with the card or lane and what to send instead', async (t) => {
  const r = await rig(t); const why = async (lanes, cards) => (await r.tool('update_surface', sent({ x: board({}, lanes, cards) }))).error ?? '';
  assert.match(await why(LANES, [{ id: 'a', title: 'A', lane: 'To do' }]), /card "a" has the "lane" "To do"\. Give it the "id" of a lane: "todo", "busy", "done"/);
  assert.match(await why(LANES, [{ id: 'a', title: 'A' }]), /"lane" missing\. Give it the "id"/);
  assert.match(await why([], [{ id: 'a', title: 'A', lane: 'x' }]), /there are none, so add one to "lanes"/);
  assert.match(await why([...LANES, { id: 'late', label: 'Done' }], CARDS), /Two lanes have the label "Done"\. Give each lane a label of its own/);
  assert.match(await why([{ id: 'a' }], []), /Entry 1 of "lanes" has no "label"/);
  assert.match(await why(LANES, [{ id: 'a', lane: 'todo' }]), /Entry 1 of "cards" has no "title"/);
  assert.match(await why(LANES, [{ id: 'a', title: 'A', lane: 'todo', owner: 'Kim' }]), /no field "owner".*It takes/);
});

test('long words and labels leave the lists usable and nothing scrolls sideways', async (t) => {
  const long = 'x'.repeat(90);
  const r = await rig(t, { items: { x: board({}, [{ id: 'todo', label: long }, { id: 'b', label: 'Waiting for someone else to answer us' }, { id: 'c', label: 'C' }, { id: 'd', label: 'D' }], [{ id: 'a', title: long, text: `${long}\n\n\`${long}\``, lane: 'todo' }]) } });
  for (const width of [320, 390, 1280]) {
    const page = await openPage(t, r, { width }); await lane(page, long).waitFor();
    assert.ok((await lane(page, long).boundingBox()).width >= 100, `${width} px`);
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), `no sideways scrolling at ${width} px`);
  }
});

test('on a finished surface a card can be neither moved nor dragged', async (t) => {
  const { page } = await open(t); await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor();
  for (const c of CARDS) assert.ok(await lane(page, c.title).isDisabled(), c.title);
  assert.equal(await page.locator('main [draggable=true]').count(), 0);
});
