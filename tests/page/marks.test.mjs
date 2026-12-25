// Rule: what waits on the user and what changed since they last looked is marked where it is, counted in the strip, and reached
// with a tap. The marks end by themselves, move nothing, and an agent's own component has them only if it asks.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { block, choice, plan, settle, sleep, text, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
/** A little longer than a change must be on screen to count as seen. */
const LOOK = 1700;
const filler = (n = 30) => text(Array(n).fill('A line that stays.').join('\n\n'));
const item = (page, name) => page.locator(`.item[data-ref="${name}"]`);
const pill = async (page, name) => (await item(page, name).locator('> .mark').allInnerTexts()).join();
const pillIs = (page, name, words) => until(`${name} to read “${words}”`, async () => await pill(page, name) === words);
const count = async (page, is) => Number((await page.locator(`.count[data-is=${is}]`).allInnerTexts()).join().match(/\d+/)?.[0] ?? 0);
const countIs = (page, is, n) => until(`${n} ${is}`, async () => await count(page, is) === n);
const jump = (page, is) => page.locator(`.count[data-is=${is}]`).click();
/** Moves the pointer, as a user does who is there. */
const act = async (page) => { await page.mouse.move(100, 300); await page.mouse.move(110, 306); };
const look = async (page) => { await act(page); await sleep(LOOK); };
/** The texts beside which a bar is drawn. */
const bars = (page) => page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => { const s = getComputedStyle(e, '::before'); return s.content.includes('Changed') && s.display !== 'none' && s.width === '3px'; })
  .map((e) => (e.matches('td') ? e.parentElement : e).innerText.replace(/\s+/g, ' ').trim()));
const hide = (page, hidden) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
const contextOf = async (t, size, more = {}) => { const c = await (await browser()).newContext({ viewport: size, reducedMotion: 'reduce', ...more }); t.after(() => c.close()); return c; };
/** A page that has seen `items`, then closed: `back()` opens it again in the same browser. */
async function visited(t, size, items, more = {}) {
  const r = await rig(t, { items }); if (more.components) await r.put(more.items, { components: more.components });
  const context = await contextOf(t, size); const first = await openPage(t, r, { context }); await item(first, Object.keys({ ...items, ...more.items })[0]).waitFor({ state: 'attached' }); await settle();
  assert.deepEqual([await first.locator('.mark:not([data-is=waiting])').count(), await count(first, 'changed'), (await bars(first)).length], [0, 0, 0], 'a first visit marks nothing as changed');
  await first.close();
  return { r, context, back: async () => { const page = await openPage(t, r, { context }); await settle(); return page; } };
}
/** Draws the marks of its own state, and nothing ready-made. */
const TILES = `import { Attention, Card, Mark, Md, Part, useAttention, useMark } from '@surface/kit';
function Tile({ x }) { const is = useMark(); return <span data-testid={x.id}>{x.name}: {String(is)}</span>; }
export default function Tiles({ data }) { const { waiting, changed, jump } = useAttention();
  return <div><button onClick={() => jump(waiting)}>waiting {waiting.join()}</button> <button onClick={() => jump(changed)}>changed {changed.join()}</button>
    {data.tiles.map((x) => <Part key={x.id} id={x.id} label={x.name} mark={false} className="h-[70vh]"><Tile x={x} /><Md text={x.text} /></Part>)}</div>; }`;
const tiles = (...names) => ({ kind: 'tiles', data: { tiles: names.map((name) => ({ id: name.split(' ')[0], name, text: `About ${name}.\n\nThe same for all.` })) } });

