// Rule: a form sends what the user changed and nothing else, as one message; what was sent stays on the page until the conductor
// answers it, by sending the item again or through a file (`useValues`, frontend/src/state/values.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sent, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const FIELDS = [
  { id: 'budget', label: 'Budget', type: 'slider', min: 0, max: 10, unit: 'k€', value: 4 }, { id: 'seats', label: 'Seats', type: 'number', min: 1, value: 25 }, { id: 'start', label: 'Start', type: 'date' },
  { id: 'store', label: 'Store', type: 'pick', options: ['SQLite', 'Files'] }, { id: 'backup', label: 'Backup', type: 'yes-no', value: true }, { id: 'owner', label: 'Owner', type: 'text', value: 'Kim' },
];
const form = (patch = {}, fields = FIELDS) => ({ kind: 'form', title: 'Setup', data: { fields: fields.map((f) => ({ ...f, ...patch[f.id] })) } });
const at = (page, label) => page.locator('main').getByLabel(label, { exact: true });
const values = async (page) => Object.fromEntries(await Promise.all(FIELDS.map(async (f) => [f.id, await at(page, f.label).inputValue()])));
const START = { budget: '4', seats: '25', start: '', store: '', backup: 'Yes', owner: 'Kim' };
const CHANGED = { budget: '5', seats: '2.5', start: '2026-03-15', store: 'Files', backup: 'No', owner: 'Kim Lee' };
const MESSAGE = ['"Budget" (x/budget): 5', '"Seats" (x/seats): 2.5', '"Start" (x/start): 2026-03-15', '"Store" (x/store): Files', '"Backup" (x/backup): No', '"Owner" (x/owner): Kim Lee'].join('\n');
const arrived = (r, n = 1) => until('the message', () => r.cc.prompts().length === n);

test('every type can be changed by keyboard alone; one message holds all of it, and it stays on the page, also after a reload and in another tab', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Budget').waitFor();
  assert.deepEqual(await values(page), START);
  const keys = page.keyboard; const on = async (label) => { for (let i = 0; i < 20; i++) { if (await at(page, label).evaluate((e) => e === document.activeElement)) return; await keys.press('Tab'); } assert.fail(`Tab does not reach ${label}`); };
  await on('Budget'); await keys.press('ArrowRight'); await on('Seats'); await keys.press('ControlOrMeta+a'); await keys.type('2.5');
  await on('Start'); await keys.type('03152026'); await on('Store'); await keys.type('Fi'); await on('Backup'); await keys.type('No');
  await on('Owner'); await keys.press('End'); await keys.type(' Lee');
  assert.deepEqual(await values(page), CHANGED);
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], MESSAGE);
  await page.getByText('Waiting for the next update').waitFor(); assert.equal(await page.getByText('Not sent yet').count(), 0);
  assert.deepEqual(await values(page), CHANGED);
  await page.reload(); await at(page, 'Budget').waitFor(); assert.deepEqual(await values(page), CHANGED);
  const other = await openPage(t, r, { context: page.context() }); await at(other, 'Budget').waitFor(); assert.deepEqual(await values(other), CHANGED);
  assert.ok(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), 'nothing of it is queued again');
});

test('by touch: a tap on the slider and typed words go out, and what was not touched does not', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); t.after(() => context.close());
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r, { context }); const slider = at(page, 'Budget'); await slider.waitFor(); await slider.scrollIntoViewIfNeeded();
  const b = await slider.boundingBox(); await page.touchscreen.tap(b.x + b.width - 4, b.y + b.height / 2); assert.equal(await slider.inputValue(), '10');
  await at(page, 'Owner').tap(); await page.keyboard.press('End'); await page.keyboard.type('!');
  await at(page, 'Store').tap(); await at(page, 'Store').selectOption('SQLite');
  await page.getByRole('button', { name: 'Send', exact: true }).tap(); await arrived(r);
  assert.equal(r.cc.prompts()[0], '"Budget" (x/budget): 10\n"Owner" (x/owner): Kim!\n"Store" (x/store): SQLite');
});

