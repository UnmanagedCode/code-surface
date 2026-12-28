// Rule: a decision, pick or tick is never sent for content other than what was on screen when the user made it; typed text
// is never lost and goes out once, marked when what it is about has changed or gone.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { block, choice, plan, sent, settle, sleep, text, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const rows = (name, days = 1) => ({ kind: 'table', title: 'Cleanup', data: { tick: true, columns: [{ id: 'name', label: 'Action' }, { id: 'days', label: 'Days' }], rows: [{ id: 'a', name, days }, { id: 'b', name: 'Other', days: 2 }] } });
const without = (item) => { const v = structuredClone(item); v.data.rows.shift(); return v; };
const REMARK = `import { Part, useAddress, useDraft } from '@surface/kit';
const Remark = ({ label }) => { const ref = useAddress(); const [d, set] = useDraft('fields', ref); return <input aria-label={'Remark on ' + label} value={d?.value ?? ''} onChange={(e) => set(e.target.value ? { ref, label, value: e.target.value } : null)} />; };
export default ({ data }) => data.stops.map((s) => <Part key={s.id} id={s.id} label={s.name}>{s.name} {s.text}<Remark label={s.name} /></Part>);`;
const stops = (...list) => ({ kind: 'stops', data: { stops: list.map(([id, name, words]) => ({ id, name, text: words })) } });
const box = (words, label = 'Keep it') => ({ kind: 'html', data: { html: `<label><input type="checkbox" data-field="ok"> ${label}</label> ${words}` } });
const MARKED = ' [written about an earlier version of it]';

// input → how it is made, what it sends, and the item in each state. `tied`: it counts for the version it was made on only.
const INPUTS = {
  pick: { tied: true, sends: 'My answer to "Which store?" (x): Files', make: (p) => p.getByLabel('Files').click(),
    is: choice(), reworded: { ...choice(), data: { ...choice().data, detail: 'For good.' } }, renamed: { kind: 'choice', data: { ...choice().data, options: [{ id: 'sqlite', label: 'SQLite' }, { id: 'files', label: 'Delete all' }] } } },
  tick: { tied: true, sends: 'Ticked in "Cleanup" (x): Archive the logs', make: (p) => p.getByLabel('Tick Archive the logs').click(),
    is: rows('Archive the logs'), reworded: rows('Archive the logs', 9), renamed: rows('Delete the logs'), removed: without(rows('')) },
  'field in HTML': { sends: '"Keep it" (x/ok)*: yes', make: (p) => p.locator('[data-field=ok]').click(), is: box('one'), reworded: box('two'), renamed: box('one', 'Delete it') },
  'own words on a question': { sends: 'My answer to "Which store?" (x): (own answer) Redis', marked: `"Which store?" (x)${MARKED}: Redis`, make: (p) => p.getByLabel('Your own words on Which store?').fill('Redis'),
    is: choice(), reworded: choice('Which store?', ['Paper', 'Stone']), renamed: choice('Which cache?') },
  'text field': { sends: '"What worries you?" (x)*: speed', make: (p) => p.getByRole('textbox', { name: 'What worries you?', exact: true }).fill('speed'),
    is: { kind: 'comment', data: { prompt: 'What worries you?' } }, reworded: { kind: 'comment', data: { prompt: 'What worries you?', placeholder: 'About the delete' } }, renamed: { kind: 'comment', data: { prompt: 'What else?' } } },
  "field in an agent's component": { sends: '"Harbour" (x/a)*: wide', make: (p) => p.getByLabel('Remark on Harbour').fill('wide'), components: { Stops: REMARK },
    is: stops(['a', 'Harbour', 'old'], ['b', 'Hill', '']), reworded: stops(['a', 'Harbour', 'new'], ['b', 'Hill', '']), renamed: stops(['a', 'Airport', 'old'], ['b', 'Hill', '']), removed: stops(['b', 'Hill', '']) },
  comment: { sends: 'On "Archive the logs" (x/a)*: yes', make: async (p) => { await p.getByRole('button', { name: 'Comment on Archive the logs' }).click(); await p.keyboard.type('yes'); },
    is: rows('Archive the logs'), reworded: rows('Archive the logs', 9), renamed: rows('Delete the logs'), removed: without(rows('')) },
};
/** Each change: updates to send one after the other, and whether the element is then the same. */
const CHANGES = {
  none: () => [[], true], reworded: (i) => [[{ x: i.reworded }], false], renamed: (i) => [[{ x: i.renamed }], false], 'removed with its item': () => [[{ x: null }], false],
  removed: (i) => (i.removed ? [[{ x: i.removed }], false] : null), 'replaced and put back': (i) => [[{ x: i.renamed }, { x: i.is }], true], 'beside another item that changed': () => [[{ y: text('changed') }], true],
};
/** The page has drawn the last update once an item that came after it is there. */
let mark = 0;
const newest = async (page, r) => { const word = `mark ${++mark}`; await r.put({ zz: text(word) }); await page.getByText(word, { exact: true }).waitFor(); };