describe('marks', { concurrency: 2 }, () => { for (const size of SIZES) describe(`at ${size.width} px`, { concurrency: 6 }, () => {
  // Pins: what waits is counted wherever it is, and each tap shows the next, free of the docked rows, and then the first again.
  test('a question, a plan and a marked item are counted, and the taps reach each in turn', async (t) => {
    const r = await rig(t, { items: { f1: filler(), q: choice(), f2: filler(), n: { kind: 'comment', needs_you: true, data: { prompt: 'Why?' } }, f3: filler() } });
    await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await countIs(page, 'waiting', 3); assert.equal(await page.locator('.count').getAttribute('aria-label'), '3 waiting on you. Go to the next');
    const reached = [];
    for (let i = 0; i < 4; i++) {
      await jump(page, 'waiting');
      reached.push(await page.evaluate(() => { const e = document.activeElement; const b = e.getBoundingClientRect(); const m = document.querySelector('main').getBoundingClientRect(); return `${e.dataset.ref} ${b.top >= m.top && b.top < m.bottom ? 'in view' : `at ${b.top}`}`; }));
    }
    assert.deepEqual(reached, ['q in view', 'n in view', 'p in view', 'q in view']);
  });

  // Pins: a pick is no answer until it is sent; a new version of the question waits again.
  test('a question goes from waiting to not sent yet to no mark, and a new one waits again', async (t) => {
    const r = await rig(t, { items: { q: choice() } }); const page = await openPage(t, r, { context: await contextOf(t, size) }); await pillIs(page, 'q', 'Waiting on you');
    await page.getByLabel('Files', { exact: true }).click(); await pillIs(page, 'q', 'Not sent yet'); assert.equal(await count(page, 'waiting'), 0);
    r.cc.hooks.prompt = () => 'refuse'; await page.send(); await page.getByRole('alert').waitFor(); assert.equal(await pill(page, 'q'), 'Not sent yet', 'a refused send leaves it unsent');
    r.cc.hooks.prompt = null; await page.send(); await page.getByText('You answered').waitFor(); await pillIs(page, 'q', '');
    await r.put({ q: choice('Which queue?') }); await pillIs(page, 'q', 'Waiting on you'); assert.equal(await count(page, 'waiting'), 1);
    await page.getByLabel('Files', { exact: true }).click(); await page.send(); await page.getByText('You answered').waitFor(); await pillIs(page, 'q', ''); assert.equal(await count(page, 'changed'), 0, 'what was answered was seen');
  });

  // Pins: a pick on an earlier version is no pick; notes on a plan do not decide it, and a decision that did not arrive leaves it waiting.
  test('an old pick does not count as entered, and a plan waits until it is decided', async (t) => {
    const r = await rig(t, { items: { q: choice() } }); await r.cc.turn(() => r.cc.plan(block({ items: { p: plan() } }))); await settle();
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.getByLabel('Files', { exact: true }).click(); await pillIs(page, 'q', 'Not sent yet');
    await r.put({ q: choice('Which store?', ['SQLite', 'Paper']) }); await pillIs(page, 'q', 'Waiting on you'); await page.getByRole('button', { name: 'Discard' }).click();
    await item(page, 'p').locator('.step .comment-btn').first().click(); await page.getByLabel('Your comment on Step one').fill('why?'); assert.equal(await pill(page, 'p'), 'Waiting on you');
    r.cc.hooks.prompt = () => 'refuse'; await page.getByRole('button', { name: /^Approve/ }).click(); await page.getByRole('alert').waitFor(); assert.equal(await pill(page, 'p'), 'Waiting on you');
    r.cc.hooks.prompt = null; await page.getByRole('button', { name: /^Approve/ }).click(); await pillIs(page, 'p', '');
  });

  // Pins: the mark of the conductor ends for everyone when something about it was sent, and only then.
  test('needs_you on an item, on an entry and on an own component ends with a message about it, also after a reload and in another browser', async (t) => {
    const Own = `import { Card, useAddress, useDraft } from '@surface/kit';\nexport default () => { const [, enter, send] = useDraft('fields', useAddress()); return <Card title="Own"><button onClick={() => { enter({ label: 'Own', value: 'Yes' }); send(); }}>Yes</button></Card>; };`;
    const its = { n: { kind: 'comment', title: 'Look', needs_you: true, data: { prompt: 'Why?' } }, i: { kind: 'idea', needs_you: ['missing'], data: { pitch: 'A pitch.', parts: [{ id: 'missing', kind: 'comment', data: { prompt: 'What is missing?' } }] } }, o: { kind: 'own', needs_you: true } };
    const r = await rig(t); await r.put(its, { components: { Own } }); const page = await openPage(t, r, { context: await contextOf(t, size) }); await countIs(page, 'waiting', 3);
    const own = page.locator('.item[data-ref=o] .mark'); const entry = page.locator('[data-ref="i/missing"] > .mark'); assert.deepEqual([await own.innerText(), await entry.innerText(), await pill(page, 'i')], ['Waiting on you', 'Waiting on you', '']);
    await page.box.fill('about something else'); await page.send(); await until('it to go', async () => !(await page.box.inputValue())); await settle(); assert.equal(await count(page, 'waiting'), 3);
    await page.getByRole('button', { name: 'Yes', exact: true }).click(); await countIs(page, 'waiting', 2);
    await page.getByRole('textbox', { name: 'What is missing?', exact: true }).fill('A price'); await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('Because'); await until('both to be entered', async () => await entry.innerText() === 'Not sent yet' && await pill(page, 'n') === 'Not sent yet');
    await page.send(); await until('all to be answered', async () => !(await page.locator('.mark, .count').count()));
    await page.reload(); await page.box.waitFor(); await settle(); assert.equal(await page.locator('.mark, .count').count(), 0);
    const other = await openPage(t, r, { context: await contextOf(t, size) }); await settle(); assert.equal(await other.locator('.mark, .count').count(), 0);
    await r.put({ n: its.n }); await pillIs(page, 'n', 'Waiting on you'); await pillIs(other, 'n', 'Waiting on you');
  });

  // Pins: changes add up against the last visit, and content that was put back is no change.
  test('what changed in two updates while the page was closed is marked; what was put back is not', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one'), b: text('two'), c: text('three') });
    await r.put({ a: text('one, changed'), b: text('two, changed') }); await r.put({ b: text('two'), d: text('four') });
    const page = await back(); assert.deepEqual([await pill(page, 'a'), await pill(page, 'b'), await pill(page, 'c'), await pill(page, 'd'), await count(page, 'changed')], ['Changed', '', '', 'New', 2]);
    assert.deepEqual(await bars(page), ['one, changed'], 'nothing new inside of something new');
  });

  // Pins: seen is what was on screen for a moment while the user did something. A page left open sees nothing, and nor does a covered place.
  test('an untouched page has seen nothing; then what is on screen is seen, and what is below or covered is not', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one'), f: filler(), z: text('last') });
    await r.put({ a: text('one, changed'), z: text('last, changed') }); const page = await back(); await sleep(LOOK); assert.equal(await count(page, 'changed'), 2);
    await page.evaluate(() => { const d = document.createElement('dialog'); d.style = 'width:100vw;height:100vh;max-width:none;max-height:none'; document.body.append(d); d.showModal(); }); await look(page); assert.equal(await count(page, 'changed'), 2, 'covered');
    await page.evaluate(() => document.querySelector('body > dialog').remove()); await act(page); await countIs(page, 'changed', 1); assert.equal(await pill(page, 'a'), 'Changed', 'its mark stays for the reader');
    // Its first line is behind the bar's upper edge, so it is not in view yet.
    await page.locator('main').evaluate((m) => { const z = m.querySelector('[data-ref=z]').getBoundingClientRect(); m.scrollTop += z.top - m.getBoundingClientRect().bottom + 6; }); await look(page); assert.equal(await count(page, 'changed'), 1);
    await jump(page, 'changed'); await act(page); await countIs(page, 'changed', 0);
  });

  // Pins: the session beside the surface covers what is under it.
  test('behind the session dialog nothing is seen', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one') }); await r.put({ a: text('one, changed') }); const page = await back(); await page.route('**/?focus=*', (x) => x.fulfill({ body: '' }));
    await page.setViewportSize({ width: Math.min(size.width, 700), height: 800 }); await page.getByRole('button', { name: 'Session' }).click(); await page.locator('.dialog').waitFor(); await look(page); assert.equal(await count(page, 'changed'), 1);
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await act(page); await countIs(page, 'changed', 0);
  });

  // Pins: a mark that was seen ends with the next update, the next send, a reload or when the page is hidden, and stays gone; one that was not seen stays.
  for (const [how, end] of Object.entries({ reload: async (page) => { await page.reload(); await page.box.waitFor(); }, 'an update': (_, r) => r.put({ other: text('new here') }), 'a send': async (page) => { await page.box.fill('hello'); await page.send(); }, 'a hidden page': async (page) => { await hide(page, true); await hide(page, false); } }))
    test(`a seen mark ends with ${how}, and an unseen one stays`, async (t) => {
      const { r, back } = await visited(t, size, { a: text('one'), f: filler(), z: text('last') }); await r.put({ a: text('one, changed'), z: text('last, changed') });
      const page = await back(); await act(page); await countIs(page, 'changed', 1); assert.equal(await pill(page, 'a'), 'Changed'); await end(page, r); await pillIs(page, 'a', ''); assert.equal(await pill(page, 'z'), 'Changed');
      await page.reload(); await page.box.waitFor(); await settle(); assert.deepEqual([await pill(page, 'a'), await pill(page, 'z')], ['', 'Changed']);
    });

  // Pins: the bar is beside the smallest thing that changed, and nowhere else.
  test('one paragraph, list entry, step, option, section and row have a bar, and nothing else has', async (t) => {
    const page_ = (n) => { const x = (s) => (n ? `${s} now` : s); const row = (id, name) => ({ id, name, days: 1 }); return {
      md: text(`Intro.\n\n${x('Second')}.\n\n- one\n- ${x('two')}\n  - in two\n\n\`\`\`\n${x('code')}\n\`\`\``),
      p: { kind: 'plan', data: { summary: 'Same.', items: [{ id: 'a', title: 'First', text: 'Same.' }, { id: 'b', title: 'Middle', text: x('Text') }, { id: 'c', title: 'Long', text: `Same.\n\n${x('Part')}` }] } },
      c: { kind: 'compare', data: { options: [{ id: 'a', title: 'Left' }, { id: 'b', title: x('Right') }] } }, q: { kind: 'choice', data: { prompt: 'Which?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: x('No') }] } },
      i: { kind: 'idea', data: { pitch: 'Same.', sections: [{ id: 'who', title: 'Who', text: 'Same.' }, { id: 'cost', title: 'Cost', text: 'Two days.', status: n ? 'settled' : 'open' }] } },
      t: { kind: 'table', data: { columns: [{ id: 'name', label: 'Name' }, { id: 'days', label: 'Days' }], rows: [row('a', 'Same'), row('b', x('Row')), ...(n ? [row('c', 'Added')] : [])] } } }; };
    const { r, back } = await visited(t, size, page_(false)); await r.put(page_(true)); const page = await back();
    assert.deepEqual((await bars(page)).map((b) => b.replace(/ (Unverified|Settled)/, '')), ['Second now.', 'two now in two', 'code now', 'Middle Text now', 'Part now', 'Right now', 'No now', 'Cost Two days.', 'Row now 1', 'Added 1']);
    for (const n of ['md', 'c', 'i', 't']) assert.equal(await pill(page, n), 'Changed', n);
    const inside = await page.evaluate(() => [...document.querySelectorAll('.bar:not(tr), .fresh')].filter((e) => getComputedStyle(e, '::before').display !== 'none').every((e) => { const card = e.closest('section').getBoundingClientRect(); return e.getBoundingClientRect().left + parseFloat(getComputedStyle(e, '::before').left) >= card.left; })); assert.ok(inside, 'every bar is inside its card');
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
  });

  // Pins: a way of writing the same is no change, nor is a mark of the conductor.
  test('white space, another order of keys and needs_you alone mark nothing', async (t) => {
    const { r, back } = await visited(t, size, { a: text('One line\nand two.'), t: { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 1 }] } }, n: text('Same') });
    await r.put({ a: text('One  line and two. '), t: { kind: 'table', data: { rows: [{ n: 1, id: 'a' }], columns: [{ label: 'N', id: 'n' }] } }, n: { ...text('Same'), needs_you: true } }); const page = await back();
    assert.deepEqual([await pill(page, 'a'), await pill(page, 't'), await pill(page, 'n'), await count(page, 'changed')], ['', '', 'Waiting on you', 0]);
  });

  // Pins: what changes without the conductor sending it calls nobody.
  test('a changed file and a new version of a component have the pill and are not counted', async (t) => {
    const Own = (word) => `import { Card } from '@surface/kit';\nexport default () => <Card title="Own"><p>${word}</p></Card>;`; const r = await rig(t);
    await r.put({ w: r.file('w.json', text('from a file')), o: { kind: 'own' } }, { components: { Own: Own('one') } });
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.getByText('from a file').waitFor(); await settle();
    r.file('w.json', text('another')); await pillIs(page, 'w', 'Changed'); await r.put(undefined, { components: { Own: Own('two') } }); await page.getByText('two', { exact: true }).waitFor();
    assert.deepEqual([await page.locator('.item[data-ref=o] .mark').innerText(), await count(page, 'changed')], ['Changed', 0]);
  });

  // Pins: marks are out of the flow, and what the user is doing goes on.
  test('marks that come and go move nothing, and the focus and the text stay', async (t) => {
    const its = { a: text('one'), q: choice(), n: { kind: 'comment', data: { prompt: 'Why?' } }, t: { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'x' }] } }, f: filler() };
    const r = await rig(t, { items: its }); const page = await openPage(t, r, { context: await contextOf(t, size) }); const field = page.getByRole('textbox', { name: 'Why?', exact: true });
    await field.focus(); await page.keyboard.type('half a sen'); await page.locator('main').evaluate((m) => { m.scrollTop = 40; });
    const boxes = () => page.evaluate(() => [document.querySelector('main').scrollTop, ...[...document.querySelectorAll('main [data-ref], main p, main td, main input, main textarea')].map((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(); })]);
    const before = await boxes(); await r.put({ a: text('two'), t: { ...its.t, data: { ...its.t.data, rows: [{ id: 'a', n: 'y' }] } }, n: { ...its.n, needs_you: true } }); await pillIs(page, 'a', 'Changed');
    assert.deepEqual(await boxes(), before); await page.keyboard.type('tence'); assert.equal(await field.inputValue(), 'half a sentence');
    await page.getByLabel('Files', { exact: true }).click(); await pillIs(page, 'q', 'Not sent yet'); await page.getByLabel('Files', { exact: true }).click(); await pillIs(page, 'q', 'Waiting on you'); assert.deepEqual((await boxes()).slice(1), before.slice(1));
  });

  // Pins: an agent can draw all of it itself, and has nothing ready-made then, nor without asking.
  test('an own component draws its own marks from the hooks; mark={false}, and one that asks for nothing, have none', async (t) => {
    const Plain = "import { Md } from '@surface/kit';\nexport default ({ data }) => <div><p>{data.t}</p><Md text={data.t} /></div>;";
    const { r, back } = await visited(t, size, {}, { items: { x: tiles('one', 'two', 'three'), y: { kind: 'plain', data: { t: 'a\n\nb' } } }, components: { Tiles: TILES, Plain } });
    await r.put({ x: { ...tiles('one', 'two changed', 'three', 'four'), needs_you: ['three'] }, y: { kind: 'plain', needs_you: true, data: { t: 'a\n\nb now' } } }); const page = await back();
    assert.deepEqual(await Promise.all(['one', 'two', 'three', 'four'].map((id) => page.getByTestId(id).innerText())), ['one: null', 'two changed: changed', 'three: waiting', 'four: new']);
    assert.deepEqual([await page.locator('main .mark').count(), await bars(page), await page.locator('main .waits, main .ring-warning').count()], [0, [], 0]);
    await page.getByRole('button', { name: /^waiting/ }).click(); assert.equal(await page.evaluate(() => document.activeElement.dataset.ref), 'x/three'); assert.equal(await page.getByRole('button', { name: /^waiting/ }).innerText(), 'waiting x/three,y');
    await page.getByRole('button', { name: 'changed x' }).click(); assert.equal(await page.evaluate(() => document.activeElement.dataset.ref), 'x/two', 'the first place that changed and was not seen');
  });

  // Pins: a table row takes a mark without a cell for it.
  test('a waiting or changed row of a table, also of an own one, has as many cells as before', async (t) => {
    const Rows = `import { Part } from '@surface/kit';\nexport default ({ data }) => <table><tbody>{data.rows.map((x) => <Part as="tr" key={x.id} id={x.id} label={x.n}><td>{x.n}</td><td>{x.id}</td></Part>)}</tbody></table>;`;
    const rows = (n) => ({ data: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n }, { id: 'b', n: 'same' }] }, needs_you: ['b'] });
    const { r, back } = await visited(t, size, {}, { items: { own: { kind: 'rows', ...rows('x') }, ours: { kind: 'table', ...rows('x') } }, components: { Rows } }); await r.put({ own: { kind: 'rows', ...rows('y') }, ours: { kind: 'table', ...rows('y') } });
    const page = await back(); assert.deepEqual(await bars(page), ['y a', 'y']); assert.deepEqual(await page.locator('main tr[data-ref]').evaluateAll((all) => all.map((e) => [e.children.length, [...e.children].filter((c) => getComputedStyle(c).boxShadow !== 'none').length])), [[2, 0], [2, 2], [2, 0], [2, 2]]); assert.equal(await count(page, 'waiting'), 2);
  });

  // Pins: the two kinds of mark are told apart by words and shape, and can be read in both themes.
  test('the pills and the counts can be read in light and in dark, and differ in more than colour', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one'), q: choice(), n: choice('Which?') }); await r.put({ a: text('two') }); const page = await back(); await page.getByLabel('Files', { exact: true }).last().click(); await pillIs(page, 'n', 'Not sent yet');
    for (const dark of [false, true]) {
      const all = await page.evaluate((on) => { document.documentElement.classList.toggle('dark', on);
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); const light = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0); };
        return [...document.querySelectorAll('.mark, .count')].map((e) => { const s = getComputedStyle(e); const [hi, lo] = [light(s.color), light(s.backgroundColor)].sort((a, b) => b - a); return { is: e.dataset.is, contrast: (hi + 0.05) / (lo + 0.05), shape: `${s.borderTopStyle} ${s.backgroundColor === s.borderTopColor ? 'filled' : 'outlined'}` }; }); }, dark);
      assert.equal(all.length, 5); for (const x of all) assert.ok(x.contrast >= 4.5, JSON.stringify(x));
      assert.deepEqual(Object.fromEntries(all.map((x) => [x.is, x.shape])), { waiting: 'solid filled', unsent: 'dashed outlined', changed: 'solid outlined' });
    }
  });

  // Pins: the tabs of a browser share what was seen.
  test('what one tab has seen is no longer counted in another', async (t) => {
    const { r, context, back } = await visited(t, size, { a: text('one') }); await r.put({ a: text('two') }); const [one, two] = [await back(), await openPage(t, r, { context })];
    await countIs(two, 'changed', 1); await one.bringToFront(); await act(one); await countIs(one, 'changed', 0); await countIs(two, 'changed', 0);
  });

  // Pins: without storage the page still works; it only cannot remember.
  test('where storage is blocked the page works, and marks nothing after a reload', async (t) => {
    const r = await rig(t, { items: { a: text('one') } }); const page = await openPage(t, r, { context: await contextOf(t, size), init: (p) => p.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); }) });
    await page.getByText('one').waitFor(); await settle(); await r.put({ a: text('two') }); await pillIs(page, 'a', 'Changed'); await act(page); await countIs(page, 'changed', 0);
    await r.put({ a: text('three') }); await page.reload(); await page.getByText('three').waitFor(); await settle(); assert.equal(await page.locator('.mark, .count').count(), 0);
  });
}); });