test('a value put back to what it was is not sent; one that is emptied is, and so is a sent one put back to the preset', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); const queue = page.getByRole('button', { name: /to send$/ });
  await at(page, 'Budget').press('ArrowRight'); await at(page, 'Store').selectOption('Files'); await page.getByRole('button', { name: '2 to send' }).waitFor();
  assert.equal(await page.getByText('Not sent yet').count(), 3, 'the two fields and the form');
  await at(page, 'Budget').press('ArrowLeft'); await at(page, 'Store').selectOption(''); await queue.waitFor({ state: 'detached' });
  await at(page, 'Owner').fill(''); await at(page, 'Backup').selectOption('No'); await page.send(); await arrived(r);
  assert.equal(r.cc.prompts()[0], '"Owner" (x/owner): (empty)\n"Backup" (x/backup): No');
  await until('the emptied field', async () => await at(page, 'Owner').inputValue() === ''); assert.equal(await at(page, 'Backup').inputValue(), 'No');
  await at(page, 'Backup').selectOption('Yes'); await page.getByRole('button', { name: '1 to send' }).waitFor(); await at(page, 'Backup').selectOption('No'); await queue.waitFor({ state: 'detached' });
  await at(page, 'Backup').selectOption('Yes'); await page.send(); await arrived(r, 2); assert.equal(r.cc.prompts()[1], '"Backup" (x/backup): Yes');
});

/** The next send stays on its way until `reply` is called, with 'refuse' for one that cc does not take. */
const hold = (r) => { let reply; r.cc.hooks.prompt = () => new Promise((done) => { reply = done; }); return { sending: () => until('the send to be on its way', () => reply), reply: (how) => { r.cc.hooks.prompt = null; reply(how); } }; };
const queued = (page, n) => (n ? page.getByRole('button', { name: `${n} to send`, exact: true }).waitFor() : page.getByRole('button', { name: /to send$/ }).waitFor({ state: 'detached' }));

describe('a value that is put back while its send is on its way is the last word', { concurrency: 4 }, () => {
  const store = [{ id: 'store', label: 'Store', type: 'pick', options: ['SQLite', 'Files', 'Redis'], value: 'SQLite' }]; const shows = async (page, v) => assert.equal(await at(page, 'Store').inputValue(), v);
  const begin = async (t) => { const r = await rig(t, { items: { x: form({}, store) } }); const page = await openPage(t, r); await at(page, 'Store').selectOption('Files'); return { r, page }; };
  test('it is shown and queued, and goes out next', async (t) => {
    const { r, page } = await begin(t); const h = hold(r); await page.send(); await h.sending();
    await at(page, 'Store').selectOption('SQLite'); h.reply(); await arrived(r); await queued(page, 1); await shows(page, 'SQLite');
    await page.send(); await arrived(r, 2); assert.equal(r.cc.prompts()[1], '"Store" (x/store): SQLite'); await queued(page, 0); await shows(page, 'SQLite');
  });
  test('also after an earlier send', async (t) => {
    const { r, page } = await begin(t); await page.send(); await arrived(r); await queued(page, 0);
    await at(page, 'Store').selectOption('Redis'); const h = hold(r); await page.send(); await h.sending();
    await at(page, 'Store').selectOption('Files'); h.reply(); await arrived(r, 2); await queued(page, 1); await shows(page, 'Files');
  });
  test('also from another tab', async (t) => {
    const { r, page } = await begin(t); const other = await openPage(t, r, { context: page.context() }); await until('the draft there', async () => await at(other, 'Store').inputValue() === 'Files');
    const h = hold(r); await page.send(); await h.sending(); await at(other, 'Store').selectOption('SQLite'); await until('it here', async () => await at(page, 'Store').inputValue() === 'SQLite');
    h.reply(); await arrived(r); for (const p of [page, other]) { await queued(p, 1); await shows(p, 'SQLite'); }
  });
  test('put back and picked again, it is what was sent, and nothing is queued', async (t) => {
    const { r, page } = await begin(t); const h = hold(r); await page.send(); await h.sending();
    await at(page, 'Store').selectOption('SQLite'); await at(page, 'Store').selectOption('Files'); h.reply(); await arrived(r); await page.getByText('Waiting for the next update').waitFor(); await queued(page, 0); await shows(page, 'Files');
  });
  test('a refused send leaves it as it was before', async (t) => {
    const { r, page } = await begin(t); const h = hold(r); await page.send(); await h.sending();
    await at(page, 'Store').selectOption('SQLite'); h.reply('refuse'); await until('the refusal', () => page.getByRole('button', { name: 'Send', exact: true }).isVisible()); await queued(page, 0); await shows(page, 'SQLite'); assert.deepEqual(r.cc.prompts().length, 1);
  });
});