describe('what is entered, against what happens to its element', { concurrency: 6 }, () => {
  for (const [name, i] of Object.entries(INPUTS)) for (const [change, how] of Object.entries(CHANGES)) {
    if (!how(i)) continue;
    const [updates, same] = how(i);
    test(`${name}, ${change}: ${same ? 'goes out as it is' : i.tied ? 'is refused, and the rest can be sent' : 'goes out marked'}`, async (t) => {
      const r = await rig(t); await r.put({ x: i.is, y: text('beside') }, { components: i.components ?? {} });
      const page = await openPage(t, r); await newest(page, r); await i.make(page); await page.box.fill('and this');
      for (const u of updates) await r.put(u); await newest(page, r);
      const tray = page.getByRole('button', { name: '1 to send' }); await tray.click();
      assert.equal(await page.getByText('(changed or removed since)').count(), same ? 0 : 1, 'the user is told exactly when there is something to tell');
      await page.send();
      if (same || !i.tied) {
        await until('the message', () => r.cc.prompts().length);
        assert.equal(r.cc.prompts()[0], `and this\n\n${!same && i.marked ? i.marked : i.sends.replace('*', same ? '' : MARKED)}`);
        return;
      }
      await page.getByRole('alert').getByText('Nothing was sent').waitFor(); assert.deepEqual(r.cc.prompts(), []);
      assert.equal(await page.locator('main :checked').count(), 0, 'nothing is shown as picked that the user did not pick');
      if (updates[0].x) await page.getByRole('button', { name: 'Discard' }).waitFor();
      await page.getByRole('button', { name: 'Send without this' }).click();
      await until('the rest', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['and this']);
      await page.getByRole('alert').getByText('Not sent yet').waitFor(); // it has still not arrived
      await page.getByRole('button', { name: /^Remove:/ }).click();
      await tray.waitFor({ state: 'detached' }); await page.getByRole('alert').waitFor({ state: 'detached' });
    });
  }
});

test('of several ticked rows only those that changed or went are held back: the others go out, and one ticked again goes out as it reads now', async (t) => {
  const table = (...names) => ({ kind: 'table', title: 'Cleanup', data: { tick: true, columns: [{ id: 'name', label: 'Name' }], rows: names.map(([id, name]) => ({ id, name })) } });
  const r = await rig(t, { items: { x: table(['a', 'Archive the logs'], ['b', 'Zip the rest'], ['c', 'Tell the team']) } }); const page = await openPage(t, r);
  for (const n of ['Tell the team', 'Archive the logs', 'Zip the rest']) await page.getByLabel(`Tick ${n}`).click();
  await r.put({ x: table(['a', 'Delete the logs'], ['c', 'Tell the team']) }); await page.getByText('Delete the logs', { exact: true }).waitFor();
  assert.deepEqual([await page.getByLabel('Tick Delete the logs').isChecked(), await page.getByLabel('Tick Tell the team').isChecked()], [false, true]);
  await page.send(); const alert = page.getByRole('alert');
  assert.match(await alert.locator('p').innerText(), /“Archive the logs”, “Zip the rest” changed/); assert.doesNotMatch(await alert.locator('p').innerText(), /Tell the team/);
  await page.getByRole('button', { name: 'Send without these' }).click(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'Ticked in "Cleanup" (x): Tell the team');
  r.cc.end(); await page.send(); await alert.waitFor();
  await page.getByLabel('Tick Delete the logs').click(); await until('the row ticked again to be no longer named', async () => !(await alert.locator('li').allInnerTexts()).join().includes('Archive the logs'));
  await page.getByText('“Zip the rest” changed').getByRole('button', { name: 'Discard' }).click(); await alert.waitFor({ state: 'detached' });
  await page.send(); await until('the message', () => r.cc.prompts().length === 2); assert.equal(r.cc.prompts()[1], 'Ticked in "Cleanup" (x): Delete the logs');
});

