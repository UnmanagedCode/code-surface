// Rule: what waits on the user and what changed since they last looked is marked where it is, counted in the strip, and reached
// with a tap. The marks end by themselves, move nothing, and an agent's own component has them only if it asks.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { block, choice, plan, settle, text, until } from '../rig.mjs';
import { namedIn } from '../../src/items.js';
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
/** Lets `LOOK` pass on the page's clock. */
const wait = (page) => page.clock.runFor(LOOK);
const look = async (page) => { await act(page); await wait(page); };
/** The texts beside which a bar is drawn. */
const bars = (page) => page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => { const s = getComputedStyle(e, '::before'); return s.content.includes('Changed') && s.display !== 'none'; })
  .map((e) => (e.matches('td') ? e.parentElement : e).innerText.replace(/\s+/g, ' ').trim()));
const hide = (page, hidden) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
const contextOf = async (t, size, more = {}) => { const c = await (await browser()).newContext({ viewport: size, reducedMotion: 'reduce', ...more }); await c.clock.install(); t.after(() => c.close()); return c; };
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
    const own = page.locator('.item[data-ref=o] .mark'); const entry = page.locator('[data-ref="i/missing"] .mark'); assert.deepEqual([await own.innerText(), await entry.innerText(), await pill(page, 'i')], ['Waiting on you', 'Waiting on you', '']);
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
    await r.put({ a: text('one, changed'), z: text('last, changed') }); const page = await back(); await wait(page); assert.equal(await count(page, 'changed'), 2);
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

  // Pins: a mark that was seen ends with the next update of its item, the next send, a reload or when the page is hidden, and stays gone; one that was not seen stays.
  for (const [how, end] of Object.entries({ reload: async (page) => { await page.reload(); await page.box.waitFor(); }, 'a send': async (page) => { await page.box.fill('hello'); await page.send(); }, 'a hidden page': async (page) => { await hide(page, true); await hide(page, false); } }))
    test(`a seen mark ends with ${how}, and an unseen one stays`, async (t) => {
      const { r, back } = await visited(t, size, { a: text('one'), f: filler(), z: text('last') }); await r.put({ a: text('one, changed'), z: text('last, changed') });
      const page = await back(); await act(page); await countIs(page, 'changed', 1); assert.equal(await pill(page, 'a'), 'Changed'); await end(page, r); await pillIs(page, 'a', ''); assert.equal(await pill(page, 'z'), 'Changed');
      await page.reload(); await page.box.waitFor(); await settle(); assert.deepEqual([await pill(page, 'a'), await pill(page, 'z')], ['', 'Changed']);
    });

  // Pins: reading one item goes on when another is updated, by the conductor or by a file. Its own update ends the mark, and marks only what is new since.
  test('an update of another item, or its file, leaves a seen mark; an update of its own ends it', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one\n\ntwo'), b: text('other') }); await r.put({ a: text('one now\n\ntwo') });
    const page = await back(); await act(page); await countIs(page, 'changed', 0); assert.deepEqual(await bars(page), ['one now']);
    await r.put({ b: r.file('b.json', text('from a file')) }); await page.getByText('from a file').waitFor(); await settle(); assert.deepEqual([await pill(page, 'a'), (await bars(page))[0]], ['Changed', 'one now']);
    r.file('b.json', text('live')); await page.getByText('live').waitFor(); await settle(); assert.equal(await pill(page, 'a'), 'Changed');
    await r.put({ a: text('one now\n\ntwo now') }); await page.getByText('two now').waitFor(); await settle(); assert.deepEqual((await bars(page)).filter((x) => /one|two/.test(x)), ['two now']);
  });

  // Pins: having seen a surface empty is a visit; a file read after the first look belongs to that look.
  test('what arrives on a surface that was seen empty is new; a file read a moment after the first visit is not', async (t) => {
    const r = await rig(t); const page = await openPage(t, r, { context: await contextOf(t, size) }); await settle(); await r.put({ a: text('one') }); await pillIs(page, 'a', 'New'); await countIs(page, 'changed', 1);
    const slow = await rig(t, { open: false, items: { w: { kind: 'text', data: { text: 'x' } } } }); await slow.put({ w: slow.file('w.json', text('from a file')) }); await slow.stop(); await slow.boot();
    const first = await openPage(t, slow, { context: await contextOf(t, size) }); await first.getByText('from a file').waitFor(); await settle(); assert.equal(await first.locator('.mark, .count').count(), 0);
  });

  // Pins: what a closed fold holds is seen with its item, so the count can end.
  test('a change in a closed fold is seen with its item', async (t) => {
    const Fold = "import { Card, Part } from '@surface/kit';\nexport default ({ data }) => <Card title=\"Fold\"><p>Above</p><details><summary>More</summary>{data.rows.map((x) => <Part key={x.id} id={x.id} label={x.t}>{x.t}</Part>)}</details></Card>;";
    const its = (s) => ({ o: { kind: 'fold', data: { rows: [{ id: 'a', t: s }] } } }); const { r, back } = await visited(t, size, {}, { items: its('one'), components: { Fold } });
    await r.put(its('two')); const page = await back(); await countIs(page, 'changed', 1); await act(page); await countIs(page, 'changed', 0); assert.equal(await page.locator('.item[data-ref=o] .mark').first().innerText(), 'Changed');
  });

  // Pins: a draft answers the version it was made for. A new question waits, whatever lies on it; a file that changed makes no new question.
  test('words on an earlier version leave the new one waiting; words begun before a file changed end it', async (t) => {
    const ask = (prompt) => ({ kind: 'comment', needs_you: true, data: { prompt } }); const r = await rig(t, { items: { n: ask('Why?'), q: choice() } });
    await r.put({ l: { kind: 'text', needs_you: true, files: { text: r.file('l.md', 'live one').file } } });
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await countIs(page, 'waiting', 3);
    await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('because'); await pillIs(page, 'n', 'Not sent yet'); await item(page, 'q').locator('.comment-btn').first().click(); await item(page, 'q').locator('textarea').first().fill('hm'); await until('a comment on q', async () => await pill(page, 'q') === 'Not sent yet');
    await r.put({ n: ask('Why not?'), q: choice('Which queue?') }); await pillIs(page, 'n', 'Waiting on you'); await pillIs(page, 'q', 'Waiting on you'); assert.equal(await count(page, 'waiting'), 3);
    await item(page, 'l').locator('.comment-btn').first().click(); await item(page, 'l').locator('textarea').first().fill('seen it'); await pillIs(page, 'l', 'Not sent yet');
    r.file('l.md', 'live two'); await page.getByText('live two').waitFor(); await settle(); assert.equal(await pill(page, 'l'), 'Not sent yet');
    await page.send(); await until('l to be settled', () => !r.view().needs.includes('l')); assert.deepEqual(r.view().needs.sort(), ['n', 'q']);
  });

  // Pins: one item is counted once.
  test('an item that waits through a part of it is not counted as changed as well', async (t) => {
    const its = (s) => ({ p: { kind: 'page', data: { parts: [{ id: 'about', ...text(s) }, { id: 'q', ...choice() }] } } }); const { r, back } = await visited(t, size, its('one'));
    await r.put(its('two')); const page = await back(); assert.deepEqual([await count(page, 'waiting'), await count(page, 'changed'), await bars(page)], [1, 0, ['two']]);
  });

  // Pins: what was entered and not sent may rest on what changed since, so that change is counted, also when it came while the page was closed.
  test('an item whose waiting part is answered but not sent is counted as changed', async (t) => {
    const its = (budget) => ({ p: { kind: 'page', data: { parts: [{ id: 'about', ...text(budget) }, { id: 'q', ...choice() }] } },
      t: { kind: 'table', needs_you: ['a'], data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'Same' }, { id: 'b', n: budget }] } } });
    const { r, back } = await visited(t, size, its('Budget: 100')); const before = await back(); await countIs(before, 'waiting', 2);
    await before.getByLabel('Files', { exact: true }).click(); await before.getByLabel('Tick Same').click(); await countIs(before, 'waiting', 0); await settle(); await before.close();
    await r.put(its('Budget: 90000')); const page = await back();
    assert.deepEqual([await count(page, 'waiting'), await count(page, 'changed'), await bars(page)], [0, 2, ['Budget: 90000', 'Budget: 90000']]);
    await page.getByLabel('Files', { exact: true }).click(); await countIs(page, 'waiting', 1); assert.equal(await count(page, 'changed'), 1, 'it waits again, and is counted once');
  });

  // Pins: a block of code is one thing, however long its lines are, and can be seen.
  test('a changed block of code has its bar on the block, and is seen', async (t) => {
    const code = (s) => text(`Intro.\n\n\`\`\`\nconst long = "${'x'.repeat(30)}";\n${s}\n\`\`\``); const { r, back } = await visited(t, size, { a: code('y') }); await r.put({ a: code('z') });
    const page = await back(); assert.deepEqual(await page.locator('.fresh').evaluateAll((all) => all.map((e) => e.tagName)), ['PRE']); await act(page); await countIs(page, 'changed', 0);
  });

  // Pins: the frame of a waiting part is inside it. The label is there only where it covers nothing of the part.
  test('a waiting part has a frame, and no label where the part has no room for it', async (t) => {
    const Lines = "import { Card, Part } from '@surface/kit';\nexport default ({ data }) => <Card title=\"Lines\">{data.rows.map((x) => <Part key={x.id} id={x.id} label={x.id} className={x.pad}>{x.id}</Part>)}</Card>;";
    const r = await rig(t); await r.put({ o: { kind: 'lines', needs_you: ['low', 'bare', 'high'], data: { rows: [{ id: 'low', pad: 'py-1' }, { id: 'bare' }, { id: 'high', pad: 'py-3' }] } } }, { components: { Lines } });
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await countIs(page, 'waiting', 3); await settle();
    const of = (id) => page.locator(`[data-ref="o/${id}"]`).evaluate((e) => { const f = e.querySelector('.frame'); const a = e.getBoundingClientRect(); const b = f.getBoundingClientRect(); return [b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom, getComputedStyle(f).borderTopStyle, !!e.querySelector('.mark'), f.innerText.trim()]; });
    assert.deepEqual([await of('low'), await of('bare'), await of('high')], [[true, 'solid', false, 'Waiting on you'], [true, 'solid', true, 'Waiting on you'], [true, 'solid', true, 'Waiting on you']]);
  });

  // Pins: marks lie within their element, also where waiting parts touch or stand in each other, and by default the label covers nothing.
  test('where waiting parts touch or hold one another, each keeps its marks to itself', async (t) => {
    const Stack = `import { Card, Part } from '@surface/kit';
export default ({ data }) => <Card title="Stack">{data.rows.map((x) => <Part key={x.id} id={x.id} label={x.id} className={x.pad}><p>Some words of {x.id}, long enough to run on below the comment button of the part.</p>{x.id === 'bare' && <Part id="in" label="in"><p>Inside</p></Part>}</Part>)}</Card>;`;
    const r = await rig(t); await r.put({ o: { kind: 'stack', needs_you: ['bare', 'bare/in', 'line', 'box'], data: { rows: [{ id: 'bare' }, { id: 'line', pad: 'border-t py-3' }, { id: 'box', pad: 'p-3' }] } } }, { components: { Stack } });
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.locator('.frame .mark').nth(3).waitFor();
    assert.deepEqual(await page.locator('.item[data-ref=o]').evaluate((root) => {
      const box = (e) => e.getBoundingClientRect(); const meet = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const within = (a, b) => a.left >= b.left - 0.5 && a.top >= b.top - 0.5 && a.right <= b.right + 0.5 && a.bottom <= b.bottom + 0.5;
      const parts = [...root.querySelectorAll('.part[data-ref^="o/"]')].map((e) => ({ e, id: e.dataset.ref, frame: box(e.querySelector(':scope > .frame')), label: box(e.querySelector(':scope > .frame > .mark')) })); const out = [];
      for (const a of parts) {
        if (!within(a.frame, box(a.e)) || !within(a.label, box(a.e))) out.push(`${a.id}: a mark leaves its part`);
        for (const b of parts) if (a !== b) {
          if (meet(a.label, b.label)) out.push(`the labels of ${a.id} and ${b.id} meet`);
          if (!b.e.contains(a.e) && meet(a.label, b.frame)) out.push(`the label of ${a.id} meets the frame of ${b.id}`);
          if (!a.e.contains(b.e) && !b.e.contains(a.e) && meet(a.frame, b.frame)) out.push(`the frames of ${a.id} and ${b.id} cross`);
        }
      }
      for (const a of parts.filter((p) => p.id === 'o/bare' || p.id === 'o/bare/in')) for (const c of a.e.querySelectorAll(':scope > :is(p, .comment-btn, .part)')) if (meet(a.label, box(c))) out.push(`the label of ${a.id} covers its ${c.localName}`);
      return out;
    }), []);
  });

  // Pins: the label of a card lies within it, whatever it says.
  test('the label of a card that waits, is not sent, is new or has changed is within the card', async (t) => {
    const { r, back } = await visited(t, size, { a: text('one'), q: choice(), n: choice('Which?') }); await r.put({ a: text('two'), d: text('four') }); const page = await back();
    await page.getByLabel('Files', { exact: true }).last().click(); await pillIs(page, 'n', 'Not sent yet'); await pillIs(page, 'd', 'New');
    assert.deepEqual(Object.fromEntries(await page.locator('main .part-card > .mark').evaluateAll((all) => all.map((e) => { const a = e.parentElement.getBoundingClientRect(); const b = e.getBoundingClientRect(); return [e.dataset.is, b.left >= a.left && b.top >= a.top && b.right <= a.right && b.bottom <= a.bottom]; }))), { waiting: true, unsent: true, changed: true, new: true });
  });

  // Pins: a part has padding for its marks; the author's classes change it per side, and mark={false} leaves it out. The entries that come with
  // the plugin and are parted by a line keep their room above and below without it.
  test('a part has padding by default, which classes change and mark={false} leaves out', async (t) => {
    // In the source: the page makes rules for the classes that stand there.
    const Pads = `import { Part } from '@surface/kit';
const ROWS = [['bare'], ['y', 'py-3'], ['left', 'pl-6'], ['none', 'p-0'], ['wide', 'md:p-6'], ['off', undefined, false]];
export default () => <div>{ROWS.map(([id, pad, mark]) => <Part key={id} id={id} label={id} className={pad} mark={mark}>{id}</Part>)}</div>;`;
    const r = await rig(t); await r.put({ o: { kind: 'pads' } }, { components: { Pads } }); const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.locator('[data-ref="o/off"]').waitFor();
    assert.deepEqual(Object.fromEntries(await page.locator('[data-ref^="o/"]').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); return [e.dataset.ref.slice(2), [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(parseFloat)]; }))),
      { bare: [16, 12, 12, 12], y: [12, 12, 12, 12], left: [16, 12, 12, 24], none: [0, 0, 0, 0], wide: size.width >= 768 ? [24, 24, 24, 24] : [16, 12, 12, 12], off: [0, 0, 0, 0] });
    const Around = `import { Card, Draw } from '@surface/kit';
import '@surface/components/Chart';
import '@surface/components/Timeline';
export default ({ data }) => <Card title="Around" mark={data.mark}>
  <Draw kind="idea" data={{ pitch: 'A pitch.', sections: [{ id: 'who', title: 'Who', text: 'People.' }] }} />
  <Draw kind="page" data={{ parts: [{ id: 'entry', kind: 'text', data: { text: 'An entry.' } }] }} />
  <Draw kind="chart" data={{ type: 'bars', x: 'n', series: [{ id: 'v', label: 'V' }], rows: [{ id: 'bar', n: 'One', v: 1 }] }} />
  <Draw kind="timeline" data={{ events: [{ id: 'event', title: 'Deployed', at: '2026' }] }} /></Card>;`;
    const drawn = async (mark) => {
      await r.put({ o: null, x: { kind: 'around', data: { mark } } }, { components: { Around } }); await page.getByText('Deployed').waitFor(); await page.getByText('An entry.').waitFor();
      return Object.fromEntries(await page.locator('.part[data-ref^="x/"]').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); return [e.dataset.ref.slice(2), [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(parseFloat)]; })));
    };
    const at = [16, 12, 12, 12]; const off = [16, 0, 12, 0];
    assert.deepEqual(await drawn(true), { pitch: at, who: at, entry: at, bar: at, event: [16, 12, 12, 20] });
    await r.put({ x: null }); await page.locator('[data-ref="x/event"]').waitFor({ state: 'detached' });
    assert.deepEqual(await drawn(false), { pitch: [0, 0, 0, 0], who: off, entry: off, bar: off, event: [16, 0, 12, 20] });
  });

  // Pins: the outline of Point is seen on what waits or is not sent: one line of its own width inside the amber one, also on the edges where the
  // element has a border.
  // Read off the picture: the computed style cannot tell what is painted over.
  test('Point over a part, card or table row with an amber outline shows both outlines', async (t) => {
    const Edges = `import { Part, useAddress, useDraft } from '@surface/kit';
function Set({ id }) { const [, enter] = useDraft('fields', useAddress() + '/' + id); return <button onClick={() => enter({ label: id, value: 'yes' })}>Set {id}</button>; }
const ROWS = [['plain', ''], ['box', 'border'], ['top', 'border-t'], ['left', 'border-l-2'], ['thick', 'border-l-3']];
const LOW = [['low', 'py-1'], ['low-box', 'border py-1'], ['low-thick', 'border-l-3 py-1']];
export default () => <div className="p-3">{ROWS.map(([id, edge]) => <Part key={id} id={id} label={id} className={edge}><p>Words in {id}</p></Part>)}
  {LOW.map(([id, edge]) => <Part key={id} id={id} label={id} className={edge}><Set id="in" /><p>Words in {id}</p></Part>)}</div>;`;
    const r = await rig(t); await r.put({ o: { kind: 'edges', needs_you: ['plain', 'box', 'top', 'left', 'thick'] }, c: { ...text('Words in a card'), needs_you: true }, w: { kind: 'table', needs_you: ['a'], data: { columns: [{ id: 'n', label: 'N' }, { id: 'm', label: 'M' }], rows: [{ id: 'a', n: 'x', m: 'last cell' }] } } }, { components: { Edges } });
    const page = await openPage(t, r, { context: await contextOf(t, size) }); await countIs(page, 'waiting', 7);
    /** What is painted from an edge of `target` inward, halfway along it: the amber, and the colour of Point if it is one line, as wide as the outline
     *  there is (1 px on the part that is tapped in, 2 px on what is named itself), further in than the amber. */
    const edge = async (target, side) => {
      const width = await target.getAttribute('data-aim') === 'it' ? 2 : 1; const b = await target.boundingBox();
      const clip = side === 'left' ? { x: b.x, y: b.y + b.height / 2 - 8, width: 10, height: 16 } : { x: b.x + b.width / 2 - 8, y: b.y, width: 16, height: 10 };
      const shot = await page.screenshot({ clip });
      return page.evaluate(async ([data, side, width]) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()); const c = new OffscreenCanvas(picture.width, picture.height).getContext('2d', { willReadFrequently: true });
        const rgb = (name) => { c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name); c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const [amber, point] = [rgb('--warning'), rgb('--primary')]; c.drawImage(picture, 0, 0);
        const depths = (colour) => Array.from({ length: 10 }, (_, d) => d).filter((d) => { const line = side === 'left' ? c.getImageData(d, 0, 1, picture.height).data : c.getImageData(0, d, picture.width, 1).data; return line.some((_, i) => i % 4 === 0 && colour.every((v, j) => Math.abs(line[i + j] - v) < 20)); });
        const [first] = depths(amber); const at = depths(point);
        return [...(first === undefined ? [] : ['amber']), ...(at.length === width && at[0] >= first + 2 && at.at(-1) - at[0] === width - 1 ? ['point'] : [`point at ${at.join()}`])];
      }, [shot.toString('base64'), side, width]);
    };
    const part = (id) => page.locator(`[data-ref="o/${id}"]`); const words = (s) => page.getByText(s, { exact: true });
    // With too little top padding for the label, what is not sent has a dashed frame.
    for (const id of ['low', 'low-box', 'low-thick']) await part(id).getByRole('button', { name: 'Set in' }).click();
    await page.locator('.frame[data-is=unsent]').nth(2).waitFor();
    const card = page.locator('section[data-ref=c]'); const row = page.locator('tr[data-ref="w/a"]');
    const seen = {};
    for (const [what, at, host, sides, how] of [
      ...[['plain', ['left', 'top']], ['box', ['left', 'top']], ['top', ['top']], ['left', ['left']], ['thick', ['left']]].flatMap(([id, sides]) => [[`${id}, by its words`, words(`Words in ${id}`), part(id), sides], [`${id} itself`, part(id), part(id), sides, { position: { x: 60, y: 8 } }]]),
      ...['low', 'low-box', 'low-thick'].flatMap((id) => [[`${id}, by its words`, words(`Words in ${id}`), part(id), ['left']], [`${id} itself`, part(id), part(id), ['left'], { position: { x: 180, y: 8 } }]]),
      ['a card', words('Words in a card'), card, ['left']], ['a row', words('last cell'), row, ['left']]]) {
      await at.scrollIntoViewIfNeeded(); await settle(); await page.getByRole('button', { name: 'Point', exact: true }).click(); await at.hover(how);
      await until(`the outline of ${what}`, () => host.evaluate((e) => e.hasAttribute('data-aim')));
      for (const side of sides) seen[`${what}, ${side}`] = await edge(host, side);
      await page.reload(); await page.box.waitFor(); await countIs(page, 'waiting', 7);
    }
    assert.deepEqual(Object.entries(seen).filter(([, colours]) => colours.join() !== 'amber,point'), []);
  });

  // Pins: the room for a mark is there before it comes, also in parts and sections.
  test('marks on parts and sections come and go and move nothing', async (t) => {
    const Sets = `import { Part, useAddress, useDraft } from '@surface/kit';
function Set() { const [, enter] = useDraft('fields', useAddress()); return <button onClick={() => enter({ label: 'Set', value: 'yes' })}>Set it</button>; }
export default ({ data }) => <div>{data.rows.map((x) => <Part key={x.id} id={x.id} label={x.id} className={x.pad}><Set /></Part>)}<p>Below</p></div>;`;
    const o = { kind: 'sets', data: { rows: [{ id: 'bare' }, { id: 'own', pad: 'py-3' }] } }; const i = { kind: 'idea', data: { pitch: 'A pitch.', sections: [{ id: 'who', title: 'Who', text: 'People.' }] } };
    const r = await rig(t); await r.put({ o, i }, { components: { Sets } }); const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.getByText('People.').waitFor(); await page.getByText('Below').waitFor();
    const boxes = () => page.evaluate(() => [...document.querySelectorAll('main [data-ref], main p, main button:not(.count)')].map((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(); }));
    const frames = (is, n) => until(`${n} frames ${is}`, async () => await page.locator(`.frame[data-is=${is}]`).count() === n);
    const before = await boxes();
    await r.put({ o: { ...o, needs_you: ['bare', 'own'] }, i: { ...i, needs_you: ['who'] } }); await frames('waiting', 3); assert.deepEqual(await boxes(), before, 'waiting');
    for (const id of ['bare', 'own']) await page.locator(`[data-ref="o/${id}"]`).getByRole('button', { name: 'Set it' }).evaluate((e) => e.click());
    await frames('unsent', 2); assert.deepEqual(await boxes(), before, 'not sent');
    await page.send(); await frames('unsent', 0); await frames('waiting', 1); assert.deepEqual(await boxes(), before, 'sent');
  });

  // Pins: a component that did not ask has no mark through what it draws either, and mark={false} holds for all that is in it.
  test('a built-in kind in an own component is marked only inside a Card or Part that is', async (t) => {
    const Bare = `import { Card, Draw } from '@surface/kit';\nexport default ({ data }) => { const all = <><Draw kind="table" data={data.t} /><Draw kind="idea" data={data.i} /></>; return data.in ? <Card title="In" mark={data.in === 'marked'}>{all}</Card> : <div>{all}</div>; };`;
    const its = (s) => Object.fromEntries([['bare'], ['off', 'plain'], ['on', 'marked']].map(([n, within]) => [n, { kind: 'bare', needs_you: ['a'], data: { in: within, t: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'x' }, { id: 'b', n: s }] }, i: { pitch: 'Same.', sections: [{ id: 'who', title: 'Who', text: s }] } } }]));
    const { r, back } = await visited(t, size, {}, { items: its('one'), components: { Bare } }); await r.put(its('two')); const page = await back(); await countIs(page, 'waiting', 3);
    const marks = (n) => page.evaluate((name) => document.querySelectorAll(['.mark', '.frame', '.bar', '.waits', '.fresh'].map((c) => `.item[data-ref=${name}] ${c}`).join()).length, n);
    assert.deepEqual([await marks('bare'), await marks('off')], [0, 0]); assert.ok(await marks('on') >= 3);
  });

  // Pins: the ids that `needs_you` may name in a built-in kind are those the page gives an address.
  if (size.width === 1280) test('every id that needs_you can name is on the page', async (t) => {
    const its = { p: { kind: 'plan', data: { items: [{ id: 'a', title: 'A' }] } }, c: { kind: 'compare', data: { options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } }, i: { kind: 'idea', data: { pitch: 'P', sections: [{ id: 'who', title: 'Who', text: 'x' }] } }, t: { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 1 }] } }, g: { kind: 'page', data: { parts: [{ id: 'in', ...text('x') }] } } };
    const r = await rig(t, { items: its }); const page = await openPage(t, r, { context: await contextOf(t, size) }); await page.getByText('Who').waitFor();
    for (const [name, it] of Object.entries(its)) { const { named } = namedIn(it); assert.ok(named.length, name); assert.deepEqual((await page.locator(`.item[data-ref=${name}] [data-ref^="${name}/"]`).evaluateAll((all) => all.map((e) => e.dataset.ref))).sort(), named.map((id) => `${name}/${id}`).sort()); }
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
    await r.put({ x: tiles('one', 'two changed', 'three', 'four'), w: { ...tiles('five'), needs_you: ['five'] }, y: { kind: 'plain', needs_you: true, data: { t: 'a\n\nb now' } } }); const page = await back();
    assert.deepEqual(await Promise.all(['one', 'two', 'five', 'four'].map((id) => page.getByTestId(id).innerText())), ['one: null', 'two changed: changed', 'five: waiting', 'four: new']);
    assert.deepEqual([await page.locator('main .mark').count(), await bars(page), await page.locator('main .waits').count()], [0, [], 0]);
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /^waiting/ }).first().click(); assert.equal(await page.evaluate(() => document.activeElement.dataset.ref), 'w/five'); assert.equal(await page.getByRole('button', { name: /^waiting/ }).first().innerText(), 'waiting y,w/five');
    await page.getByRole('button', { name: /^changed x/ }).first().click(); assert.equal(await page.evaluate(() => document.activeElement.dataset.ref), 'x/two', 'the first place that changed and was not seen');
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