// Rule: whoever reads a value that was sent leaves it as it is, for the readers that know better.
test('a tab that still draws an older state leaves what another tab sent, and shows it once it is up to date', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r);
  const behind = await openPage(t, r, { context: page.context(), init: (p) => p.addInitScript(() => { const add = EventSource.prototype.addEventListener; EventSource.prototype.addEventListener = function (type, fn) { return add.call(this, type, (e) => { if (type !== 'state' || !window.held) fn(e); }); }; }) });
  await at(behind, 'Owner').waitFor(); await behind.evaluate(() => { window.held = true; });
  await r.put({ x: form({ seats: { value: 7 } }) }); await until('the update', async () => await at(page, 'Seats').inputValue() === '7');
  const shows = (p, v) => until(`"${v}"`, async () => await at(p, 'Owner').inputValue() === v);
  await at(page, 'Owner').fill('Ada'); await shows(behind, 'Ada'); await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor();
  await shows(behind, 'Kim'); assert.equal(await at(behind, 'Seats').inputValue(), '25', 'it is behind');
  await behind.evaluate(() => { window.held = false; }); await r.put({ y: { kind: 'text', data: { text: 'beside' } } }); await behind.getByText('beside').waitFor();
  await shows(behind, 'Ada'); await shows(page, 'Ada');
});

test('a read without a start, before or after one that has it, does not change what the others show', async (t) => {
  const Lane = `import { useAddress, useValues } from '@surface/kit';
export default function Lane({ data }) { const at = useAddress(); const { valueOf, enter } = useValues(); return <div><i>{valueOf(at)}</i><b>{valueOf(at, data.lane)}</b><i>{valueOf(at)}</i><button onClick={() => enter(at, 'Login', 'Busy', data.lane)}>Move</button></div>; }`;
  const r = await rig(t); await r.put({ x: { kind: 'lane', data: { lane: 'To do' } } }, { components: { Lane } }); const page = await openPage(t, r); const lane = page.locator('main b'); const is = (v) => until(v, async () => await lane.innerText() === v);
  await is('To do'); await page.getByRole('button', { name: 'Move' }).click(); await is('Busy'); await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor(); await queued(page, 0);
  assert.equal(await lane.innerText(), 'Busy'); await page.reload(); await lane.waitFor(); assert.equal(await lane.innerText(), 'Busy');
});

test('of a value only spaces are nothing: they are not shown as one, and in place of a preset it goes out as emptied', async (t) => {
  const r = await rig(t, { items: { x: form({ owner: { value: undefined } }) } }); const page = await openPage(t, r);
  await at(page, 'Owner').pressSequentially('  '); assert.equal(await at(page, 'Owner').inputValue(), ''); await queued(page, 0);
  await r.put({ x: form() }); await until('the preset', async () => await at(page, 'Owner').inputValue() === 'Kim');
  await at(page, 'Owner').fill('   '); await queued(page, 1); assert.equal(await at(page, 'Owner').inputValue(), ''); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Owner" (x/owner): (empty)');
});