test('a note on a pick keeps every keystroke when its question changes under it', async (t) => {
  const r = await rig(t, { items: { q: choice() } }); const page = await openPage(t, r);
  await page.getByLabel('Files').click(); const note = page.getByLabel('Your own words on Which store?'); await note.pressSequentially('only ');
  await r.put({ q: choice('Which store?', ['Files', 'Redis']) }); await page.getByLabel('Redis').waitFor(); await page.keyboard.type('for now');
  assert.equal(await note.inputValue(), 'only for now'); await page.getByText('This changed since you wrote about it').waitFor();
});

// Rule: a press acts on what was there when it began; if that has been replaced, it does nothing.
describe('a press on something that is replaced before it is let go does nothing; a change beside it does not matter', { concurrency: 6 }, () => {
  const center = async (l) => { const b = await l.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const HOW = {
    mouse: async (page, l, change) => { const { x, y } = await center(l); await page.mouse.move(x, y); await page.mouse.down(); await change(); await page.mouse.up(); },
    touch: async (page, l, change) => { const at = await center(l); const c = await page.context().newCDPSession(page); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await change(); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); },
    space: async (page, l, change) => { await l.focus(); await page.keyboard.down(' '); await change(); await page.keyboard.up(' '); },
  };
  const checked = (r, page) => page.locator('main :checked').count(); const count = (r) => r.cc.prompts().length;
  const present = (title) => (r) => r.cc.turn(() => r.cc.plan(block(sent({ x: plan(title) }))));
  const offer = (description) => async (r) => { await r.put(undefined, { components: { Note: 'export default () => <p>a note</p>;' } }); await r.tool('propose_save', { type: 'component', name: 'Note', description, example: {} }); };
  const put = (x) => (r) => r.put({ x });
  const WHAT = {
    tick: [put(rows('Copy')), put(rows('Original')), (p) => p.getByRole('checkbox').first(), checked],
    option: [put(choice()), put(choice('Which store?', ['SQLite', 'Delete'])), (p) => p.getByRole('radio').last(), checked],
    'label of an option': [put(choice()), put(choice('Which store?', ['SQLite', 'Delete'])), (p) => p.locator('.option strong').last(), checked, ['mouse', 'touch']],
    Approve: [present('Archive it'), present('DROP it'), (p) => p.getByRole('button', { name: 'Approve' }), count],
    Save: [offer('A note'), offer('Other words'), (p) => p.getByRole('button', { name: 'Save', exact: true }), async (r) => ((await r.tool('search_library', { name: 'Note' })).matches?.length ?? 0)],
  };
  for (const [what, [before, after, at, made, hows = Object.keys(HOW)]] of Object.entries(WHAT)) for (const how of hows) test(`${what}, by ${how}`, async (t) => {
    for (const replaced of [true, false]) {
      const r = await rig(t, { offers: true }); await before(r); await settle();
      const context = await (await browser()).newContext({ viewport: { width: 1100, height: 800 }, hasTouch: true }); t.after(() => context.close());
      const page = await openPage(t, r, { context }); await at(page).waitFor(); await newest(page, r); const was = r.cc.prompts().length;
      await HOW[how](page, at(page), async () => { if (replaced) { await after(r); await settle(); } await newest(page, r); });
      if (replaced) { await sleep(300); assert.equal(await made(r, page), was, 'nothing was made'); } else await until('it to be made', async () => await made(r, page) > was);
    }
  });
});

