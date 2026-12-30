// Rule: the bar is one line at every width, only a deliberate cancel drops what was typed in a comment box, and Escape closes one
// thing for each press.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { choice, settle, sleep, until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const notes = (third = 'Gamma words.') => ({ kind: 'text', title: 'Notes', data: { text: `Alpha words.\n\nBeta words.\n\n${third}` } });
const start = async (t, items = { notes: notes() }, open = {}, components) => {
  const r = await rig(t); await r.put(items, components ? { components } : {}); const page = await openPage(t, r, open); return { r, page };
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page) => page.getByLabel('Your comment', { exact: true });
const cross = (page) => button(page, 'Cancel comment');
const count = (page) => page.getByRole('button', { name: /to send$/ });
const outlined = (page) => page.locator('[data-aim]').count();
const drafts = (page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('code-surface:demo:comments:')).map(([, v]) => JSON.parse(v).v));
const texts = async (page) => (await drafts(page)).map((d) => d.text).sort();
const aim = async (page, words) => { await button(page, 'Point').click(); await page.locator('main').getByText(words).click(); await field(page).waitFor(); };
const add = async (page, words) => { await field(page).fill(words); await button(page, 'Add').click(); await field(page).waitFor({ state: 'detached' }); };
const closed = async (page) => { await field(page).waitFor({ state: 'detached' }); await until('no outline', async () => !(await outlined(page))); };
const CANCELS = { 'the cross': (page) => cross(page).click(), Escape: (page) => page.keyboard.press('Escape') };

