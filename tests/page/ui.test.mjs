// Rule: a component can use every component of `@surface/ui`, in the theme's colours, or bring its own version of one;
// a page without such a component loads none of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choice, plan, text, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const SEVEN = `import { useAddress, useDraft } from '@surface/kit';
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, Popover, PopoverContent, PopoverTrigger, Progress, RadioGroup, RadioGroupItem, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@surface/ui';
const useField = (name, label) => { const ref = useAddress() + '/' + name; const [d, set] = useDraft('fields', ref); return [d?.value, (value) => set({ ref, label, value })]; };
export default function Seven() {
  const [store, setStore] = useField('store', 'Store'); const [copy, setCopy] = useField('copy', 'Nightly copy');
  return <div>
    <Select value={store ?? ''} onValueChange={setStore}><SelectTrigger aria-label="Store"><SelectValue placeholder="Pick one" /></SelectTrigger><SelectContent><SelectItem value="sqlite">SQLite</SelectItem><SelectItem value="files">Files</SelectItem></SelectContent></Select>
    <Switch aria-label="Nightly copy" checked={copy ?? false} onCheckedChange={setCopy} />
    <Popover><PopoverTrigger asChild><Button>Why</Button></PopoverTrigger><PopoverContent>Because it is fast</PopoverContent></Popover>
    <Tabs defaultValue="a"><TabsList><TabsTrigger value="a">First</TabsTrigger><TabsTrigger value="b">Second</TabsTrigger></TabsList><TabsContent value="a">On the first</TabsContent><TabsContent value="b">On the second</TabsContent></Tabs>
    <Collapsible><CollapsibleTrigger>More</CollapsibleTrigger><CollapsibleContent>The details</CollapsibleContent></Collapsible>
    <RadioGroup defaultValue="s"><RadioGroupItem value="s" aria-label="Small" /><RadioGroupItem value="l" aria-label="Large" /></RadioGroup>
    <Progress value={40} aria-label="Done" />
  </div>;
}`;

// Pins: everything in the set works and has the theme's colours, and what is entered with it is sent.
test('the components of @surface/ui work in light and in dark, and what is entered with them goes out', async (t) => {
  const r = await rig(t);
  assert.deepEqual((await r.put({ s: { kind: 'seven' } }, { components: { Seven: SEVEN } })).problems, []);
  const page = await openPage(t, r);
  const background = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
  const themed = () => page.evaluate(() => { const e = document.body.appendChild(document.createElement('i')); e.style.background = 'var(--popover)'; const v = getComputedStyle(e).backgroundColor; e.remove(); return v; });
  const seen = [];
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.getByRole('combobox', { name: 'Store' }).click();
    assert.equal(await background(page.getByRole('listbox')), await themed(), `select, ${colorScheme}`);
    await page.getByRole('option', { name: 'Files' }).click();
    await page.getByRole('button', { name: 'Why' }).click();
    const popover = page.getByRole('dialog').filter({ hasText: 'Because it is fast' });
    assert.equal(await background(popover), await themed(), `popover, ${colorScheme}`);
    seen.push(await themed());
    await page.keyboard.press('Escape'); await popover.waitFor({ state: 'detached' });
  }
  assert.notEqual(seen[0], seen[1], 'the two themes differ');
  await page.getByRole('tab', { name: 'Second' }).click(); await page.getByText('On the second').waitFor();
  await page.getByRole('button', { name: 'More' }).click(); await page.getByText('The details').waitFor();
  await page.getByRole('radio', { name: 'Large' }).click(); assert.ok(await page.getByRole('radio', { name: 'Large' }).isChecked());
  await page.getByRole('progressbar', { name: 'Done' }).waitFor();
  await page.getByRole('switch', { name: 'Nightly copy' }).click();
  await page.send();
  await until('the message', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /"Store" \(s\/store\): files/); assert.match(r.cc.prompts()[0], /"Nightly copy" \(s\/copy\): true/);
  assert.deepEqual((await r.quiet()).problems, []);
});

// Pins: in Point mode a tap names an element and never uses it, also one that acts when it is pressed and not when it is clicked.
test('pointing at a select or a tab comments on it, and neither opens nor switches it', async (t) => {
  const r = await rig(t); await r.put({ s: { kind: 'seven' } }, { components: { Seven: SEVEN } });
  const page = await openPage(t, r);
  for (const [target, quote] of [[page.getByRole('combobox', { name: 'Store' }), 'Pick one'], [page.getByRole('tab', { name: 'Second' }), 'Second']]) {
    await page.getByRole('button', { name: 'Point' }).click(); await target.click();
    await page.getByLabel('Your comment', { exact: true }).fill('this one'); await page.getByText(`On “${quote}”`).waitFor();
    assert.equal(await page.getByRole('listbox').count(), 0); await page.getByText('On the first').waitFor();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
});

// Pins: what the set is built on can be imported too, so the shown source of a component works as an agent's own.
test('a component sent as the source that search_library shows looks and works like the original', async (t) => {
  const r = await rig(t);
  const { source } = (await r.tool('search_library', { name: 'switch' })).matches[0];
  const Both = `import * as ui from '@surface/ui';\nimport { Switch as Own } from '@surface/components/Switch';\nexport default () => <><ui.Switch aria-label="theirs" /><Own aria-label="mine" /></>;`;
  const Low = `import { useEffect, useState } from 'react';\nimport { createPortal } from 'react-dom';\nimport { cva } from 'class-variance-authority';