// Rule: an answered question shows what was picked, as the card of an AskUserQuestion does.
test('an answered choice keeps the picked options marked, also after a reload, and takes no other pick', async (t) => {
  const r = await rig(t, { items: { one: choice(), many: { kind: 'choice', data: { prompt: 'Which tests?', multi: true, options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }, { id: 'n', label: 'None' }] } } } });
  const page = await openPage(t, r);
  await page.getByRole('radio', { name: 'SQLite' }).click(); await page.getByRole('checkbox', { name: 'Unit' }).click(); await page.getByRole('checkbox', { name: 'End to end' }).click();
  await page.send(); await page.getByText('Unit, End to end').waitFor();
  for (const load of [false, true]) {
    if (load) await page.reload();
    await page.getByText('Unit, End to end').waitFor();
    assert.deepEqual(await page.locator('.choice input').evaluateAll((all) => all.map((e) => [e.checked, e.disabled])), [[true, true], [false, true], [true, true], [true, true], [false, true]]);
  }
});

// Rule: the server refuses a decision from a page that is behind, and what was written stays.
test('Approve on a plan that was replaced while its page could not follow approves nothing', async (t) => {
  const r = await rig(t); await r.cc.turn(() => r.cc.plan(block(sent({ p: plan('Archive the database') })))); await settle();
  const page = await openPage(t, r); await page.getByText('Archive the database', { exact: true }).waitFor(); await page.box.fill('careful');
  await page.evaluate(() => { const real = window.fetch; window.fetch = async (u, o) => { if (String(u).endsWith('submit')) await new Promise((go) => { window.go = go; }); return real(u, o); }; });
  await page.getByRole('button', { name: /^Approve/ }).click(); await r.put({ p: plan('DROP the database') }); await page.evaluate(() => window.go());
  await page.getByRole('alert').getByText('Nothing was sent').waitFor();
  assert.deepEqual(r.cc.acts(), []); assert.equal(await page.box.inputValue(), 'careful');
});