describe('what was sent ends', { concurrency: 4 }, () => {
  const change = async (t, items) => { const r = await rig(t); await r.put(typeof items === 'function' ? items(r) : items); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada'); await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); return { r, page, shows: (v) => until(`"${v}"`, async () => await at(page, 'Owner').inputValue() === v) }; };
  test('with an update that has another value', async (t) => { const { r, shows } = await change(t, { x: form() }); await r.put({ x: form({ owner: { value: 'Ada L.' } }) }); await shows('Ada L.'); });
  test('with the same item sent again: the conductor did not take it over', async (t) => { const { r, shows } = await change(t, { x: form() }); await r.put({ x: form() }); await shows('Kim'); });
  test('not with an update of another item', async (t) => { const { r, page } = await change(t, { x: form() }); await r.put({ y: { kind: 'text', data: { text: 'beside' } } }); await page.getByText('beside').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); });
  test('not when only something beside it in the item changes, through its file or a new version of the component', async (t) => {
    const both = (words, owner = 'Kim') => ({ kind: 'page', data: { parts: [{ id: 'w', kind: 'text', data: { text: words } }, { id: 'f', ...form({ owner: { value: owner } }) }] } });
    const { r, page, shows } = await change(t, (x) => ({ x: x.file('page.json', both('one')) }));
    r.file('page.json', both('two')); await page.getByText('two', { exact: true }).waitFor(); await shows('Ada');
    const { source } = (await r.tool('search_library', { name: 'form', source: true })).matches[0];
    await r.put(undefined, { components: { Form: source.replace('Choose…', 'Pick one…') } }); await page.locator('option', { hasText: 'Pick one…' }).first().waitFor({ state: 'attached' }); await shows('Ada');
    r.file('page.json', both('two', 'Bo')); await shows('Bo');
  });
  test('not when the preset had changed before it was sent', async (t) => {
    const r = await rig(t); await r.put({ x: r.file('form.json', form()) }); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada');
    r.file('form.json', form({ owner: { value: 'Bo' }, seats: { value: 7 } })); await until('the change', async () => await at(page, 'Seats').inputValue() === '7');
    await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada');
  });
  test('with a changed file; not when the plugin starts again', async (t) => {
    const { r, page, shows } = await change(t, (x) => ({ x: x.file('form.json', form()) }));
    await r.stop(); await r.boot(r.app.port); await r.put({ y: { kind: 'text', data: { text: 'beside' } } }); await page.getByText('beside').waitFor({ timeout: 15000 }); assert.equal(await at(page, 'Owner').inputValue(), 'Ada');
    r.file('form.json', form({ owner: { value: 'Ada L.' } })); await shows('Ada L.');
  });
});

test('what is typed on during a send stays whole in its field', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada');
  const h = hold(r); await page.send(); await h.sending(); await at(page, 'Owner').press('End'); await page.keyboard.type(' Lovelace'); h.reply(); await arrived(r);
  await page.getByText('Waiting for the next update').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada Lovelace');
  await page.send(); await arrived(r, 2); assert.equal(r.cc.prompts()[1], '"Owner" (x/owner): Ada Lovelace');
});

test('a refused send leaves every value queued and shown', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada');
  r.cc.hooks.prompt = () => 'refuse'; await page.send(); await page.getByRole('alert').waitFor();
  assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); await page.getByRole('button', { name: '1 to send' }).waitFor();
});

test('what a field cannot show or offer is refused, with the field and what to send instead', async (t) => {
  const r = await rig(t); const why = async (f) => (await r.tool('update_surface', sent({ x: form({}, [{ id: 'f', label: 'F', ...f }]) }))).error ?? '';
  assert.match(await why({}), /Entry 1 of "fields" has no "type"/);
  assert.match(await why({ type: 'color' }), /The field "f" has the "type" "color"\. It can be "text", "number", "slider", "date", "pick", "yes-no"/);
  for (const k of ['min', 'max', 'value']) assert.match(await why({ type: 'slider', min: 0, max: 10, value: 4, [k]: undefined }), new RegExp(`slider without "${k}"`));
  assert.match(await why({ type: 'slider', min: 0, max: 10, value: 11 }), /"value" 11, outside its range from 0 up to 10/);
  assert.match(await why({ type: 'slider', min: 0, max: 1, value: 0.5 }), /from 0 it goes in steps of 1/); assert.equal(await why({ type: 'slider', min: 0, max: 1, step: 0.1, value: 0.3 }), '');
  assert.match(await why({ type: 'number', min: 3, max: 3 }), /not below its "max"/); assert.match(await why({ type: 'number', value: '4' }), /needs a number as "value", not "4"/); assert.match(await why({ type: 'number', step: 0 }), /above 0 as "step"/);
  assert.match(await why({ type: 'date', value: '2026-02-30' }), /needs a date such as/); assert.match(await why({ type: 'date', max: '2026-03-01', value: '2026-03-02' }), /outside its range up to 2026-03-01/);
  assert.match(await why({ type: 'pick' }), /needs "options"/); assert.match(await why({ type: 'pick', options: ['A', 'A'] }), /same option twice/); assert.match(await why({ type: 'pick', options: ['A', 'B'], value: 'C' }), /"C", which is not among its options "A", "B"/);
  assert.match(await why({ type: 'yes-no', value: 'yes' }), /needs true or false/); assert.match(await why({ type: 'text', value: { a: 1 } }), /needs text/);
  assert.match(await why({ type: 'text', placeholder: 'x' }), /no field "placeholder".*It takes/);
});

