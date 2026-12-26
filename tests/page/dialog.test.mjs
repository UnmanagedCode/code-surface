// Rule: a Dialog lies over the whole surface and under the page's own layers, takes the focus and gives it back, and says itself
// what became of a press in it. What it holds is part of the item: its comments, marks and drafts work as on the page.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { until } from '../rig.mjs';
import { browser, openPage, rig } from './browser.mjs';

const ALL = 'Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger';
const IMPORTS = `import { useState } from 'react';
import { Card, Part, useAddress, useDraft } from '@surface/kit';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@surface/ui';
import { ${ALL} } from '@surface/components/Dialog';
function Field({ label }) { const ref = useAddress() + '/' + label.toLowerCase(); const [d, set] = useDraft('fields', ref); return <Input aria-label={label} value={d?.value ?? ''} onChange={(e) => set(e.target.value ? { label, value: e.target.value } : null)} />; }
function Now() { const [, enter, sendThis] = useDraft('fields', useAddress() + '/now'); return <Button onClick={() => { enter({ label: 'Ship it?', value: 'Yes' }); sendThis(); }}>Ship now</Button>; }
`;
/** One with a trigger; `side`, texts and parts come from the data. */
const Edit = `${IMPORTS}
export default function Edit({ data, title }) { return <Card title={title}><Dialog>
  <DialogTrigger asChild><Button>{data.open ?? 'Edit'}</Button></DialogTrigger>
  <DialogContent side={data.side}>
    <DialogHeader><DialogTitle>{data.title ?? 'Edit the step'}</DialogTitle><DialogDescription>{data.text ?? 'What to change.'}</DialogDescription></DialogHeader>
    <Field label="Name" />{(data.steps ?? []).map((s) => <Part key={s.id} id={s.id} label={s.name}><p>{s.name}: {s.text}</p></Part>)}
    <DialogFooter><DialogClose asChild><Button variant="outline">{data.cancel ?? 'Cancel'}</Button></DialogClose><Now /></DialogFooter>
  </DialogContent></Dialog></Card>; }`;