test('a change beside what was ticked, answered or typed asks nothing of the user', async (t) => {
  const both = (words) => ({ kind: 'page', data: { parts: [{ id: 'w', kind: 'text', data: { text: words } }, { id: 'r', ...rows('Copy') }, { id: 'f', kind: 'comment', data: { prompt: 'Why?' } }] } });
  const r = await rig(t, { items: { x: both('one') } }); const page = await openPage(t, r);
  await page.getByLabel('Tick Copy').click(); await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('because');
  const next = both('two'); next.data.parts[1].data.rows.push({ id: 'c', name: 'Third' });
  await r.put({ x: next }); await page.getByText('two', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Discard' }).count(), 0);
  await page.send(); await until('the message', () => r.cc.prompts().length === 1);
  assert.ok(!r.cc.prompts()[0].includes('['), r.cc.prompts()[0]);
});

// Rule: what was entered on an entry belongs to that entry: another one that changes makes it no older. A value of `useValues` that still shows is said to be unsent, whatever changed.
describe('what is entered on one entry of a list', { concurrency: 4 }, () => {
  const LANES = `import { Part, useAddress, useValues } from '@surface/kit';
const Lane = ({ c }) => { const at = useAddress(); const { valueOf, enter } = useValues(); return <select aria-label={'Lane of ' + c.name} value={valueOf(at, c.lane)} onChange={(e) => enter(at, c.name, e.target.value, c.lane)}><option>To do</option><option>Done</option></select>; };
export default ({ data }) => data.cards.map((c) => <Part key={c.id} id={c.id} label={c.name} data-testid={c.id}>{c.name} {c.text}<Lane c={c} /></Part>);`;
  const cards = (a, b) => ({ kind: 'lanes', data: { cards: [{ id: 'a', name: 'Login', text: a, lane: 'To do' }, { id: 'b', name: 'Search', text: b, lane: 'To do' }] } });
  const begin = async (t) => {
    const r = await rig(t); await r.put({ x: cards('one', 'one') }, { components: { Lanes: LANES } }); const page = await openPage(t, r);
    const card = page.getByTestId('a'); const pill = card.getByText('Not sent yet'); const lane = page.getByLabel('Lane of Login'); await lane.selectOption('Done'); await pill.waitFor();
    const comment = async () => { await page.getByRole('button', { name: 'Comment on Login' }).click(); await page.keyboard.type('first'); };
    return { r, page, card, pill, lane, comment };
  };
  test('stays as it is when only another entry changes: the pill stays, nothing is called outdated, and it goes out unmarked', async (t) => {
    const { r, page, card, pill, comment } = await begin(t); await comment();
    await r.put({ x: cards('one', 'two') }); await page.getByText('Search two').waitFor();
    assert.deepEqual([await pill.count(), await card.getByText('This changed since').count()], [1, 0]);
    await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Login" (x/a): first\n\n"Login" (x/a): Done');
  });
  test('is outdated when that entry changes; its value still shows, and is still said to be unsent', async (t) => {
    const { r, page, card, pill, lane, comment } = await begin(t); await comment();
    await r.put({ x: cards('two', 'one') }); await page.getByText('Login two').waitFor(); await card.getByText('This changed since').waitFor();
    assert.deepEqual([await lane.inputValue(), await pill.count()], ['Done', 1]);
    await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], `On "Login" (x/a)${MARKED}: first\n\n"Login" (x/a)${MARKED}: Done`);
  });
  const waiting = (page) => page.getByRole('button', { name: /^1 waiting on you/ });
  test('says that a value is unsent also when the entry changed and waits on the user, who still sees the count', async (t) => {
    const { r, page, card, pill, lane } = await begin(t); await r.put({ x: { ...cards('two', 'one'), needs_you: ['a'] } }); await page.getByText('Login two').waitFor();
    assert.deepEqual([await lane.inputValue(), await pill.count(), await waiting(page).count()], ['Done', 1, 1]);
    await page.send(); await card.getByText('Waiting on you').waitFor(); // it was entered before the conductor asked
  });
  test('does not hide that the item was asked about since', async (t) => {
    const { r, page, pill } = await begin(t); await r.put({ x: { ...cards('one', 'two'), needs_you: true } }); await page.getByText('Search two').waitFor();
    assert.deepEqual([await pill.count(), await waiting(page).count()], [1, 1]);
    await page.send(); await until('the message', () => r.cc.prompts().length); await pill.waitFor({ state: 'detached' }); assert.deepEqual([r.view().needs, await waiting(page).count()], [['x'], 1]);
  });
  for (const asks of [true, false]) test(`is said nowhere on the page once its entry is gone, only in the queue${asks ? ', and hides no question' : ''}`, async (t) => {
    const { r } = await begin(t); const framed = LANES.replace('Part, useAddress', 'Card, Part, useAddress').replace('=> data.cards.map(', '=> <Card>{data.cards.map(').replace(/;$/, '}</Card>;');
    await r.put({ x: cards('one', 'one') }, { components: { Lanes: framed } }); const page = await openPage(t, r); await page.getByLabel('Lane of Login').selectOption('Done'); await page.getByText('Not sent yet').first().waitFor();
    const left = cards('one', 'two'); left.data.cards.shift(); await r.put({ x: { ...left, ...(asks ? { needs_you: true } : {}) } }); await page.getByText('Search two').waitFor();
    assert.deepEqual([await page.getByText('Not sent yet').count(), await page.locator('main').getByText('Waiting on you').count(), await waiting(page).count()], asks ? [0, 1, 1] : [0, 0, 0]);
    await page.getByRole('button', { name: '1 to send' }).waitFor();
  });
  test('a tick is not shown as made under a question that changed, and is refused', async (t) => {
    const Ask = `import { Part, useAddress, useDraft } from '@surface/kit';
const Row = ({ r }) => { const at = useAddress(); const [on, set] = useDraft('ticks', at); return <input type="checkbox" aria-label={r.name} checked={!!on} onChange={() => set(on ? null : { ref: at, label: r.name })} />; };
export default ({ data }) => <>{data.prompt}{data.rows.map((r) => <Part key={r.id} id={r.id} label={r.name}><Row r={r} /></Part>)}</>;`;
    const ask = (prompt) => ({ kind: 'ask', data: { prompt, rows: [{ id: 'logs', name: 'Logs' }] } });
    const r = await rig(t); await r.put({ x: ask('KEEP?') }, { components: { Ask } }); const page = await openPage(t, r); const tick = page.getByLabel('Logs', { exact: true }); await tick.check();
    await r.put({ x: ask('DELETE?') }); await page.getByText('DELETE?').waitFor(); assert.equal(await tick.isChecked(), false);
    await page.send(); await page.getByRole('alert').getByText('Nothing was sent').waitFor(); assert.deepEqual(r.cc.prompts(), []);
  });
});