describe('cancel', { concurrency: 4 }, () => {
  // Pins: a cancelled new comment leaves nothing: no draft, nothing to send, no outline.
  for (const [how, cancel] of Object.entries(CANCELS)) test(`of a new comment, by ${how}`, async (t) => {
    const { page } = await start(t); await aim(page, 'Alpha words.'); await field(page).fill('never mind'); await cancel(page); await closed(page);
    assert.deepEqual([await drafts(page), await count(page).count()], [[], 0]);
  });

  // Pins: a cancelled edit puts back the earlier comment, which is what goes out.
  test('of an existing comment puts back what was there', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); const [before] = await drafts(page);
    await aim(page, 'Alpha words.'); await field(page).fill('changed my mind'); await page.keyboard.press('Escape'); await closed(page);
    assert.deepEqual(await drafts(page), [before]); await button(page, '1 to send').waitFor(); await page.send(); await until('the message', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], /: first$/);
  });

  // Pins: what happens to the item does not take typed text, and cancel still restores what was there when the box opened.
  for (const [what, change] of [['updated', (r) => r.put({ notes: notes('Delta words.') })], ['removed', (r) => r.put({ notes: null })]]) for (const was of [null, 'first']) {
    test(`after the item was ${what}, of ${was ? 'an existing' : 'a new'} comment`, async (t) => {
      const { r, page } = await start(t); await aim(page, 'Alpha words.'); if (was) { await add(page, was); await aim(page, 'Alpha words.'); }
      await field(page).fill('typed'); await change(r); await page.getByText('Gamma words.').waitFor({ state: 'detached' }); assert.equal(await field(page).inputValue(), 'typed');
      await cross(page).click(); await closed(page); assert.deepEqual(await texts(page), was ? [was] : []);
    });
  }

  // Pins: what has been sent is not queued again by a cancel, also when the user typed on during the send.
  test('after words typed on during a send does not queue the sent ones again', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); await aim(page, 'Alpha words.');
    let release; r.cc.hooks.prompt = () => new Promise((done) => { release = done; }); await page.send(); await until('the send', () => release);
    await field(page).press('End'); await field(page).pressSequentially(' more'); release(); await until('what was sent to clear', async () => (await texts(page))[0] === 'more');
    await cross(page).click(); await closed(page); assert.deepEqual([await drafts(page), await count(page).count(), r.cc.prompts().length], [[], 0, 1]);
    assert.ok(await button(page, 'Send').isDisabled());
  });

  // Pins: a successful send clears what is not newer than what it carried, so an earlier comment that a cancel restores during
  // it does not stay queued. After a refused send it does. Words entered after Send are newer and stay.
  const hold = async (r, page) => { let release; r.cc.hooks.prompt = () => new Promise((done) => { release = done; }); await page.send(); await until('the send', () => release); return (how) => release(how); };
  const reopen = async (page) => { await aim(page, 'Alpha words.'); await field(page).press('End'); };
  const SENDS = {
    'typed on during it': ['first', async (r, page) => { await reopen(page); const release = await hold(r, page); await field(page).pressSequentially(' more'); return release; }],
    'changed before it': ['second', async (r, page) => { await reopen(page); await field(page).fill('second'); return hold(r, page); }],
    'opened during it': ['first', async (r, page) => { const release = await hold(r, page); await reopen(page); await field(page).pressSequentially(' more'); return release; }],
  };
  for (const [what, [sent, during]] of Object.entries(SENDS)) test(`cancelled during a send of a comment ${what}, nothing stays queued`, async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); const release = await during(r, page);
    await cross(page).click(); await closed(page); release(); await until('nothing queued', async () => !(await drafts(page)).length);
    assert.deepEqual([await count(page).count(), r.cc.prompts().length], [0, 1]); assert.ok(r.cc.prompts()[0].endsWith(`: ${sent}`), r.cc.prompts()[0]);
  });

  test('cancelled during a send that is refused, the earlier comment stays queued', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); await reopen(page); await field(page).fill('second'); const release = await hold(r, page);
    await cross(page).click(); await closed(page); release('refuse');
    await button(page, 'Send').waitFor(); assert.deepEqual(await texts(page), ['first']); await button(page, '1 to send').waitFor();
  });

  test('the words typed after a cancel stay, when the send succeeds', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); await reopen(page); const release = await hold(r, page);
    await field(page).pressSequentially(' more'); await cross(page).click(); await reopen(page); await field(page).pressSequentially(' again'); release();
    await until('what was sent to clear', async () => (await texts(page))[0] === 'again'); await button(page, '1 to send').waitFor(); assert.equal(await field(page).inputValue(), 'again');
  });

  // Pins: words entered after Send are not lost to a cancel that came after them.
  const EDITS = {
    'in its box': async (page) => { await aim(page, 'Alpha words.'); await field(page).fill('NEW never sent'); await button(page, 'Update').click(); await closed(page); },
    'in the list': async (page) => { await count(page).click(); await page.getByLabel(/^Edit: On/).fill('NEW never sent'); },
  };
  for (const [how, edit] of Object.entries(EDITS)) test(`words entered ${how} during a send stay, also after a cancel of the box`, async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); const release = await hold(r, page);
    await edit(page); await aim(page, 'Alpha words.'); await cross(page).click(); await closed(page); release(); await button(page, 'Send').waitFor();
    assert.deepEqual([await texts(page), r.cc.prompts().length], [['NEW never sent'], 1]); assert.ok(r.cc.prompts()[0].endsWith(': first'));
  });

  // Pins: after a send, a cancel restores what was entered since it, also when the box was opened on that: none of it is lost.
  for (const [what, text, kept] of [['changed', 'second', 'second'], ['typed on', 'first more', 'more']]) test(`of a box opened on a comment ${what} during a send keeps it`, async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); const release = await hold(r, page);
    await aim(page, 'Alpha words.'); await field(page).fill(text); await button(page, 'Update').click(); await closed(page); await aim(page, 'Alpha words.'); release(); await button(page, 'Send').waitFor();
    assert.equal(await field(page).inputValue(), kept); await button(page, 'Update').waitFor(); const was = await drafts(page);
    await cross(page).click(); await closed(page); assert.deepEqual([await drafts(page), await texts(page)], [was, [kept]]); await button(page, '1 to send').waitFor();
  });

  // Pins: a cancel that changes nothing changes nothing, so the server still knows a comment that it has sent.
  test('that changes nothing, after a lost reply, does not let the comment go out twice', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first');
    await page.route('**/api/submit', async (route) => { await route.fetch(); await route.abort(); }); await page.send(); await page.getByRole('alert').waitFor(); await page.unroute('**/api/submit');
    await aim(page, 'Alpha words.'); await cross(page).click(); await closed(page); await page.send(); await until('it to clear', async () => !(await drafts(page)).length);
    assert.equal(r.cc.prompts().length, 1);
  });

  // Pins: nor does the notice of a refusal go with it.
  test('that changes nothing leaves the notice of a refusal', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'first'); r.cc.hooks.prompt = () => 'refuse'; await page.send(); const told = page.getByRole('alert'); await told.waitFor(); const said = await told.innerText();
    await aim(page, 'Alpha words.'); await cross(page).click(); await closed(page); assert.equal(await told.innerText(), said); assert.match(said, /first/);
  });

  // Pins: a comment that was sent from under an open box closes it, and Escape is free again for what lies below.
  test('a send closes the box, and one Escape then closes a dialog', async (t) => {
    const Own = `import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@surface/components/Dialog';
export default () => <Dialog><DialogTrigger>Edit</DialogTrigger><DialogContent><DialogTitle>Edit the step</DialogTitle></DialogContent></Dialog>;`;
    const { r, page } = await start(t, { notes: notes(), own: { kind: 'own' } }, {}, { Own }); await aim(page, 'Alpha words.'); await field(page).fill('now');
    await page.send(); await until('the message', () => r.cc.prompts().length); await closed(page);
    await button(page, 'Edit').click(); const dialog = page.getByRole('dialog', { name: 'Edit the step' }); await dialog.waitFor(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  });
});