test('a field is refused what its type does not show, with the types that do', async (t) => {
  const r = await rig(t); const why = async (f) => (await r.tool('update_surface', sent({ x: form({}, [{ id: 'f', label: 'F', ...f }]) }))).error ?? '';
  for (const type of ['text', 'date']) assert.equal(await why({ type, unit: 'ms' }), '');
  for (const [f, types] of [[{ type: 'pick', options: ['A'], unit: 'ms' }, /"unit".*"number", "slider"/], [{ type: 'text', min: 1 }, /"min".*"number", "slider", "date"/], [{ type: 'number', options: ['A'] }, /"options".*"pick"/], [{ type: 'date', step: 2 }, /"step".*"number", "slider"/]]) assert.match(await why(f), types);
});

test('a typed value outside what the field asks for is said at the field, and can still be sent', async (t) => {
  const r = await rig(t, { items: { x: form({}, [{ id: 'n', label: 'Seats', type: 'number', min: 10, max: 50, step: 5 }, { id: 'd', label: 'Start', type: 'date', min: '2026-03-01', max: '2026-03-31' }]) } }); const page = await openPage(t, r);
  const said = async (label, words) => { await until(`${words}`, async () => words.test((await page.locator('main [role=status]').allInnerTexts()).join(''))); assert.equal(await at(page, label).getAttribute('aria-invalid'), 'true'); };
  const fine = async () => { await until('nothing to say', async () => !(await page.locator('main [role=status]').allInnerTexts()).join('')); };
  await at(page, 'Seats').fill('20'); await fine();
  for (const [v, words] of [['5', /10/], ['55', /50/], ['22', /5.*10/]]) { await at(page, 'Seats').fill(v); await said('Seats', words); }
  await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Seats" (x/n): 22'); await at(page, 'Seats').fill('20'); await fine();
  for (const [v, words] of [['2026-02-28', /2026-03-01/], ['2026-04-01', /2026-03-31/]]) { await at(page, 'Start').fill(v); await said('Start', words); }
});

test('a long unit leaves the control its width and stays in the card', async (t) => {
  for (const unit of ['requests per second', 'x'.repeat(80)]) {
    const r = await rig(t, { items: { x: form({}, [{ id: 's', label: 'Load', type: 'slider', min: 0, max: 10, value: 4, unit }, { id: 'n', label: 'Limit', type: 'number', unit }, { id: 'a', label: 'A', type: 'text' }, { id: 'b', label: 'B', type: 'text' }]) } });
    for (const width of [390, 1280]) {
      const page = await openPage(t, r, { width }); await at(page, 'Load').waitFor();
      for (const label of ['Load', 'Limit']) assert.ok((await at(page, label).boundingBox()).width >= 100, `${label} at ${width} px`);
      assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), `no sideways scrolling at ${width} px`);
    }
  }
});

test('a finished surface shows what was sent or what the data says, and no unsent value; that is there again after Reopen', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); const shows = async () => [await at(page, 'Owner').inputValue(), await at(page, 'Store').inputValue(), await at(page, 'Budget').inputValue()];
  await at(page, 'Owner').fill('Ada'); await page.send(); await arrived(r); await page.getByText('Waiting for the next update').waitFor();
  await at(page, 'Owner').fill('Bo'); await at(page, 'Store').selectOption('Files'); await at(page, 'Budget').press('ArrowRight'); assert.deepEqual(await shows(), ['Bo', 'Files', '5']);
  await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor(); assert.deepEqual(await shows(), ['Ada', '', '4']);
  await page.reload(); await page.getByText('This surface is finished').waitFor(); await at(page, 'Owner').waitFor(); assert.deepEqual(await shows(), ['Ada', '', '4']);
  await page.getByRole('button', { name: 'Reopen' }).click(); await queued(page, 3); assert.deepEqual(await shows(), ['Bo', 'Files', '5']);
});

