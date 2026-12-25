// Rule: a surface is empty. What is on it is what the conductor put there, drawn from edge to edge if it wants that; any
// component can send, point, open the session and finish; and what goes wrong with a send is said even where no item says it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rig as plain, settle, text, until } from '../rig.mjs';
import { openPage, rig as withBars } from './browser.mjs';

const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const at = ({ width }) => ` at ${width} px`;
const bare = (page) => page.locator('main').waitFor();
const strip = { kind: 'top-strip' }; const bar = { kind: 'message-bar' };
const QUEUED = 'What do you think?';
const note = { kind: 'comment', data: { prompt: QUEUED } };
const noteOf = (page) => page.getByRole('textbox', { name: QUEUED, exact: true });
const alert = (page) => page.getByRole('alert');
/** Two buttons that send at once, and one that sends all. `status`: it says itself what became of it. */
const VERDICT = (status = true) => `import { send, SendStatus, useAddress, useDraft } from '@surface/kit';
export default function Verdict() {
  const ref = useAddress(); const [, enter] = useDraft('fields', ref);
  const press = (value) => { enter({ label: 'Go on?', value }); send((e) => e.ref === ref); };
  return <div className="p-6" data-testid="verdict"><button onClick={() => press('Yes')}>Yes</button> <button onClick={() => press('No')}>No</button> <button onClick={send}>All</button>${status ? '<SendStatus />' : ''}</div>;
}`;
/** A row that a press ticks and sends at once. */
const TICK = `import { Part, send, SendStatus, useAddress, useDraft } from '@surface/kit';
function Go({ name }) { const ref = useAddress(); const [, tick] = useDraft('ticks', ref); const [, say] = useDraft('fields', ref + '/why');
  return <><button onClick={() => { tick({ label: name }); send((e) => e.section === 'ticks'); }}>Do {name}</button><button onClick={() => { say({ label: 'Why', value: 'because' }); }}>Say why</button><button onClick={() => send((e) => e.section === 'fields')}>Send why</button></>; }
export default ({ data }) => <div data-testid="rows">{data.rows.map((r) => <Part key={r.id} id={r.id} label={r.name}><Go name={r.name} /></Part>)}<SendStatus /></div>;`;
/** Holds back the page's next submit until `go()`, so that something can change under it. */
const hold = (page) => page.evaluate(() => { const real = window.fetch; window.fetch = async (u, o) => { if (String(u).endsWith('submit')) { window.fetch = real; await new Promise((go) => { window.go = go; }); } return real(u, o); }; });
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();