describe('the comment box', { concurrency: 4 }, () => {
  // Pins: an empty new comment cannot be added; an existing one is updated, or removed once it is emptied.
  test('adds, updates and removes', async (t) => {
    const { page } = await start(t); await aim(page, 'Alpha words.'); assert.ok(await button(page, 'Add').isDisabled()); await field(page).fill('  '); assert.ok(await button(page, 'Add').isDisabled());
    await add(page, 'first'); await aim(page, 'Alpha words.'); assert.equal(await field(page).inputValue(), 'first'); await field(page).fill('second'); await button(page, 'Update').click(); await closed(page);
    assert.deepEqual(await texts(page), ['second']); await aim(page, 'Alpha words.'); await field(page).fill(''); await button(page, 'Remove').click(); await closed(page);
    assert.deepEqual(await drafts(page), []);
  });

  // Pins: pointing again with a box open keeps the words of that box, and leaves no empty draft.
  test('gives way to the next tap, which keeps its words', async (t) => {
    const { page } = await start(t); await aim(page, 'Alpha words.'); await field(page).fill('one'); await aim(page, 'Beta words.');
    assert.deepEqual(await texts(page), ['', 'one']); await button(page, '1 to send').waitFor();
    await aim(page, 'Gamma words.'); assert.deepEqual([await texts(page), await field(page).inputValue()], [['', 'one'], '']);
  });
});