// Rule: "Not sent yet" stands only where what was entered is on the page; else the page says what it would say without it.
describe('an entered value whose input is no longer drawn leaves the item to say that it changed or waits', { concurrency: 4 }, () => {
  const OLD = 'one\ntwo\nthree\n'; const diff = (more) => ({ kind: 'code-diff', title: 'It', data: { name: 'a.txt', old: OLD, new: OLD + more } });
  const html = (id) => ({ kind: 'html', title: 'It', data: { html: `<label>Size <input data-field="${id}"></label>` } });
  const GONE = {
    'a line of code': [diff('four\nfive\n'), async (p) => { await p.getByRole('button', { name: 'Comment on a.txt, line 5: five' }).click(); await p.keyboard.type('why'); }, diff('four\n')],
    'a field in HTML': [html('size'), (p) => p.locator('[data-field=size]').fill('9'), html('other')],
    'a text field, by a text': [{ kind: 'comment', title: 'It', data: { prompt: 'Why?' } }, (p) => p.getByRole('textbox', { name: 'Why?', exact: true }).fill('because'), { ...text('something else'), title: 'It' }],
    'a question, by a text': [{ ...choice(), title: 'It' }, (p) => p.getByLabel('Your own words on Which store?').fill('Redis'), { ...text('something else'), title: 'It' }],
  };
  for (const [what, [before, make, after]] of Object.entries(GONE)) for (const [says, more] of [['Changed', {}], ['Waiting on you', { needs_you: true }]]) test(`${what}: ${says}`, async (t) => {
    const r = await rig(t); await r.put({ x: before }); const page = await openPage(t, r); const pill = page.locator('.item[data-ref=x] .mark').first(); const is = (words) => until(words, async () => await pill.count() && await pill.innerText() === words);
    await make(page); await is('Not sent yet'); await r.put({ x: { ...after, ...more } }); await is(says); await page.getByRole('button', { name: '1 to send' }).waitFor();
    if (!more.needs_you) { await r.put({ x: before }); await is('Not sent yet'); }
  });
});

test('own words on a question stay its answer when the part around it is edited, and nothing calls them outdated', async (t) => {
  const inside = (intro) => ({ kind: 'page', data: { parts: [{ id: 'p', kind: 'compare', data: { intro, options: [{ id: 'a', title: 'A' }], parts: [{ id: 'q', ...choice() }] } }] } });
  const r = await rig(t, { items: { x: inside('One.') } }); const page = await openPage(t, r); await page.getByLabel('Files', { exact: true }).click(); await page.getByLabel('Your own words on Which store?').fill('Redis');
  await r.put({ x: inside('Two.') }); await page.getByText('Two.').waitFor(); assert.equal(await page.getByText('This changed since').count(), 0);
  await page.send(); await page.getByText('You answered:').waitFor(); assert.equal(r.cc.prompts()[0], 'My answer to "Which store?" (x/p/q): Files. Note: Redis'); assert.equal(r.said('x/p/q'), 'Files (Redis)');
});