for (const size of SIZES) {
  // Pins: the page adds nothing of its own.
  test(`a surface without items shows nothing${at(size)}`, async (t) => {
    const r = await plain(t); const page = await openPage(t, r, { ...size, wait: false }); await bare(page); await settle();
    assert.equal((await page.locator('body').innerText()).trim(), '');
    const seen = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && e.getClientRects().length).filter((e) => {
      const s = getComputedStyle(e); const b = e.getBoundingClientRect(); const clear = (c) => c === 'rgba(0, 0, 0, 0)';
      return b.width && b.height && (!clear(s.backgroundColor) || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) || s.boxShadow !== 'none' || ['IMG', 'SVG', 'BUTTON', 'INPUT', 'TEXTAREA', 'IFRAME'].includes(e.tagName.toUpperCase()));
    }).map((e) => e.outerHTML.slice(0, 80)));
    assert.deepEqual(seen, []);
  });

  // Pins: an agent's component gets no frame, and can have the whole screen; beside a strip and a bar it has the rest.
  test(`a component with h-full has the whole screen, without a card, a title or a comment button${at(size)}`, async (t) => {
    const r = await plain(t); const page = await openPage(t, r, { ...size, wait: false });
    await r.put({ f: { kind: 'full', title: 'A title' } }, { components: { Full: 'export default () => <div className="h-full bg-muted" data-testid="full">mine</div>;' } });
    const box = () => page.getByTestId('full').boundingBox(); await page.getByTestId('full').waitFor();
    assert.deepEqual(await box(), { x: 0, y: 0, ...size });
    assert.equal((await page.locator('body').innerText()).trim(), 'mine'); assert.equal(await page.locator('main button, main section').count(), 0);
    await r.put({ s: strip, b: bar }); await page.locator('.composer').waitFor();
    const [f, top, low] = [await box(), await page.locator('.top').boundingBox(), await page.locator('.composer').boundingBox()];
    assert.ok(Math.abs(f.y - top.height) < 1 && Math.abs(f.y + f.height - low.y) < 1 && f.width === size.width, JSON.stringify([f, top, low]));
  });

  // Pins: the strip and the bar are at the edges wherever they stand in `order`, and cover no field that gets the focus.
  test(`the strip and the bar dock at the edges, also with an item sent after them, and hide no focused field${at(size)}`, async (t) => {
    const r = await plain(t, { items: { b: bar, a: note, s: strip } }); await r.put({ later: text('sent later') });
    const page = await openPage(t, r, size); const box = (l) => l.boundingBox();
    const docked = async () => {
      const [top, low] = [await box(page.locator('.top')), await box(page.locator('.composer'))];
      assert.deepEqual([top.x, top.y, top.width, low.x, Math.round(low.y + low.height), low.width], [0, 0, size.width, 0, size.height, size.width]); return [top.height, low.y];
    };
    const [from, to] = await docked(); const later = await box(page.getByText('sent later')); assert.ok(later.y >= from && later.y + later.height <= to, 'short: the later item is between them');
    await r.put(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`n${i}`, { kind: 'comment', data: { prompt: `Question ${i}` } }]))); await page.getByRole('textbox', { name: 'Question 13', exact: true }).waitFor();
    await docked(); await noteOf(page).focus(); let reached = 0;
    const covered = () => page.evaluate(() => { const e = document.activeElement; const b = e.getBoundingClientRect(); return [[b.left + 5, b.top + 3], [b.left + 5, b.bottom - 3]].filter(([x, y]) => !e.contains(document.elementFromPoint(x, y))).length; });
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 40; i++) {
      await page.keyboard.press(key);
      if (await page.evaluate(() => document.activeElement.matches('section.item textarea'))) { reached++; assert.equal(await covered(), 0, `${key} ${i}`); }
    }
    assert.ok(reached > 20, `${reached} fields were reached`); await docked();
    await page.locator('main').evaluate((m) => { m.scrollTop = m.scrollHeight; }); await docked();
    const last = await box(page.locator('.item[data-ref=n13]')); assert.ok(last.y + last.height <= (await box(page.locator('.composer'))).y, 'the last item can be scrolled free of the bar');
  });

  // Pins: a direct send is one draft sent alone.
  test(`a press that sends at once sends only itself; the rest stays queued and goes with the next send${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict' }, n: note }, { components: { Verdict: VERDICT() } });
    const page = await openPage(t, r, { ...size, wait: false }); await noteOf(page).fill('not yet'); await press(page, 'Yes');
    await until('the answer', () => r.cc.prompts().length); await page.getByTestId('verdict').getByText('Waiting for the next update').waitFor();
    assert.deepEqual(r.cc.prompts(), ['"Go on?" (v): Yes']); assert.equal(await noteOf(page).inputValue(), 'not yet');
    await press(page, 'All'); await until('the rest', () => r.cc.prompts().length === 2);
    assert.equal(r.cc.prompts()[1], `"${QUEUED}" (n): not yet`);
    await until('the queue to be empty', async () => await noteOf(page).inputValue() === '');
  });

  // Pins: a direct send keeps the promise of the queue that nothing goes out twice.
  test(`a press whose reply was lost, pressed again, is sent once${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict' } }, { components: { Verdict: VERDICT() } });
    const page = await openPage(t, r, { ...size, wait: false }); let lost = false;
    await page.route('**/api/submit', async (route) => { if (lost) return route.continue(); lost = true; await route.fetch(); return route.abort(); });
    await press(page, 'Yes'); await alert(page).getByText('could not be reached').waitFor();
    const answered = page.waitForResponse('**/api/submit'); await press(page, 'Yes'); assert.equal((await (await answered).json()).repeated, true);
    await alert(page).waitFor({ state: 'detached' }); assert.equal(r.cc.prompts().length, 1);
  });

  // Pins: a direct send keeps the rule for what has changed: a tick is refused, words go out marked.
  test(`a tick sent at once on a row that changed meanwhile is refused where it was pressed; words go out marked${at(size)}`, async (t) => {
    const rows = (name) => ({ kind: 'rows', data: { rows: [{ id: 'a', name }] } });
    const r = await plain(t); await r.put({ x: rows('Archive') }, { components: { Rows: TICK } });
    const page = await openPage(t, r, { ...size, wait: false }); await press(page, 'Say why'); await hold(page); await press(page, 'Do Archive');
    await r.put({ x: rows('Delete') }); await page.getByRole('button', { name: 'Do Delete' }).waitFor(); await page.evaluate(() => window.go());
    await page.getByTestId('rows').getByRole('alert').getByText('“Archive” changed').waitFor(); assert.deepEqual(r.cc.prompts(), []);
    assert.equal(await page.locator('.message').count(), 0);
    await press(page, 'Send why'); await until('the words', () => r.cc.prompts().length);
    assert.deepEqual(r.cc.prompts(), ['"Why" (x/a/why) [written about an earlier version of it]: because']);
  });

  // Pins: a refusal is said once, in the component if it can and else by the page, above everything; and it can be made good there.
  for (const status of [true, false]) test(`a refused press ${status ? 'says so in its component' : 'without a SendStatus is said by the page, above everything'}, and Send again delivers it once${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict' }, n: note, ...(status ? {} : { over: { kind: 'over' } }) }, { components: { Verdict: VERDICT(status), Over: 'export default () => <div data-testid="over" style={{ position: "fixed", inset: "40% 0 0 0", zIndex: 9999, background: "teal" }}>over all</div>;' } });
    const page = await openPage(t, r, { ...size, wait: false }); await noteOf(page).fill('not yet'); r.cc.hooks.prompt = () => 'refuse'; await press(page, 'No');
    await (status ? page.getByTestId('verdict') : page.locator('.message')).getByRole('alert').getByText('Nothing was sent').waitFor(); assert.equal(await alert(page).count(), 1);
    r.cc.hooks.prompt = null; const was = r.cc.prompts().length; await press(page, 'Send again');
    await until('it to go', () => r.cc.prompts().length > was); await alert(page).waitFor({ state: 'detached' });
    assert.deepEqual(r.cc.prompts().slice(was), ['"Go on?" (v): No']); assert.equal(await noteOf(page).inputValue(), 'not yet');
  });

  // Pins: the page says that a turn failed, and nothing that the user has no part in.
  test(`without a SendStatus the page shows a notice, which opens the session, and not that the session has ended${at(size)}`, async (t) => {
    const r = await plain(t, { items: { a: text('hello') } }); const page = await openPage(t, r, { ...size, wait: false }); await page.getByText('hello').waitFor();
    const message = page.locator('.message'); const fail = async () => { await r.cc.turn(r.quiet); await settle(); r.cc.set({ status: 'turn' }); r.cc.end({ isError: true, subtype: 'error_during_execution' }); };
    await fail(); await message.getByText('The last turn failed').waitFor(); await press(page, 'Open the session');
    assert.match(await page.locator('iframe').getAttribute('src'), /\?focus=sess1&in=surface$/); await press(page, 'Close');
    await press(page, 'Dismiss'); await message.waitFor({ state: 'detached' });
    await fail(); await message.waitFor(); await r.quiet(); await message.waitFor({ state: 'detached' });
    r.cc.set({ status: 'exited' }); await until('the page to be told', () => r.view().problem); await settle();
    assert.equal(await message.count(), 0); assert.equal((await page.locator('body').innerText()).trim(), 'hello');
  });

  // Pins: a bar of the agent that breaks costs only the bar.
  test(`an own bar that throws in an effect leaves the notice in its place and the rest working, and is told once${at(size)}`, async (t) => {
    const r = await plain(t, { items: { a: text('neighbour') } }); await r.put({ v: { kind: 'verdict' }, mine: { kind: 'mine' } }, { components: { Verdict: VERDICT(), Mine: `import { useEffect } from 'react';\nexport default () => { useEffect(() => { null.x; }, []); return <footer className="sticky bottom-0">my bar</footer>; };` } });
    await r.cc.turn(r.quiet); await settle();
    const page = await openPage(t, r, { ...size, wait: false }); await page.locator('.item[data-ref=mine]').getByText("This part doesn't work right now").waitFor();
    await until('the message', () => r.cc.prompts().length); await settle(); assert.equal(r.cc.prompts().length, 1); assert.match(r.cc.prompts()[0], /Mine\.tsx:2:/);
    r.cc.end(); assert.ok(await page.getByText('neighbour').isVisible()); await press(page, 'Yes'); await until('the answer', () => r.cc.prompts().length === 2);
  });

  // Pins: what the strip and the bar can do, any component can.
  test(`a component of the agent points, opens the session, goes to the list, finishes and reopens${at(size)}`, async (t) => {
    const Own = `import { finish, openSession, reopen, showList, usePoint, useSurface } from '@surface/kit';
export default () => { const [on, set] = usePoint(); const { finished, dialog, title } = useSurface((s) => ({ finished: s.finished, dialog: s.dialog, title: s.title }));
  return <div><p>{title}{finished ? ' is done' : ''}{dialog ? ' beside ' + dialog : ''}</p><button data-ui onClick={() => set(!on)}>{on ? 'Stop' : 'Start'}</button><button onClick={openSession}>Mine</button><button onClick={() => openSession('w1')}>Worker</button><button data-ui onClick={finish}>Finish</button><button onClick={reopen}>Reopen</button><button onClick={showList}>List</button></div>; };`;
    const r = await plain(t, { items: { a: text('point here') } }); await r.put({ o: { kind: 'own' } }, { components: { Own } });
    const page = await openPage(t, r, { ...size, wait: false }); const src = () => page.locator('iframe').getAttribute('src');
    await press(page, 'Start'); await press(page, 'Stop'); await press(page, 'Start'); await press(page, 'Worker'); // it is named, not used
    await page.getByText('On “Worker”').waitFor(); assert.equal(await page.locator('iframe').count(), 0); await page.getByLabel('Your comment', { exact: true }).fill('why'); await press(page, 'Done');
    await press(page, 'Mine'); assert.match(await src(), /focus=sess1/); await page.getByText('Demo beside sess1').waitFor({ state: 'attached' }); await press(page, 'Close');
    await press(page, 'Worker'); assert.match(await src(), /focus=w1/); await press(page, 'Close');
    await press(page, 'Finish'); await page.getByText('Demo is done').waitFor(); assert.equal(r.view().finished, true);
    await press(page, 'Reopen'); await until('it to be open', () => !r.view().finished);
    await press(page, 'List'); await page.getByRole('heading', { name: 'Code Surface' }).waitFor(); assert.doesNotMatch(page.url(), /s=demo/);
  });

  // Pins: an agent can start from the shown source: it compiles as it is, looks the same and works the same.
  test(`the shown source of message-bar and top-strip, sent as own components, looks and sends like the original${at(size)}`, async (t) => {
    const r = await withBars(t, { items: { n: note } }); const source = async (name) => (await r.tool('search_library', { name })).matches[0].source;
    const look = async (page) => { await noteOf(page).fill('words'); await page.getByText('1 to send').click(); await page.mouse.move(size.width / 2, size.height / 2); await page.evaluate(() => document.activeElement.blur()); await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      return page.locator('.top, .top *, .composer, .composer *').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return { tag: e.tagName, x: b.x, y: b.y, width: b.width, height: b.height, ...Object.fromEntries([...s].map((k) => [k, s.getPropertyValue(k)])) }; })); };
    const theirs = await look(await openPage(t, r, size));
    assert.deepEqual((await r.put({ 'the-top': { kind: 'own-strip' }, 'the-bar': { kind: 'own-bar' } }, { components: { OwnBar: await source('message-bar'), OwnStrip: await source('top-strip') } })).problems, []);
    const page = await openPage(t, r, size); const mine = await look(page);
    assert.ok(theirs.length > 15); assert.equal(mine.length, theirs.length);
    assert.deepEqual(mine.flatMap((m, i) => [...new Set([...Object.keys(m), ...Object.keys(theirs[i])])].filter((k) => m[k] !== theirs[i][k]).map((k) => `${i} ${m.tag} ${k}: ${m[k]}, not ${theirs[i][k]}`)), []);
    await page.box.fill('and this'); await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], `and this\n\n"${QUEUED}" (n): words`);
    await press(page, 'Finish'); await page.getByText('This surface is finished').waitFor(); assert.equal(await page.box.count(), 0);
  });

  // Pins: a finished surface without a strip leaves nobody stuck, and loses nothing.
  test(`finished without a strip nothing can be sent, and Reopen in the list brings it back with its drafts${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict' }, n: note }, { components: { Verdict: VERDICT(false) } });
    const page = await openPage(t, r, { ...size, wait: false }); await noteOf(page).fill('kept'); await r.tool('update_surface', { finished: true });
    await until('it to be closed', () => noteOf(page).isDisabled()); await press(page, 'Yes'); await page.locator('.message').getByText('This surface is finished').waitFor(); assert.deepEqual(r.cc.prompts(), []);
    await page.goto(r.url); const button = page.getByRole('button', { name: 'Reopen Demo' });
    await r.tool('update_surface', { surface: 'next', title: 'Next' }); await button.click(); await alert(page).getByText('working on the surface "next"').waitFor(); assert.equal(r.view().finished, true);
    await r.tool('update_surface', { finished: true }); await button.click(); await until('it to be open', () => !r.view().finished); await button.waitFor({ state: 'detached' });
    await page.getByText('Demo').click(); await until('the draft', async () => await noteOf(page).inputValue() === 'kept');
    await press(page, 'All'); await until('the message', () => r.cc.prompts().length); assert.match(r.cc.prompts()[0], /: kept$/);
  });
}