test('on a finished surface its fields are off', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await page.getByRole('button', { name: 'Finish' }).click(); await page.getByText('This surface is finished').waitFor();
  for (const f of FIELDS) assert.ok(await at(page, f.label).isDisabled(), f.label);
});

test('a comment on a field goes out under its name; only the field that changed is marked', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Comment on Seats' }).click(); await page.getByLabel('Your comment on Seats').fill('why so many?');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Seats" (x/seats): why so many?');
  await r.put({ x: form({ seats: { value: 10 } }) }); await until('the new value', async () => await at(page, 'Seats').inputValue() === '10');
  assert.deepEqual(await page.locator('main [data-mark]').evaluateAll((l) => l.map((x) => x.dataset.ref)), ['x/seats']);
});

// Rule: a pick counts as long as its option is there. Without it the field has no choice, and nothing of it goes out.
describe('a pick whose option is removed', { concurrency: 4 }, () => {
  const pick = (options, more = {}) => ({ kind: 'form', title: 'Setup', data: { fields: [{ id: 'store', label: 'Store', type: 'pick', options, ...more.field }, { id: 'owner', label: 'Owner', type: 'text' }] }, ...more.item });
  const ALL = ['Alpha', 'Beta', 'Gamma']; const LEFT = ['Alpha', 'Gamma']; const store = (page) => at(page, 'Store'); const note = (page) => page.getByText('“Beta” is no longer an option');
  const begin = async (t, more) => { const r = await rig(t, { items: { x: pick(ALL, more) } }); const page = await openPage(t, r); await store(page).selectOption('Beta'); await queued(page, 1); return { r, page }; };
  test('is shown as no choice, with a note; the rest goes out without it, and it is back with its option', async (t) => {
    const { r, page } = await begin(t); await r.put({ x: pick(LEFT) }); await note(page).waitFor(); assert.equal(await store(page).inputValue(), ''); assert.equal(await store(page).locator('option', { hasText: 'Beta' }).count(), 0);
    await queued(page, 0); assert.ok(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled()); assert.equal(await page.locator('main').getByText('Not sent yet').count(), 0);
    await page.reload(); await note(page).waitFor(); await at(page, 'Owner').fill('Ada'); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Owner" (x/owner): Ada');
    await r.put({ x: pick(ALL) }); await until('the pick', async () => await store(page).inputValue() === 'Beta'); assert.equal(await note(page).count(), 0); await queued(page, 1); await page.send(); await arrived(r, 2); assert.match(r.cc.prompts()[1], /^"Store" \(x\/store\).*: Beta$/);
  });
  test('gives way to another pick, also to the preset', async (t) => {
    const { r, page } = await begin(t, { field: { value: 'Alpha' } }); await r.put({ x: pick(LEFT, { field: { value: 'Alpha' } }) }); await note(page).waitFor(); assert.equal(await store(page).inputValue(), '');
    await store(page).selectOption('Alpha'); await queued(page, 0); assert.equal(await note(page).count(), 0); await store(page).selectOption('Gamma'); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Store" (x/store): Gamma');
  });
  test('does not settle what the conductor asked there, also when a file removes the option', async (t) => {
    const r = await rig(t); const it = (options) => pick(options).data.fields; r.file('fields.json', it(ALL)); await r.put({ x: { kind: 'form', title: 'Setup', data: { fields: r.file('fields.json', it(ALL)) }, needs_you: ['store'] } }); const page = await openPage(t, r);
    const waits = page.getByRole('button', { name: /^1 waiting on you/ }); await waits.waitFor(); await store(page).selectOption('Beta'); await waits.waitFor({ state: 'detached' });
    r.file('fields.json', it(LEFT)); await note(page).waitFor(); await waits.waitFor(); await page.box.fill('hello'); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'hello'); assert.deepEqual(r.view().needs, ['x/store']);
  });
  test('is not sent by a page that has not heard of it yet: the send is refused, and the rest can go', async (t) => {
    const { r, page } = await begin(t); await page.box.fill('and this');
    await page.evaluate(() => { const real = window.fetch; window.fetch = async (u, o) => { if (String(u).endsWith('submit') && !window.gone) { window.gone = true; await new Promise((go) => { window.go = go; }); } return real(u, o); }; });
    await page.send(); await until('the send', () => page.evaluate(() => !!window.go)); await r.put({ x: pick(LEFT) }); await page.evaluate(() => window.go());
    await page.getByRole('alert').getByText('Not sent').or(page.getByRole('alert').getByText('Nothing was sent')).waitFor(); assert.deepEqual(r.cc.prompts(), []); await note(page).waitFor(); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'and this');
  });
  test('stays a pick when another option goes', async (t) => {
    const { r, page } = await begin(t); await r.put({ x: pick(['Beta', 'Gamma']) }); await store(page).locator('option', { hasText: 'Alpha' }).waitFor({ state: 'detached' }); assert.equal(await store(page).inputValue(), 'Beta'); await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /: Beta$/);
  });
  test('makes room for a new one, which is made now: it goes out unmarked and settles what was asked, in a form, a lane of a board and a list in HTML', async (t) => {
    const lanes = (o) => ({ kind: 'board', title: 'Setup', data: { lanes: ['Todo', ...o].map((l) => ({ id: l.toLowerCase(), label: l })), cards: [{ id: 'store', title: 'Store', lane: 'todo' }] } });
    const html = (o) => ({ kind: 'html', title: 'Setup', data: { html: `<label>Store <select data-field="store"><option></option>${o.map((x) => `<option>${x}</option>`).join('')}</select></label>` } });
    for (const [make, asks, name] of [[pick, ['store'], 'Store'], [lanes, ['store'], 'Lane of Store'], [html, true, 'Store']]) {
      const asked = (o) => ({ ...make(o), needs_you: asks }); const r = await rig(t, { items: { x: asked(ALL) } }); const page = await openPage(t, r); const field = make === html ? page.locator('[data-field=store]') : page.locator('main').getByLabel(name, { exact: true }); await field.selectOption('Beta'); await queued(page, 1);
      await r.put({ x: asked(LEFT) }); await page.getByText('“Beta”').waitFor(); await field.selectOption('Gamma'); await queued(page, 1); await page.getByRole('button', { name: /waiting on you/ }).waitFor({ state: 'detached' });
      await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Store" (x/store): Gamma'); await until('nothing to wait', () => !r.view().needs.length);
    }
  });
  test('does not concern words typed before the field had a list: they show and go out', async (t) => {
    const r = await rig(t, { items: { x: pick(ALL, { field: { type: 'text', options: undefined } }) } }); const page = await openPage(t, r); await store(page).fill('Delta'); await r.put({ x: pick(LEFT) }); await page.locator('main select').waitFor();
    assert.equal(await store(page).inputValue(), 'Delta'); assert.equal(await page.getByText('is no longer an option').count(), 0); await queued(page, 1); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], '"Store" (x/store) [written about an earlier version of it]: Delta');
  });
  for (const [what, gone] of [['field', (o) => ({ x: { ...pick(o), data: { fields: pick(o).data.fields.slice(1) } } })], ['item', () => ({ x: null })], ['field in HTML', () => ({ x: { kind: 'html', title: 'Setup', data: { html: 'Nothing' } } })]]) test(`goes with its ${what}: it does not hold up a send, and is listed as not sent until then`, async (t) => {
    const r = await rig(t); await r.put({ x: what === 'field in HTML' ? { kind: 'html', title: 'Setup', data: { html: `<label>Store <select data-field="store"><option></option><option>Beta</option></select></label>` } } : pick(ALL) }); const page = await openPage(t, r); await page.locator('main select').selectOption('Beta'); await queued(page, 1);
    await r.put(gone(ALL)); const list = page.getByRole('button', { name: '1 not sent' }); await list.click(); assert.match(await page.locator('.tray li').innerText(), /Store: Beta \(no longer there, so not sent\)/); assert.ok(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled());
    await page.box.fill('hello'); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'hello'); await list.waitFor({ state: 'detached' }); assert.equal(await page.getByRole('alert').count(), 0);
  });
  const Own = `import { Card, useAddress } from '@surface/kit';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@surface/ui';
import Inner from '@surface/components/INNER';
export default ({ data }) => <Card title="It"><Tabs defaultValue="a"><TabsList><TabsTrigger value="a">Here</TabsTrigger><TabsTrigger value="b">Notes</TabsTrigger></TabsList><TabsContent value="a"><Inner data={data} /></TabsContent><TabsContent value="b">Other</TabsContent></Tabs></Card>;`;
  /** A pick in a tab that is closed again, and then an update. */
  const inTab = async (t, Inner, before, name, after) => {
    const r = await rig(t); await r.put({ x: { kind: 'own', data: before } }, { components: { Own: Own.replace('INNER', Inner) } }); const page = await openPage(t, r); const field = page.locator('main').getByLabel(name, { exact: true }); await field.selectOption('Beta'); await queued(page, 1);
    await page.getByRole('tab', { name: 'Notes' }).click(); await field.waitFor({ state: 'detached' }); await r.put({ x: { kind: 'own', data: after }, zz: { kind: 'text', data: { text: 'it is there' } } }); await page.getByText('it is there').waitFor(); return { r, page, field };
  };
  test('in a closed tab: with the same field it goes out unmarked; with a changed one it is refused with what to do, and after a look at it, it goes', async (t) => {
    const a = await inTab(t, 'Form', pick(ALL).data, 'Store', { fields: [...pick(ALL).data.fields, { id: 'more', label: 'More', type: 'text' }] }); await a.page.send(); await arrived(a.r); assert.equal(a.r.cc.prompts()[0], '"Store" (x/store): Beta');
    const { r, page, field } = await inTab(t, 'Form', pick(ALL).data, 'Store', pick([...ALL, 'Delta']).data); await page.send(); await page.getByRole('alert').getByText('Open the item it is in, and look at the field again').waitFor(); assert.deepEqual(r.cc.prompts(), []);
    await page.getByRole('tab', { name: 'Here' }).click(); await field.waitFor(); assert.equal(await field.inputValue(), 'Beta'); await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /^"Store" \(x\/store\).*: Beta$/); await page.getByRole('alert').waitFor({ state: 'detached' });
  });
  test('in a closed tab, a move goes by its card and its lane: with another lane gone it goes out, without its own it does not', async (t) => {
    const board = (o, more = []) => ({ lanes: ['Todo', ...o].map((l) => ({ id: l.toLowerCase(), label: l })), cards: [{ id: 'one', title: 'One', lane: 'todo' }, ...more] });
    const a = await inTab(t, 'Board', board(ALL), 'Lane of One', board(['Beta'], [{ id: 'two', title: 'Two', lane: 'todo' }])); await a.page.send(); await arrived(a.r); assert.equal(a.r.cc.prompts()[0], '"One" (x/one): Beta');
    const { r, page } = await inTab(t, 'Board', board(ALL), 'Lane of One', board(LEFT)); await page.getByRole('button', { name: '1 not sent' }).waitFor(); await page.box.fill('hello'); await page.send(); await arrived(r); assert.equal(r.cc.prompts()[0], 'hello');
  });
  for (const [what, list, get] of [['a list', (o) => `<label>Store <select data-field="store"><option></option>${o.map((x) => `<option>${x}</option>`).join('')}</select></label>`, (p) => p.locator('select').inputValue()],
    ['radio buttons', (o) => o.map((x) => `<label><input type="radio" name="s" data-field="store"> ${x}</label>`).join(''), async (p) => ((await p.locator('[data-field]:checked').count()) ? 'Beta' : '')]]) test(`in free HTML, from ${what}`, async (t) => {
    const html = (o) => ({ kind: 'html', data: { html: list(o) } }); const r = await rig(t, { items: { x: html(ALL) } }); const page = await openPage(t, r);
    if (what === 'a list') await page.locator('select').selectOption('Beta'); else await page.getByLabel('Beta').check(); await queued(page, 1);
    await r.put({ x: html(LEFT) }); await page.getByText('No longer an option, so not sent: “Beta”').waitFor(); assert.equal(await get(page), ''); await queued(page, 0);
    await r.put({ x: html(ALL) }); await queued(page, 1); assert.equal(await get(page), 'Beta'); await page.send(); await arrived(r); assert.match(r.cc.prompts()[0], /: Beta$/);
  });
});