const edit = (data = {}) => ({ kind: 'edit', title: 'Steps', data });
const start = async (t, data, size) => { const r = await rig(t); assert.deepEqual((await r.put({ x: edit(data) }, { components: { Edit } })).problems, []); return { r, page: await openPage(t, r, size) }; };
const dialog = (page, name = 'Edit the step') => page.getByRole('dialog', { name });
const gone = (page, name) => dialog(page, name).waitFor({ state: 'detached' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const focused = (page) => page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.innerText);
const inside = (page) => dialog(page).evaluate((e) => e.contains(document.activeElement));
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

describe('a dialog', { concurrency: 4 }, () => {
  test('opens by its trigger with the focus on its content, keeps Tab in it, and each way to close gives the focus back', async (t) => {
    const { page } = await start(t); const closes = [() => page.keyboard.press('Escape'), () => button(page, 'Close').click(), () => button(page, 'Cancel').click(), () => page.mouse.click(5, 5)];
    for (const close of closes) {
      await button(page, 'Edit').focus(); await page.keyboard.press('Enter'); await dialog(page).waitFor();
      await until('the focus', () => inside(page)); assert.equal(await page.evaluate(() => document.activeElement.matches('input, button')), false, 'no field has it, so no keyboard comes up');
      const reached = new Set(); for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); assert.ok(await inside(page)); reached.add(await focused(page)); }
      assert.deepEqual([...reached].sort(), ['Cancel', 'Close', 'Name', 'Ship now']);
      await settled(page); await close(); await gone(page); await until('the focus back', async () => await focused(page) === 'Edit');
    }
  });

  test('opened from state, it gives the focus back too, and the one opened last lies on top whatever their order', async (t) => {
    const Two = `${IMPORTS}
export default function Two() { const [sure, setSure] = useState(false); const [open, setOpen] = useState(false); return <><button onClick={() => setOpen(true)}>Rename</button>
  <Dialog open={sure} onOpenChange={setSure}><DialogContent><DialogTitle>Sure?</DialogTitle><Button onClick={() => setSure(false)}>Yes</Button></DialogContent></Dialog>
  <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogTitle>Rename it</DialogTitle><input aria-label="First" autoFocus /><Button onClick={() => setSure(true)}>Delete</Button></DialogContent></Dialog></>; }`;
    const r = await rig(t); await r.put({ x: { kind: 'two' } }, { components: { Two } }); const page = await openPage(t, r);
    await button(page, 'Rename').click(); await dialog(page, 'Rename it').waitFor(); assert.equal(await focused(page), 'First', 'a field that asks for the focus has it');
    await settled(page); await button(page, 'Delete').click(); await dialog(page, 'Sure?').waitFor(); await settled(page);
    await button(page, 'Yes').click(); await gone(page, 'Sure?'); await until('the focus in the first', async () => await focused(page) === 'Delete');
    await page.keyboard.press('Escape'); await gone(page, 'Rename it'); await until('the focus on the page', async () => await focused(page) === 'Rename');
  });

  test('a Select in it opens over it and takes a pick, by mouse and by keyboard', async (t) => {
    const Pick = `${IMPORTS}
export default function Pick() { const [v, set] = useState(''); return <Dialog><DialogTrigger>Open</DialogTrigger><DialogContent><DialogTitle>Edit the step</DialogTitle>
  <Select value={v} onValueChange={set}><SelectTrigger aria-label="Store"><SelectValue placeholder="Pick one" /></SelectTrigger><SelectContent><SelectItem value="a">SQLite</SelectItem><SelectItem value="b">Files</SelectItem></SelectContent></Select></DialogContent></Dialog>; }`;
    const r = await rig(t); await r.put({ x: { kind: 'pick' } }, { components: { Pick } }); const page = await openPage(t, r); await button(page, 'Open').click();
    const store = page.getByRole('combobox', { name: 'Store' }); await store.click(); await page.getByRole('option', { name: 'Files' }).click(); await until('the pick', async () => await store.innerText() === 'Files');
    await until('the focus back in the dialog', () => inside(page)); await store.focus(); await page.keyboard.press('Enter'); await until('the list', async () => await focused(page) === 'Files'); await page.keyboard.press('ArrowUp'); await until('the option', async () => await focused(page) === 'SQLite'); await page.keyboard.press('Enter');
    await until('the other', async () => await store.innerText() === 'SQLite'); assert.equal(await dialog(page).count(), 1);
  });

  test('a refused press is told in it and not behind it, can be sent again there, and the bar tells it once it is closed', async (t) => {
    const { r, page } = await start(t); await button(page, 'Edit').click(); r.cc.hooks.prompt = () => 'refuse'; await button(page, 'Ship now').click();
    await dialog(page).getByRole('alert').waitFor(); assert.equal(await page.locator('[role=alert]').count(), 1);
    await page.keyboard.press('Escape'); await gone(page); await page.locator('footer').getByRole('alert').waitFor(); assert.equal(await page.locator('[role=alert]').count(), 1);
    await button(page, 'Edit').click(); r.cc.hooks.prompt = null; await dialog(page).getByRole('button', { name: 'Send again' }).click();
    await dialog(page).getByText('Waiting for the next update').waitFor(); assert.deepEqual(r.cc.prompts(), Array(2).fill('"Ship it?" (x/now): Yes'), 'the refused one and the one after it'); assert.equal(await page.locator('[role=alert]').count(), 0);
  });

  for (const side of [undefined, 'right']) test(`${side ? 'a panel at the edge' : 'one in the middle'} with long words and many entries fits and scrolls by touch and keys at every width, with its close button in view`, async (t) => {
    const long = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'; const steps = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, name: `Step ${i} ${long}`, text: 'a b c' }));
    const { r } = await start(t, { side, title: `Edit ${long}`, text: long, cancel: `Cancel ${long}`, steps });
    for (const width of [320, 390, 1280]) {
      const context = await (await browser()).newContext({ viewport: { width, height: 700 }, hasTouch: width < 1000 }); t.after(() => context.close()); const page = await openPage(t, r, { context }); const d = page.getByRole('dialog');
      await (width < 1000 ? button(page, 'Edit').tap() : button(page, 'Edit').click()); await d.waitFor(); await settled(page);
      const fits = () => d.evaluate((e) => { const b = e.getBoundingClientRect(); return { on: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight, edge: b.right === innerWidth && b.height === innerHeight,
        out: [...e.querySelectorAll('*')].filter((x) => { const c = x.getBoundingClientRect(); return c.width && !x.closest('.sr-only, .frame') && (c.left < b.left - 1 || c.right > b.right + 1); }).map((x) => x.outerHTML.slice(0, 80)), wide: [...e.querySelectorAll('*'), document.querySelector('main')].filter((x) => x.scrollWidth > x.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(x).overflowX)).length }; });
      assert.deepEqual(await fits(), { on: true, edge: !!side, out: [], wide: 0 }, `${width} px`);
      const title = await page.getByRole('heading', { name: /^Edit D/ }).evaluate((e) => { const range = document.createRange(); range.selectNodeContents(e); return Math.max(...[...range.getClientRects()].map((b) => b.right)); });
      assert.ok(title <= (await button(page, 'Close').boundingBox()).x, 'the title leaves room for the close button');
      const ship = button(page, 'Ship now'); const seen = () => ship.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); });
      assert.equal(await seen(), false); await page.keyboard.press('End'); await until('the end of it', seen); assert.equal(await page.locator('main').evaluate((e) => e.scrollTop), 0, 'the page behind it stays');
      await (width < 1000 ? button(page, 'Close').tap() : button(page, 'Close').click()); await d.waitFor({ state: 'detached' });
    }
  });

  test('it covers the docked bars, and while it is closed nothing lies over the page', async (t) => {
    const { page } = await start(t); const top = (at) => page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('[data-dock=over]'), at);
    const bar = await page.locator('footer').boundingBox(); const points = [[bar.x + 20, bar.y + 10], [10, 10], [500, 400]];
    for (const p of points) assert.equal(await top(p), false); await button(page, 'Edit').click(); await dialog(page).waitFor(); for (const p of points) assert.equal(await top(p), true);
    await page.keyboard.press('Escape'); await gone(page); for (const p of points) assert.equal(await top(p), false); await page.box.fill('still works');
  });

  test('a comment on a part in it goes out under its name, and what was typed is there again after closing and a reload', async (t) => {
    const { r, page } = await start(t, { steps: [{ id: 'one', name: 'Step one', text: 'a' }] }); await button(page, 'Edit').click();
    await page.getByLabel('Name', { exact: true }).fill('Copy it'); await button(page, 'Comment on Step one').click(); await page.getByLabel('Your comment on Step one').fill('too late');
    for (const again of [() => page.keyboard.press('Escape'), () => page.reload()]) { await again(); await gone(page); await button(page, 'Edit').click(); assert.deepEqual([await page.getByLabel('Name', { exact: true }).inputValue(), await page.getByLabel('Your comment on Step one').inputValue()], ['Copy it', 'too late']); }
    await page.keyboard.press('Escape'); await gone(page); await page.send(); await until('the message', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], /"Name" \(x\/name\): Copy it/); assert.match(r.cc.prompts()[0], /"?Step one"? \(x\/one\)[^]*too late/);
  });

  test('a part that changed is marked in it and another is not, and it was seen once the dialog showed it', async (t) => {
    const steps = (text) => ({ steps: [{ id: 'one', name: 'Step one', text }, { id: 'two', name: 'Step two', text: 'same' }] });
    const r = await rig(t); await r.put({ x: edit(steps('a')) }, { components: { Edit } });
    const context = await (await browser()).newContext({ viewport: { width: 1100, height: 800 }, reducedMotion: 'reduce' }); await context.clock.install(); t.after(() => context.close());
    const page = await openPage(t, r, { context }); await button(page, 'Edit').click(); await dialog(page).waitFor(); await r.put({ x: edit(steps('b')) }); await page.getByText('Step one: b').waitFor();
    assert.deepEqual(await dialog(page).locator('[data-mark]').evaluateAll((l) => l.map((e) => [e.dataset.ref, e.dataset.mark])), [['x/one', 'changed']]);
    const changed = page.locator('.count[data-is=changed]'); assert.equal(await changed.count(), 1); await page.mouse.move(300, 300); await page.mouse.move(310, 306); await page.clock.runFor(1700); await until('it to be seen', async () => await changed.count() === 0);
  });

  test('on a finished surface it still opens and closes, without comment buttons', async (t) => {
    const { page } = await start(t, { steps: [{ id: 'one', name: 'Step one', text: 'a' }] }); await button(page, 'Finish').click(); await page.getByText('This surface is finished').waitFor();
    await button(page, 'Edit').click(); await page.getByText('Step one: a').waitFor(); assert.equal(await dialog(page).locator('.comment-btn:visible').count(), 0); await button(page, 'Close').click(); await gone(page);
  });

  test('the session opened beside it can be closed and used after one tap, which closes the dialog', async (t) => {
    const Watch = `import { openSession } from '@surface/kit';\n${IMPORTS}
export default () => <Dialog><DialogTrigger>Edit</DialogTrigger><DialogContent><DialogTitle>Edit the step</DialogTitle><button onClick={() => openSession()}>Watch</button></DialogContent></Dialog>;`;
    const r = await rig(t); await r.put({ x: { kind: 'watch' } }, { components: { Watch } }); const page = await openPage(t, r); await button(page, 'Edit').click(); await settled(page); await button(page, 'Watch').click();
    const session = page.locator('aside.dialog'); await session.waitFor(); const close = await session.locator('button').boundingBox(); const tap = () => page.mouse.click(close.x + 5, close.y + 5);
    await tap(); await gone(page); await session.waitFor(); await tap(); await session.waitFor({ state: 'detached' });
  });
});