describe('Escape', { concurrency: 4 }, () => {
  // Pins: Point goes on and off by its button and ends by Escape, also from the message field; neither makes a comment. The line
  // above the frame shows only while pointing with words in the field, where the placeholder cannot say it.
  test('ends pointing, which the button shows', async (t) => {
    const { page } = await start(t); const point = button(page, 'Point'); const on = () => point.getAttribute('aria-pressed');
    const line = page.getByRole('status').filter({ hasText: 'Tap what you want to comment on' });
    for (const off of [() => point.click(), () => page.keyboard.press('Escape'), () => page.box.press('Escape')]) {
      await point.click(); assert.deepEqual([await on(), await line.count(), await page.box.getAttribute('placeholder')], ['true', 0, 'Tap what you want to comment on']);
      await off(); await until('it off', async () => await on() === 'false');
    }
    await page.box.fill('words'); await point.click(); await line.waitFor(); await page.box.press('Escape'); await line.waitFor({ state: 'detached' });
    assert.deepEqual([await drafts(page), await page.box.inputValue()], [[], 'words']);
  });

  // Pins: one press closes one thing, from the top: the session, pointing, the comment box, the item's dialog.
  test('closes one thing for each press', async (t) => {
    const Own = `import { openSession, usePoint } from '@surface/kit';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@surface/components/Dialog';
export default () => { const [, point] = usePoint(); return <Dialog><DialogTrigger>Edit</DialogTrigger><DialogContent><DialogTitle>Edit the step</DialogTitle><p>The target</p>
  <button data-ui onClick={() => point(true)}>Aim</button><button data-ui onClick={() => openSession()}>Watch</button></DialogContent></Dialog>; }`;
    const { page } = await start(t, { own: { kind: 'own' } }, { init: (p) => p.route(/focus=/, (route) => route.fulfill({ contentType: 'text/html', body: 'the session' })) }, { Own });
    const dialog = page.getByRole('dialog', { name: 'Edit the step' }); const session = page.locator('aside.dialog'); const point = button(page, 'Point');
    await button(page, 'Edit').click(); await button(page, 'Aim').click(); await page.getByText('The target').click(); await field(page).fill('words'); await button(page, 'Aim').click(); await button(page, 'Watch').click(); await session.waitFor();
    const state = async () => [await session.count(), await page.locator('.pointing').count(), await field(page).count(), await dialog.count()];
    assert.deepEqual(await state(), [1, 1, 1, 1]);
    for (const next of [[0, 1, 1, 1], [0, 0, 1, 1], [0, 0, 0, 1], [0, 0, 0, 0]]) { await page.keyboard.press('Escape'); await until(`${next}`, async () => String(await state()) === String(next)); }
    assert.equal(await point.getAttribute('aria-pressed'), 'false');
  });

  // Pins: a native modal takes Escape for itself: nothing that the page laid over the surface closes with it.
  test('closes Enlarge alone, with the session and a comment box open', async (t) => {
    const { page } = await start(t, { notes: notes(), flow: { kind: 'diagram', title: 'Flow', data: { mermaid: 'graph LR; App-->Store' } } }, { init: (p) => p.route(/focus=/, (route) => route.fulfill({ contentType: 'text/html', body: 'the session' })) });
    await aim(page, 'Alpha words.'); await field(page).fill('words'); await button(page, 'Session').click(); const session = page.locator('aside.dialog'); await session.waitFor();
    await button(page, 'Enlarge').click(); const large = page.locator('dialog[open]'); await large.waitFor();
    await page.keyboard.press('Escape'); await large.waitFor({ state: 'detached' }); await sleep(50); assert.deepEqual([await session.count(), await field(page).inputValue()], [1, 'words']);
  });

  // Pins: typed text does not go by an Escape that was meant for another field or popup.
  test('in another field or an open select leaves the comment box', async (t) => {
    const Own = `import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@surface/ui';
export default () => <div><input aria-label="Other" /><Select><SelectTrigger aria-label="Store"><SelectValue placeholder="Pick one" /></SelectTrigger><SelectContent><SelectItem value="a">SQLite</SelectItem></SelectContent></Select></div>;`;
    const { page } = await start(t, { own: { kind: 'own' }, notes: notes() }, {}, { Own }); await aim(page, 'Alpha words.'); await field(page).fill('words');
    await page.getByLabel('Other', { exact: true }).click(); await page.keyboard.press('Escape'); await sleep(50); assert.equal(await field(page).inputValue(), 'words');
    await page.getByRole('combobox', { name: 'Store' }).click(); const option = page.getByRole('option', { name: 'SQLite' }); await option.waitFor(); await page.keyboard.press('Escape'); await option.waitFor({ state: 'detached' });
    assert.equal(await field(page).inputValue(), 'words');
  });

  // Pins: the Escape that ends an IME composition is the input method's.
  test('during a composition is ignored', async (t) => {
    const { page } = await start(t); await aim(page, 'Alpha words.'); await field(page).fill('words'); const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 }); await page.keyboard.press('Escape'); await sleep(50); assert.equal(await field(page).inputValue(), 'wordsか');
    await ime.send('Input.insertText', { text: 'か' }); await page.keyboard.press('Escape'); await closed(page);
  });
});

const sized = async (t, r, size) => { const context = await (await browser()).newContext({ viewport: size, ...(size.width < 700 ? { hasTouch: true, isMobile: true } : {}) }); t.after(() => context.close()); return openPage(t, r, { context }); };
const boxOf = (l) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height }; });
const frameOf = (page) => page.locator('footer div:has(> [aria-label=Point])');

