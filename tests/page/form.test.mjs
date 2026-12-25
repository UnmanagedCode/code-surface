// Rule: a form sends what the user changed and nothing else, as one message; what was sent stays on the page until the conductor
// answers it, by sending the item again or through a file (`useValues`, frontend/src/state/values.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { until } from '../rig.mjs';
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
const sent = (r, n = 1) => until('the message', () => r.cc.prompts().length === n);

test('every type can be changed by keyboard alone; one message holds all of it, and it stays on the page, also after a reload and in another tab', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Budget').waitFor();
  assert.deepEqual(await values(page), START);
  const keys = page.keyboard; const on = async (label) => { for (let i = 0; i < 20; i++) { if (await at(page, label).evaluate((e) => e === document.activeElement)) return; await keys.press('Tab'); } assert.fail(`Tab does not reach ${label}`); };
  await on('Budget'); await keys.press('ArrowRight'); await on('Seats'); await keys.press('ControlOrMeta+a'); await keys.type('2.5');
  await on('Start'); await keys.type('03152026'); await on('Store'); await keys.type('Fi'); await on('Backup'); await keys.type('No');
  await on('Owner'); await keys.press('End'); await keys.type(' Lee');
  assert.deepEqual(await values(page), CHANGED);
  await page.send(); await sent(r); assert.equal(r.cc.prompts()[0], MESSAGE);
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
  await page.getByRole('button', { name: 'Send', exact: true }).tap(); await sent(r);
  assert.equal(r.cc.prompts()[0], '"Budget" (x/budget): 10\n"Owner" (x/owner): Kim!\n"Store" (x/store): SQLite');
});

test('a value put back to what it was is not sent; one that is emptied is, and so is a sent one put back to the preset', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); const queue = page.getByRole('button', { name: /to send$/ });
  await at(page, 'Budget').press('ArrowRight'); await at(page, 'Store').selectOption('Files'); await page.getByRole('button', { name: '2 to send' }).waitFor();
  assert.equal(await page.getByText('Not sent yet').count(), 3, 'the two fields and the form');
  await at(page, 'Budget').press('ArrowLeft'); await at(page, 'Store').selectOption(''); await queue.waitFor({ state: 'detached' });
  await at(page, 'Owner').fill(''); await at(page, 'Backup').selectOption('No'); await page.send(); await sent(r);
  assert.equal(r.cc.prompts()[0], '"Owner" (x/owner): (empty)\n"Backup" (x/backup): No');
  await until('the emptied field', async () => await at(page, 'Owner').inputValue() === ''); assert.equal(await at(page, 'Backup').inputValue(), 'No');
  await at(page, 'Backup').selectOption('Yes'); await page.getByRole('button', { name: '1 to send' }).waitFor(); await at(page, 'Backup').selectOption('No'); await queue.waitFor({ state: 'detached' });
  await at(page, 'Backup').selectOption('Yes'); await page.send(); await sent(r, 2); assert.equal(r.cc.prompts()[1], '"Backup" (x/backup): Yes');
});

describe('what was sent ends', { concurrency: 4 }, () => {
  const change = async (t, items) => { const r = await rig(t); await r.put(typeof items === 'function' ? items(r) : items); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada'); await page.send(); await sent(r); await page.getByText('Waiting for the next update').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); return { r, page, shows: (v) => until(`"${v}"`, async () => await at(page, 'Owner').inputValue() === v) }; };
  test('with an update that has another value', async (t) => { const { r, shows } = await change(t, { x: form() }); await r.put({ x: form({ owner: { value: 'Ada L.' } }) }); await shows('Ada L.'); });
  test('with the same item sent again: the conductor did not take it over', async (t) => { const { r, shows } = await change(t, { x: form() }); await r.put({ x: form() }); await shows('Kim'); });
  test('not with an update of another item', async (t) => { const { r, page } = await change(t, { x: form() }); await r.put({ y: { kind: 'text', data: { text: 'beside' } } }); await page.getByText('beside').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); });
  test('with a changed file, for good; not when the plugin starts again', async (t) => {
    const { r, page, shows } = await change(t, (x) => ({ x: x.file('form.json', form()) }));
    await r.stop(); await r.boot(r.app.port); await until('the page to be back', () => r.app.surfaces.view('demo').items.x.keys.x && r.app.follower && page.evaluate(() => fetch('health').then((h) => h.ok, () => false)), 15000);
    await r.put({ y: { kind: 'text', data: { text: 'beside' } } }); await page.getByText('beside').waitFor({ timeout: 15000 }); assert.equal(await at(page, 'Owner').inputValue(), 'Ada');
    r.file('form.json', form({ owner: { value: 'Ada L.' } })); await shows('Ada L.');
    r.file('form.json', form()); await shows('Kim');
  });
});