const tone = cva('p-1', { variants: { tone: { loud: 'text-destructive' } } });
export default () => { const [on, setOn] = useState(false); useEffect(() => setOn(true), []); return on && createPortal(<b className={tone({ tone: 'loud' })}>outside the card</b>, document.body); };`;
  assert.deepEqual((await r.put({ b: { kind: 'both' }, l: { kind: 'low' } }, { components: { Switch: source, Both, Low } })).problems, []);
  const page = await openPage(t, r);
  const [theirs, mine] = ['theirs', 'mine'].map((name) => page.getByRole('switch', { name }));
  const look = (l) => l.evaluate((e) => [e, e.firstElementChild].map((x) => { const s = getComputedStyle(x); return Object.fromEntries([...s].map((k) => [k, s.getPropertyValue(k)])); }));
  await mine.waitFor(); assert.deepEqual(await look(mine), await look(theirs));
  for (const s of [theirs, mine]) { await s.click(); assert.ok(await s.isChecked()); }
  assert.equal(await page.locator('body > b.text-destructive').innerText(), 'outside the card');
  assert.deepEqual((await r.quiet()).problems, []);
});

// Pins: a component file can give others several components, so the source of one with parts works unchanged, and stays live.
test('the source of tabs, sent unchanged, is imported by another component and used; a new version of it shows at once', async (t) => {
  const r = await rig(t);
  const { source } = (await r.tool('search_library', { name: 'tabs' })).matches[0];
  const use = (from) => `import { Tabs, TabsContent, TabsList, TabsTrigger } from '${from}';\nexport default () => <Tabs defaultValue="a"><TabsList><TabsTrigger value="a">First</TabsTrigger><TabsTrigger value="b">Second</TabsTrigger></TabsList><TabsContent value="a">one</TabsContent><TabsContent value="b">two</TabsContent></Tabs>;`;
  assert.deepEqual((await r.put({ t: { kind: 'theirs' }, m: { kind: 'mine' } }, { components: { Tabs: source, Theirs: use('@surface/ui'), Mine: use('@surface/components/Tabs') } })).problems, []);
  const page = await openPage(t, r); const [theirs, mine] = ['t', 'm'].map((n) => page.locator(`.item[data-ref=${n}]`));
  const look = (l) => l.locator('[data-slot]').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); return [e.dataset.slot, ...[...s].map((k) => s.getPropertyValue(k))]; }));
  await mine.getByText('one').waitFor(); assert.deepEqual(await look(mine), await look(theirs));
  await mine.getByRole('tab', { name: 'Second' }).click(); await mine.getByText('two').waitFor();
  await r.put(undefined, { components: { Tabs: source.replace('rounded-lg bg-muted', 'rounded-none bg-muted') } });
  await until('the new version', () => mine.getByRole('tablist').evaluate((e) => getComputedStyle(e).borderRadius === '0px'));
  assert.deepEqual((await r.quiet()).problems, []);
});

// Pins: what the comments in the kit say is enough for a table of one's own: comments in a cell, ticks under the item's title.
test('in a table of an agent, a Part in a cell keeps the columns in line, and ticked rows go out under the title', async (t) => {
  const r = await rig(t);
  const Rows = `import { Part, useAddress, useDraft } from '@surface/kit';
const Tick = ({ id, name }) => { const [on, set] = useDraft('ticks', useAddress() + '/' + id); return <input type="checkbox" aria-label={'Tick ' + name} checked={!!on} onChange={() => set(on ? null : { label: name })} />; };
export default ({ data }) => <table><thead><tr><th>Use</th><th>Name</th><th>Days</th></tr></thead><tbody>{data.rows.map((x) => <tr key={x.id}><td><Tick {...x} /></td><td><Part id={x.id} label={x.name}>{x.name}</Part></td><td>{x.days}</td></tr>)}</tbody></table>;`;
  await r.put({ k: { kind: 'rows', title: 'Risks', data: { rows: [{ id: 'a', name: 'Lock-in', days: 3 }, { id: 'b', name: 'Data loss', days: 1 }] } } }, { components: { Rows } });
  const page = await openPage(t, r, { width: 390 });
  await page.getByRole('button', { name: 'Comment on Lock-in' }).click(); await page.getByLabel('Your comment on Lock-in').fill('why?');
  const lefts = await page.locator('.item tr').evaluateAll((rows) => rows.map((tr) => [...tr.children].map((c) => Math.round(c.getBoundingClientRect().left))));
  assert.deepEqual([lefts.length, lefts[0].length, lefts[1], lefts[2]], [3, 3, lefts[0], lefts[0]]);
  await page.getByLabel('Tick Data loss').click(); await page.send(); await until('the message', () => r.cc.prompts().length);
  assert.equal(r.cc.prompts()[0], 'On "Lock-in" (k/a): why?\n\nTicked in "Risks" (k): Data loss');
});

// Pins: only a component that imports the set loads it. `Menubar` is a part of Radix that nothing here uses.
test('a page with built-in kinds only loads neither the set nor the rest of Radix', async (t) => {
  const r = await rig(t, { items: { a: text('a'), q: choice(), p: plan(), c: { kind: 'comment', data: { prompt: 'Why?' } }, s: { kind: 'session-dialog', data: { label: 'Watch' } }, d: { kind: 'diagram', data: { mermaid: 'graph TD; A-->B' } }, tab: { kind: 'table', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'Row' }] } } } });
  const scripts = [];
  const page = await openPage(t, r, { init: (p) => { p.on('response', (res) => { if (res.request().resourceType() === 'script') scripts.push(res.text().then((code) => ({ url: res.url(), code }))); }); } });
  await page.locator('.diagram svg').waitFor();
  const all = await Promise.all(scripts); assert.ok(all.length > 5);
  assert.deepEqual(all.filter(({ code }) => /select-content|Menubar/.test(code)).map(({ url }) => url), []);
});