// Pins: Point, the field, the count and Send stand in one row, at one height in every state, and nothing scrolls sideways.
test('the bar is one line at every width', async (t) => {
  const r = await rig(t); await r.put({ store: choice() }); const heights = new Set();
  for (const width of [320, 390, 1280]) {
    const page = await sized(t, r, { width, height: 800 });
    for (const queued of [false, true]) {
      if (queued) { await page.getByLabel('Files', { exact: true }).click(); await count(page).waitFor(); }
      for (const pointing of [false, true]) {
        if (pointing) await button(page, 'Point').click();
        const parts = [button(page, 'Point'), page.box, ...(queued ? [count(page)] : []), button(page, 'Send')]; const boxes = await Promise.all(parts.map(boxOf)); const at = `${width} px, ${queued ? 'queued' : 'empty'}${pointing ? ', pointing' : ''}`;
        for (const [i, b] of boxes.entries()) { assert.ok(Math.abs(b.bottom - boxes[0].bottom) < 1 && Math.abs(b.height - boxes[0].height) < 1, `${at}: one row`); if (i) assert.ok(b.left >= boxes[i - 1].right, `${at}: side by side`); }
        heights.add((await boxOf(frameOf(page))).height);
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('html, footer, footer *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)).length + Number(document.documentElement.scrollWidth > innerWidth)), 0, at);
        if (pointing) await button(page, 'Point').click();
      }
      if (queued) await page.getByLabel('Files', { exact: true }).evaluate(() => localStorage.clear());
    }
  }
  assert.equal(heights.size, 1, `${[...heights]}`);
});

// Pins: the comment box stands above the lower row, whatever its height, with its buttons on the screen.
test('the comment box stands above the bar', async (t) => {
  const r = await rig(t); await r.put({ notes: notes() });
  for (const [width, height] of [[390, 800], [1280, 800], [390, 440]]) {
    const page = await sized(t, r, { width, height }); await aim(page, 'Alpha words.');
    const clear = async (what) => until(`${what} at ${width}×${height}: the box above the bar, its buttons on screen`, async () => {
      const [box, row] = [await boxOf(page.locator('.pointed')), await boxOf(page.locator('[data-dock=bottom]'))];
      const hit = (l) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); });
      return box.top >= 0 && box.bottom <= row.top && await hit(cross(page)) && await hit(page.locator('.pointed button').last());
    });
    await field(page).fill('words'); await clear('one line');
    await page.box.fill('one\ntwo\nthree\nfour\nfive'); await clear('a grown bar'); await page.box.fill('');
    if (height === 800) { await count(page).click(); await page.locator('.tray').waitFor(); await clear('the list open'); }
    await cross(page).click(); await page.evaluate(() => localStorage.clear());
  }
});

// Pins: a finger's reach goes past each button of the bar. Sideways, neighbours share the gap between them.
test('by touch a press just outside a button still hits it', async (t) => {
  const r = await rig(t); await r.put({ store: choice() }); const page = await sized(t, r, { width: 390, height: 844 }); await page.getByLabel('Files', { exact: true }).tap(); await count(page).waitFor();
  for (const l of [button(page, 'Point'), count(page), button(page, 'Send')]) assert.deepEqual(await l.evaluate((e) => {
    const b = e.getBoundingClientRect(); const x = b.x + b.width / 2; const y = b.y + b.height / 2;
    return [[b.left - 3, y], [b.right + 3, y], [x, b.top - 3.5], [x, b.bottom + 3.5]].filter(([px, py]) => document.elementFromPoint(px, py)?.closest('button') !== e);
  }), [], await l.innerText());
});

// Pins: ending Point does not move typing from another field to the comment box.
test('ending Point leaves the focus in the field that has it', async (t) => {
  const { page } = await start(t); await aim(page, 'Alpha words.'); await field(page).fill('words'); await button(page, 'Point').click(); await page.box.click(); await page.keyboard.type('one');
  await page.keyboard.press('Escape'); await until('Point off', async () => await button(page, 'Point').getAttribute('aria-pressed') === 'false'); await sleep(50); await page.keyboard.type(' two');
  assert.deepEqual([await page.box.inputValue(), await field(page).inputValue()], ['one two', 'words']);
});

// Pins: while a send is on its way the button says so and takes no press; after a refusal it is Send again.
test('Send is busy while a send is on its way', async (t) => {
  const { r, page } = await start(t); await page.box.fill('hello'); let release; r.cc.hooks.prompt = () => new Promise((done) => { release = done; }); await page.send();
  const busy = button(page, 'Sending…'); await busy.waitFor(); assert.deepEqual([await busy.isDisabled(), await busy.getAttribute('aria-busy')], [true, 'true']);
  await until('the send', () => release); release('refuse'); await button(page, 'Send').waitFor(); assert.deepEqual([await button(page, 'Send').isEnabled(), await page.box.inputValue()], [true, 'hello']);
});