test('what is typed on during a send stays whole in its field', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada');
  let go; r.cc.hooks.prompt = () => new Promise((done) => { go = done; }); await page.send(); await until('the send to be on its way', () => go);
  await at(page, 'Owner').press('End'); await page.keyboard.type(' Lovelace'); go(); await sent(r);
  await page.getByText('Waiting for the next update').waitFor(); assert.equal(await at(page, 'Owner').inputValue(), 'Ada Lovelace');
  r.cc.hooks.prompt = null; await page.send(); await sent(r, 2); assert.equal(r.cc.prompts()[1], '"Owner" (x/owner): Ada Lovelace');
});

test('a refused send leaves every value queued and shown', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r); await at(page, 'Owner').fill('Ada');
  r.cc.hooks.prompt = () => 'refuse'; await page.send(); await page.getByRole('alert').waitFor();
  assert.equal(await at(page, 'Owner').inputValue(), 'Ada'); await page.getByRole('button', { name: '1 to send' }).waitFor();
});

test('what a field cannot show or offer is refused, with the field and what to send instead', async (t) => {
  const r = await rig(t); const why = async (f) => (await r.tool('update_surface', { items: { x: form({}, [{ id: 'f', label: 'F', ...f }]) } })).error ?? '';
  assert.match(await why({}), /Entry 1 of "fields" has no "type"/);
  assert.match(await why({ type: 'color' }), /The field "f" has the "type" "color"\. It can be "text", "number", "slider", "date", "pick", "yes-no"/);
  for (const k of ['min', 'max', 'value']) assert.match(await why({ type: 'slider', min: 0, max: 10, value: 4, [k]: undefined }), new RegExp(`slider without "${k}"`));
  assert.match(await why({ type: 'slider', min: 0, max: 10, value: 11 }), /"value" 11, outside its range from 0 up to 10/);
  assert.match(await why({ type: 'slider', min: 0, max: 1, value: 0.5 }), /cannot stand at: from 0 it goes in steps of 1/); assert.equal(await why({ type: 'slider', min: 0, max: 1, step: 0.1, value: 0.3 }), '');
  assert.match(await why({ type: 'number', min: 3, max: 3 }), /not below its "max"/); assert.match(await why({ type: 'number', value: '4' }), /needs a number as "value", not "4"/); assert.match(await why({ type: 'number', step: 0 }), /above 0 as "step"/);
  assert.match(await why({ type: 'date', value: '2026-02-30' }), /needs a date such as/); assert.match(await why({ type: 'date', max: '2026-03-01', value: '2026-03-02' }), /outside its range up to 2026-03-01/);
  assert.match(await why({ type: 'pick' }), /needs "options"/); assert.match(await why({ type: 'pick', options: ['A', 'A'] }), /same option twice/); assert.match(await why({ type: 'pick', options: ['A', 'B'], value: 'C' }), /"C", which is not among its options "A", "B"/);
  assert.match(await why({ type: 'yes-no', value: 'yes' }), /needs true or false/); assert.match(await why({ type: 'text', value: { a: 1 } }), /needs text/);
  assert.match(await why({ type: 'text', placeholder: 'x' }), /no field "placeholder".*It takes/);
});

test('a comment on a field goes out under its name; only the field that changed is marked', async (t) => {
  const r = await rig(t, { items: { x: form() } }); const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Comment on Seats' }).click(); await page.getByLabel('Your comment on Seats').fill('why so many?');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Seats" (x/seats): why so many?');
  await r.put({ x: form({ seats: { value: 10 } }) }); await until('the new value', async () => await at(page, 'Seats').inputValue() === '10');
  assert.deepEqual(await page.locator('main [data-mark]').evaluateAll((l) => l.map((x) => x.dataset.ref)), ['x/seats']);
});