// Pins: what `useQueue` says and does is enough for a bar of one's own.
test('an own bar shows, edits and removes what is queued, and sends the message alone', async (t) => {
  const Mine = `import { send, SendStatus, useQueue } from '@surface/kit';
import { Button, Input } from '@surface/ui';
export default function Mine() { const { text, setText, entries } = useQueue();
  return <div className="sticky bottom-0 order-last mt-auto" data-ui><SendStatus />
    <ul>{entries.map((e) => <li key={e.section + e.key}>{[e.section, e.ref, e.label, e.says, e.old ? 'old' : 'new'].join('; ')} <button aria-label={'Edit ' + e.section} onClick={() => e.edit(e.says + '!')}>+</button><button aria-label={'Drop ' + e.section} onClick={e.remove}>x</button></li>)}</ul>
    <Input aria-label="Ask" value={text} onChange={(e) => setText(e.target.value)} /><Button onClick={() => send((e) => e.section === 'text')}>Ask now</Button><Button onClick={() => send()}>Send all {entries.length}</Button></div>; }`;
  const rows = (name) => ({ kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: name }] } });
  const r = await plain(t, { items: { n: note, tab: rows('Loss') } }); await r.put({ mine: { kind: 'mine' } }, { components: { Mine } });
  const page = await openPage(t, r, { wait: false }); const lines = async () => (await page.locator('li').allInnerTexts()).map((s) => s.split(' +')[0]);
  await noteOf(page).fill('fine'); await page.getByLabel('Tick Loss').click(); await page.getByLabel('Ask').fill('And now?');
  assert.deepEqual(await lines(), ['text; ; Message; And now?; new', 'ticks; tab/a; Loss; Ticked; new', `fields; n; ${QUEUED}; fine; new`]);
  await page.getByLabel('Edit fields').click(); await until('the field', async () => await noteOf(page).inputValue() === 'fine!');
  await press(page, 'Ask now'); await until('the message', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['And now?']);
  await r.put({ tab: rows('Theft') }); await page.getByText('Loss; Ticked; old').waitFor(); await press(page, 'Send all 2'); await alert(page).getByText('“Loss” changed').waitFor();
  await page.getByLabel('Drop ticks').click(); await alert(page).waitFor({ state: 'detached' });
  await press(page, 'Send all 1'); await until('the rest', () => r.cc.prompts().length === 2); assert.equal(r.cc.prompts()[1], `"${QUEUED}" (n): fine!`);
});