describe('Enter in the message box', { concurrency: 4 }, () => {
  /** What holds once a send would have arrived: the box's words, and what reached the session. */
  const after = async (r, page) => { await settle(); return [await page.box.inputValue(), r.cc.prompts()]; };

  // Pins: Enter sends what is typed and what is queued as one message, and so does Enter with Control or Command.
  for (const key of ['Enter', 'Control+Enter', 'Meta+Enter']) test(`${key} sends the words and the drafts`, async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await add(page, 'a comment'); await page.box.fill('typed'); await page.box.press(key);
    await until('the message', () => r.cc.prompts().length); await until('an empty box', async () => !(await page.box.inputValue()));
    assert.equal(r.cc.prompts().length, 1); assert.match(r.cc.prompts()[0], /^typed\n\n[^]*: a comment$/);
  });

  // Pins: a phone's keyboard sends by Enter too.
  test('sends on a phone', async (t) => {
    const r = await rig(t); await r.put({ notes: notes() }); const page = await sized(t, r, { width: 390, height: 844 });
    await page.box.fill('hello'); await page.box.press('Enter'); await until('the message', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['hello']);
  });

  // Pins: with nothing queued, Enter sends no request and adds no line.
  test('with nothing queued does nothing', async (t) => {
    const { r, page } = await start(t); let requests = 0; page.on('request', (q) => { if (q.url().includes('api/submit')) requests++; });
    await page.box.press('Enter'); assert.deepEqual([await after(r, page), requests], [['', []], 0]);
  });

  // Pins: Shift+Enter is a new line.
  test('with Shift starts a new line', async (t) => {
    const { r, page } = await start(t); await page.box.pressSequentially('one'); await page.box.press('Shift+Enter'); await page.box.pressSequentially('two');
    assert.deepEqual(await after(r, page), ['one\ntwo', []]);
    await page.box.press('Enter'); await until('the message', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['one\ntwo']);
  });

  // Pins: a key that is held down sends nothing and adds no line, only a new press does.
  test('held down is not pressed again', async (t) => {
    const { r, page } = await start(t); await page.box.focus(); await page.keyboard.down('Enter'); await page.box.fill('hello'); await page.keyboard.down('Enter');
    assert.deepEqual(await after(r, page), ['hello', []]);
    await page.keyboard.up('Enter'); await page.keyboard.press('Enter'); await until('the message', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['hello']);
  });

  // Pins: the Enter that confirms a word of an input method sends nothing.
  test('during a composition is the input method\'s', async (t) => {
    const { r, page } = await start(t); await page.box.fill('words'); const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 }); await page.keyboard.press('Enter'); await settle(); assert.deepEqual(r.cc.prompts(), []);
    await ime.send('Input.insertText', { text: 'か' }); await page.keyboard.press('Enter'); await until('the message', () => r.cc.prompts().length); assert.match(r.cc.prompts()[0], /か/);
  });

  // Pins: nor does an Enter that the key code alone tells to be an input method's, and it keeps its default.
  test('with the key code of an input method is left alone', async (t) => {
    const { r, page } = await start(t); await page.box.fill('words');
    assert.equal(await page.box.evaluate((e) => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }))), true);
    assert.deepEqual(await after(r, page), ['words', []]);
  });

  // Pins: while a send is on its way Enter sends nothing and adds no line.
  test('during a send does nothing', async (t) => {
    const { r, page } = await start(t); await page.box.fill('hello'); let release; r.cc.hooks.prompt = () => new Promise((done) => { release = done; });
    await page.box.press('Enter'); await until('the send', () => release); await page.box.press('End'); await page.box.pressSequentially(' more'); await page.box.press('Enter');
    assert.deepEqual(await after(r, page), ['hello more', ['hello']]);
    release(); await until('what was sent to clear', async () => (await page.box.inputValue()).trim() === 'more'); assert.deepEqual(r.cc.prompts(), ['hello']);
  });

  // Pins: in the other text fields of a surface Enter is a new line.
  test('is a new line in the comment box and in the list of what is to send', async (t) => {
    const { r, page } = await start(t); await aim(page, 'Alpha words.'); await field(page).fill('one'); await field(page).press('End'); await field(page).press('Enter');
    assert.equal(await field(page).inputValue(), 'one\n'); await add(page, 'one'); await count(page).click(); const edit = page.getByLabel(/^Edit: On/); await edit.press('End'); await edit.press('Enter');
    assert.equal(await edit.inputValue(), 'one\n'); await settle(); assert.deepEqual(r.cc.prompts(), []);
  });
});