// Rule: what was entered answers what the conductor asked, whether its input is open or not.
describe('an answer that is no longer drawn still answers: nothing waits, and sending it settles the ask', { concurrency: 3 }, () => {
  const FIELD = `const Name = () => { const ref = useAddress() + '/name'; const [d, set] = useDraft('fields', ref); return <input aria-label="Name" value={d?.value ?? ''} onChange={(e) => set(e.target.value ? { label: 'Name', value: e.target.value } : null)} />; };`;
  const HIDES = {
    'a dialog that is closed': [`import { Card, useAddress, useDraft } from '@surface/kit';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@surface/components/Dialog';
${FIELD}
export default ({ title }) => <Card title={title}><Dialog><DialogTrigger>Edit</DialogTrigger><DialogContent><DialogTitle>Who</DialogTitle><Name /></DialogContent></Dialog></Card>;`,
    (p) => p.getByRole('button', { name: 'Edit', exact: true }).click(), (p) => p.keyboard.press('Escape')],
    'a tab that is left': [`import { Card, useAddress, useDraft } from '@surface/kit';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@surface/ui';
${FIELD}
export default ({ title }) => <Card title={title}><Tabs defaultValue="b"><TabsList><TabsTrigger value="a">First</TabsTrigger><TabsTrigger value="b">Second</TabsTrigger></TabsList><TabsContent value="a"><Name /></TabsContent><TabsContent value="b">Other</TabsContent></Tabs></Card>;`,
    (p) => p.getByRole('tab', { name: 'First' }).click(), (p) => p.getByRole('tab', { name: 'Second' }).click()],
  };
  const waits = (page) => page.locator('.mark[data-is=waiting], .count[data-is=waiting]').count(); /* the pill and the count */ const field = (page) => page.getByLabel('Name', { exact: true });
  for (const [what, [Own, open, close]] of Object.entries(HIDES)) test(what, async (t) => {
    const r = await rig(t); assert.deepEqual((await r.put({ x: { kind: 'own', title: 'Who does it', needs_you: true } }, { components: { Own } })).problems, []); const page = await openPage(t, r); await until('it to wait', async () => await waits(page) === 2);
    await open(page); await field(page).fill('Ada'); await until('it to wait no more', async () => await waits(page) === 0); assert.equal(await page.getByText('Not sent yet').count(), 1);
    await close(page); await field(page).waitFor({ state: 'detached' }); assert.deepEqual([await waits(page), await page.getByText('Not sent yet').count()], [0, 0]); await page.getByRole('button', { name: '1 to send' }).waitFor();
    await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], '"Name" (x/name): Ada'); await until('nothing to wait', () => !r.view().needs.length); // recorded once cc confirms
  });
  test('a comment made with Point on words', async (t) => {
    const r = await rig(t, { items: { x: { ...text('some words here'), needs_you: true } } }); const page = await openPage(t, r); await until('it to wait', async () => await waits(page) === 2);
    await page.getByRole('button', { name: 'Point' }).click(); await page.getByText('some words here').click(); await page.getByLabel('Your comment', { exact: true }).fill('why?'); await page.getByRole('button', { name: 'Add', exact: true }).click();
    await until('it to wait no more', async () => await waits(page) === 0); await page.send(); await until('nothing to wait', () => r.cc.prompts().length && !r.view().needs.length);
  });
});

// Rule: a component may do what it likes with the data it is given; what other parts get stays.
test('a component that sorts or extends what it was given works like any other', async (t) => {
  const Rank = `export default ({ data }) => { data.title = 'changed'; return <ul>{data.rows.sort((a, b) => b.score - a.score).map((r) => <li key={r.id}>{r.name}</li>)}</ul>; };`;
  const data = { rows: [{ id: 'low', name: 'Low', score: 1 }, { id: 'high', name: 'High', score: 9 }] };
  const r = await rig(t); await r.put({ one: { kind: 'rank', data }, raw: { kind: 'raw', data } }, { components: { Rank, Raw: 'export default ({ data }) => <pre>{data.rows.map((r) => r.id).join()} {data.title}</pre>;' } });
  const page = await openPage(t, r); await page.locator('li').first().waitFor();
  assert.equal((await page.locator('pre').innerText()).trim(), 'low,high'); assert.equal(await page.locator('li').first().innerText(), 'High');
});