test('another side, one that does not cover the page, and a kind "dialog" are refused, also while it is closed', async (t) => {
  const { r } = await start(t); const own = (tag, content = '') => ({ components: { Own: `${IMPORTS}\nexport default () => <Dialog ${tag}><DialogTrigger>Open</DialogTrigger><DialogContent ${content}><DialogTitle>T</DialogTitle></DialogContent></Dialog>;` } });
  for (const [more, says] of [[own('', 'side="left"'), /no side "left".*Give "right"/], [own('modal={false}'), /leave out "modal".*<Dock>/]]) assert.match((await r.tool('update_surface', { surface: 'demo', items: { o: { kind: 'own' } }, ...more })).error, says);
  assert.match((await r.tool('update_surface', { surface: 'demo', items: { o: { kind: 'dialog' } } })).error, /"dialog" has no component as its default export/);
  assert.deepEqual((await r.put({ o: { kind: 'own' } }, own('defaultOpen'))).problems, [], 'one that is open from the start is tried out');
});

test('looked up as "dialog" it gives its source and how to import it', async (t) => {
  const r = await rig(t); const { matches } = await r.tool('search_library', { name: 'dialog' }); assert.equal(matches.length, 1);
  for (const name of ALL.split(', ')) assert.match(matches[0].source, new RegExp(`export (const|function) ${name}\\b`));
  assert.ok((await r.tool('search_library', { query: 'panel at the edge' })).matches.some((m) => m.name === 'dialog'));
});
