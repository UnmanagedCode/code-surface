// Rule: a surface is empty. What is on it is what the conductor put there, drawn from edge to edge if it wants that; any
// component can send, point, open the session and finish; and what goes wrong with a send is said even where no item says it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { block, plan, rig as plain, sent, settle, text, until } from '../rig.mjs';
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
  const [, enter, sendThis] = useDraft('fields', useAddress());
  const press = (value) => { enter({ label: 'Go on?', value }); sendThis(); };
  return <div className="p-6" data-testid="verdict"><button onClick={() => press('Yes')}>Yes</button> <button onClick={() => press('No')}>No</button> <button onClick={send}>All</button>${status ? '<SendStatus />' : ''}</div>;
}`;
/** The one in the instructions, word for word. */
const GUIDE_VERDICT = [...fs.readFileSync(new URL('../../conventions/use-a-surface.md', import.meta.url), 'utf8').matchAll(/```tsx\n([\s\S]*?)```/g)].map((m) => m[1]).find((s) => s.includes('function Verdict'));
const ASK = `import { useAddress, useDraft } from '@surface/kit';
export default function Ask({ data }) { const [, enter, sendThis] = useDraft('fields', useAddress());
  return <button className="m-4 block" onClick={() => { enter({ label: data.q, value: 'Yes' }); sendThis(); }}>Yes to {data.q}</button>; }`;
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
    await r.put({ s: strip, b: bar }); await page.locator('[data-dock] footer').waitFor();
    const [f, top, low] = [await box(), await page.locator('[data-dock] header').boundingBox(), await page.locator('[data-dock] footer').boundingBox()];
    assert.ok(Math.abs(f.y - top.height) < 1 && Math.abs(f.y + f.height - low.y) < 1 && f.width === size.width, JSON.stringify([f, top, low]));
  });

  // Pins: the strip and the bar are at the edges wherever they stand in `order`, and cover no field that gets the focus.
  test(`the strip and the bar dock at the edges, also with an item sent after them, and hide no focused field${at(size)}`, async (t) => {
    const r = await plain(t, { items: { b: bar, a: note, s: strip } }); await r.put({ later: text('sent later') });
    const page = await openPage(t, r, size); const box = (l) => l.boundingBox();
    const docked = async () => {
      const [top, low] = [await box(page.locator('[data-dock] header')), await box(page.locator('[data-dock] footer'))];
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
    const last = await box(page.locator('.item[data-ref=n13]')); assert.ok(last.y + last.height <= (await box(page.locator('[data-dock] footer'))).y, 'the last item can be scrolled free of the bar');
  });

  // Pins: a component written as for any page is drawn as on any page: it keeps its height on a long surface, and its width.
  test(`what scrolls, clips or only draws another kind keeps its height on a long page, and a centred page its width${at(size)}`, async (t) => {
    const lines = Array.from({ length: 15 }, (_, i) => `Line ${i}`); const body = `{${JSON.stringify(lines)}.map((l) => <p key={l} className="whitespace-nowrap">{l} {'wide '.repeat(60)}</p>)}`;
    const Root = (cls) => `export default () => <div data-testid="${cls}" className="${cls}">${body}</div>;`;
    const table = { columns: [{ id: 'n', label: 'N' }], rows: lines.map((n, i) => ({ id: `r${i}`, n })) };
    const r = await plain(t); await r.put({ s: { kind: 'side' }, c: { kind: 'clip' }, d: { kind: 'only', data: table }, w: { kind: 'wide' }, long: text(Array(60).fill('A line.').join('\n\n')), b: bar },
      { components: { Side: Root('m-2 overflow-x-auto rounded border'), Clip: Root('overflow-hidden'), Wide: 'export default () => <div data-testid="page" className="mx-auto max-w-3xl p-4">short</div>;', Only: `import { Draw } from '@surface/kit';\nexport default ({ data }) => <Draw kind="table" data={data} />;` } });
    const page = await openPage(t, r, size); await page.getByTestId('page').waitFor();
    assert.ok(await page.locator('main').evaluate((m) => m.scrollHeight > 2 * m.clientHeight), 'the page is long');
    for (const id of ['m-2 overflow-x-auto rounded border', 'overflow-hidden']) assert.ok(await page.getByTestId(id).evaluate((e) => e.clientHeight >= 15 * 20 && e.scrollHeight <= e.clientHeight), id);
    assert.ok((await page.locator('.item[data-ref=d] .overflow-x-auto').boundingBox()).height > 15 * 20, 'the table is whole');
    assert.equal((await page.getByTestId('page').boundingBox()).width, Math.min(768, size.width));
  });

  // Pins: a bar or strip of the agent, written with `Dock`, is right on a short and on a long page, and hides nothing.
  test(`an own bar and strip in a Dock are at the edges on a short and on a long page, and hide nothing${at(size)}`, async (t) => {
    const Own = `import { Dock } from '@surface/kit';
export default () => <><p>in the page</p><Dock><div data-testid="low" className="border-t p-6">my bar <input aria-label="Mine" /></div></Dock><Dock edge="top"><div data-testid="high" className="border-b p-6">my strip</div></Dock></>;`;
    const r = await plain(t); await r.put({ o: { kind: 'own' } }, { components: { Own } }); await r.put({ later: text('sent later') });
    const page = await openPage(t, r, { ...size, wait: false }); const box = (id) => page.getByTestId(id).boundingBox(); await page.getByText('sent later').waitFor();
    const docked = async () => { const [h, l] = [await box('high'), await box('low')]; assert.deepEqual([h.x, h.y, h.width, l.x, Math.round(l.y + l.height), l.width], [0, 0, size.width, 0, size.height, size.width]); return [h.height, l.y]; };
    const inView = async (l) => { const [from, to] = await docked(); const b = await l.boundingBox(); assert.ok(b.y >= from - 1 && b.y + b.height <= to + 1, JSON.stringify([b, from, to])); };
    await inView(page.getByText('in the page')); await inView(page.getByText('sent later'));
    await r.put({ ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`n${i}`, { kind: 'comment', data: { prompt: `Question ${i}` } }])), end: { kind: 'last' } }, { components: { Last: 'export default () => <p>the last line</p>;' } });
    await page.getByText('the last line').waitFor(); await docked(); await page.locator('main').evaluate((m) => { m.scrollTop = m.scrollHeight; }); await inView(page.getByText('the last line'));
    let reached = 0; await page.locator('main').evaluate((m) => { m.scrollTop = 0; }); await page.getByRole('textbox', { name: 'Question 0', exact: true }).focus();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 25; i++) { await page.keyboard.press(key); if (await page.evaluate(() => document.activeElement.matches('main textarea'))) { reached++; await inView(page.locator('main textarea:focus')); } }
    assert.ok(reached > 20, `${reached} fields were reached`);
  });

  // Pins: Point can name what is docked, though it is drawn outside of its item.
  test(`Point names the item of a docked element${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ o: { kind: 'own', title: 'My bar' }, b: bar }, { components: { Own: `import { Dock } from '@surface/kit';\nexport default () => <Dock><p>the total</p></Dock>;` } });
    const page = await openPage(t, r, size); await press(page, 'Point'); await page.getByText('the total').click(); await page.getByText('On “the total” in My bar').waitFor();
  });

  // Pins: one status for a surface that has a bar, whoever else can say it; and it is the one that is always in view.
  test(`beside a bar another SendStatus does not say the same again${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict' }, b: bar }, { components: { Verdict: VERDICT() } }); const page = await openPage(t, r, size);
    r.cc.hooks.prompt = () => 'refuse'; await press(page, 'Yes'); await page.locator('footer').getByRole('alert').waitFor(); await settle(); assert.equal(await alert(page).count(), 1);
    r.cc.hooks.prompt = null; await press(page, 'Send again'); await page.locator('footer').getByText('Waiting for the next update').waitFor(); await settle();
    assert.equal(await page.getByText('Waiting for the next update').count(), 1); assert.equal(await page.locator('.message').count(), 0);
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

  // Pins: a decision takes along every note that is queued when it is pressed, except what was the reason for the refusal.
  for (const own of [false, true]) test(`Approve without this takes along a note made after the refusal, ${own ? 'without' : 'with'} a bar${at(size)}`, async (t) => {
    const rows = (name) => ({ kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: name }] } });
    const r = await plain(t, { items: { tab: rows('Loss'), n: note, ...(own ? {} : { b: bar }) } }); await r.cc.turn(() => r.cc.plan(block(sent({ p: plan('Archive it') })))); await settle();
    const page = await openPage(t, r, { ...size, wait: false }); await page.getByLabel('Tick Loss').click(); await r.put({ tab: rows('Theft') }); await page.getByText('Theft', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^Approve with 1/ }).click(); await alert(page).getByText('“Loss” changed').waitFor(); assert.deepEqual(r.cc.acts(), []);
    await noteOf(page).fill('mind the backup'); await press(page, 'Approve without this'); await until('the approval', () => r.cc.prompts().length);
    assert.match(r.cc.prompts()[0], /mind the backup/); assert.doesNotMatch(r.cc.prompts()[0], /Loss|Theft/); await until('the note to be sent', async () => await noteOf(page).inputValue() === '');
  });

  // Pins: a decision that did not arrive stays named, whatever else is sent, until the user decides again, dismisses it or has another plan.
  for (const own of [false, true]) test(`an approval that did not arrive stays named when something else is sent, ${own ? 'without' : 'with'} a bar${at(size)}`, async (t) => {
    const r = await plain(t); await r.put(own ? { v: { kind: 'verdict' } } : { b: bar }, own ? { components: { Verdict: VERDICT(false) } } : {});
    const present = async (title) => { await r.cc.turn(() => r.cc.plan(block(sent({ p: { ...plan(title), title: `Plan: ${title}` } })))); await settle(); await page.getByText(title, { exact: true }).waitFor(); };
    const page = await openPage(t, r, { ...size, wait: false }); const approve = () => page.getByRole('button', { name: /^Approve( with|$)/ }).click();
    const listed = () => alert(page).locator('li span').allInnerTexts(); const named = (title) => [`Approve: Plan: ${title}`];
    const fails = async () => { await page.route('**/api/submit', (route) => route.abort()); await approve(); await alert(page).getByText('could not be reached').waitFor(); await page.unroute('**/api/submit'); };
    const sends = async (go) => { const was = r.cc.prompts().length; await go(); await until('the message', () => r.cc.prompts().length > was); await alert(page).getByText('Not sent yet').waitFor(); await settle(); };
    await present('Archive it'); await fails(); assert.deepEqual(await listed(), named('Archive it'));
    await sends(own ? () => press(page, 'Yes') : async () => { await page.box.fill('and this'); await page.send(); }); assert.deepEqual(await listed(), named('Archive it'));
    await page.getByLabel('Dismiss what was not sent: Approve').click(); await alert(page).waitFor({ state: 'detached' });

    await present('Copy it'); await page.locator('.step .comment-btn').first().click(); await page.locator('.step textarea').fill('mind this'); await fails(); assert.equal((await listed()).length, 2);
    await sends(() => (own ? press(page, 'All') : page.send())); assert.deepEqual(await listed(), named('Copy it'));
    await present('Drop it'); await alert(page).waitFor({ state: 'detached' });

    await fails(); await approve(); await alert(page).waitFor({ state: 'detached' }); assert.ok(r.cc.acts().length);
  });

  // Pins: a table row of an agent's own is named by Point from any of its cells, with nothing added to the table.
  test(`Point on any cell of a Part as a table row names the row${at(size)}`, async (t) => {
    const Rows = `import { Part } from '@surface/kit';
export default ({ data }) => <table><tbody>{data.rows.map((r) => <Part as="tr" key={r.id} id={r.id} label={r.name}><td>{r.name}</td><td>{r.at}</td></Part>)}</tbody></table>;`;
    const r = await plain(t); await r.put({ services: { kind: 'services', data: { rows: [{ id: 'a', name: 'Billing', at: 'eu-west' }, { id: 'b', name: 'Search', at: 'us-east' }] } }, b: bar }, { components: { Services: Rows } });
    const page = await openPage(t, r, size); assert.equal(await page.locator('main tr').first().evaluate((e) => e.children.length), 2); assert.equal(await page.locator('main .comment-btn').count(), 0);
    await press(page, 'Point'); await page.getByText('us-east').click(); await page.getByText('On “us-east” in Search').waitFor(); await page.getByLabel('Your comment', { exact: true }).fill('why there?'); await press(page, 'Add');
    await page.send(); await until('the comment', () => r.cc.prompts().length); assert.match(r.cc.prompts()[0], /"us-east" in Search \(services\/b\): why there\?/);
  });

  // Pins: the button an agent copies from the instructions sends the press and nothing else, also with a comment on the same element.
  test(`the Verdict of the instructions sends only the press, not a comment being written on it${at(size)}`, async (t) => {
    const r = await plain(t); await r.put({ v: { kind: 'verdict', title: 'Verdict', data: { question: 'Go on?' } }, b: bar }, { components: { Verdict: GUIDE_VERDICT } });
    const page = await openPage(t, r, size); await press(page, 'Point'); await page.locator('.item[data-ref=v] > div').click({ position: { x: 5, y: 5 } });
    await page.getByLabel('Your comment', { exact: true }).fill('half a thou'); await press(page, 'Add'); await press(page, 'Yes');
    await until('the answer', () => r.cc.prompts().length); await settle(); assert.deepEqual(r.cc.prompts(), ['"Go on?" (v): Yes']);
    await press(page, '1 to send'); assert.equal(await page.getByLabel(/^Edit: On/).inputValue(), 'half a thou');
  });

  // Pins: what did not arrive stays named, whatever else is sent or fails, until it is sent or removed.
  test(`each press that did not arrive stays visible until it is sent or removed, also when another went through${at(size)}`, async (t) => {
    const r = await plain(t); await r.put(Object.fromEntries(['one', 'two', 'three'].map((k) => [k, { kind: 'ask', data: { q: k } }])), { components: { Ask: ASK } });
    const page = await openPage(t, r, { ...size, wait: false }); const missing = async () => (await alert(page).locator('li b').allInnerTexts()).sort();
    r.cc.hooks.prompt = () => 'refuse'; await press(page, 'Yes to one'); await until('one', async () => (await missing()).length === 1);
    await press(page, 'Yes to two'); await until('both', async () => (await missing()).length === 2); assert.deepEqual(await missing(), ['one', 'two']);
    r.cc.hooks.prompt = null; let was = r.cc.prompts().length; await press(page, 'Yes to three'); await until('the third', () => r.cc.prompts().length > was);
    await alert(page).getByText('Not sent yet').waitFor(); assert.deepEqual(await missing(), ['one', 'two']);
    await page.getByLabel('Remove what was not sent: one').click(); await until('it to go', async () => (await missing()).length === 1); assert.deepEqual(await missing(), ['two']);
    was = r.cc.prompts().length; await press(page, 'Send again'); await until('the rest', () => r.cc.prompts().length > was); await alert(page).waitFor({ state: 'detached' });
    assert.deepEqual(r.cc.prompts().slice(was), ['"two" (two): Yes']);
  });

  // Pins: Send again sends the very words that were refused; words that were changed are an ordinary draft.
  test(`Send again sends exactly what was refused, and what was changed since is no longer refused${at(size)}`, async (t) => {
    const other = { kind: 'comment', data: { prompt: 'And else?' } };
    const r = await plain(t, { items: { n: note, o: other, b: bar } }); const page = await openPage(t, r, size); const again = page.getByRole('button', { name: 'Send again' });
    r.cc.hooks.prompt = () => 'refuse'; await page.box.fill('the old words'); await page.send(); await again.waitFor();
    await page.box.fill(''); await alert(page).waitFor({ state: 'detached' }); await page.box.fill('the new words'); await settle(); assert.equal(await alert(page).count(), 0);
    await noteOf(page).fill('kept as it was'); await page.send(); await again.waitFor(); await page.box.fill('newer words');
    r.cc.hooks.prompt = null; const was = r.cc.prompts().length; await again.click(); await until('it to go', () => r.cc.prompts().length > was); await alert(page).waitFor({ state: 'detached' });
    assert.deepEqual(r.cc.prompts().slice(was), [`"${QUEUED}" (n): kept as it was`]); assert.equal(await page.box.inputValue(), 'newer words');
  });

  // Pins: where it is unknown whether it arrived, the page does not offer to send it a second time.
  test(`a send that may have arrived has no Send again: it says to check the session, and keeps what was entered${at(size)}`, async (t) => {
    const r = await plain(t, { items: { n: note, b: bar } }); const page = await openPage(t, r, size); await noteOf(page).fill('once');
    r.cc.hooks.prompt = () => 'arrive-unconfirmed'; await page.send(); await alert(page).getByText('Check the session').waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('button', { name: /^Send (again|without)/ }).count(), 0); assert.equal(await alert(page).getByRole('button', { name: 'Open the session' }).count(), 1);
    assert.equal(await noteOf(page).inputValue(), 'once'); await settle(); assert.equal(r.cc.prompts().length, 1);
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
    const r = await plain(t, { items: { a: text('neighbour') } }); await r.put({ v: { kind: 'verdict' }, mine: { kind: 'mine' } }, { components: { Verdict: VERDICT(), Mine: `import { useEffect } from 'react'; import { Dock } from '@surface/kit';\nexport default () => { useEffect(() => { null.x; }, []); return <Dock><footer>my bar</footer></Dock>; };` } });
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
    await page.getByText('On “Worker”').waitFor(); assert.equal(await page.locator('iframe').count(), 0); await page.getByLabel('Your comment', { exact: true }).fill('why'); await press(page, 'Add');
    await press(page, 'Mine'); assert.match(await src(), /focus=sess1/); await page.getByText('Demo beside sess1').waitFor({ state: 'attached' }); await press(page, 'Close');
    await press(page, 'Worker'); assert.match(await src(), /focus=w1/); await press(page, 'Close');
    await press(page, 'Finish'); await page.getByText('Demo is done').waitFor(); assert.equal(r.view().finished, true);
    await press(page, 'Reopen'); await until('it to be open', () => !r.view().finished);
    await press(page, 'List'); await page.getByRole('heading', { name: 'Code Surface' }).waitFor(); assert.doesNotMatch(page.url(), /s=demo/);
  });

  // Pins: an agent can start from the shown source: it compiles as it is, looks the same and works the same.
  test(`the shown source of message-bar and top-strip, sent as own components, looks and sends like the original${at(size)}`, async (t) => {
    const r = await withBars(t, { items: { n: note } }); const source = async (name) => (await r.tool('search_library', { name, source: true })).matches[0].source;
    const look = async (page) => { await noteOf(page).fill('words'); await page.getByText('1 to send').click(); await page.mouse.move(size.width / 2, size.height / 2); await page.evaluate(() => document.activeElement.blur()); await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      return page.locator('[data-dock] *').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return { tag: e.tagName, x: b.x, y: b.y, width: b.width, height: b.height, ...Object.fromEntries([...s].map((k) => [k, s.getPropertyValue(k)])) }; })); };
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
  const Mine = `import { Dock, send, SendStatus, useQueue } from '@surface/kit';
import { Button, Input } from '@surface/ui';
export default function Mine() { const { text, setText, entries } = useQueue();
  return <Dock><div data-ui><SendStatus />
    <ul>{entries.map((e) => <li key={e.section + e.key}>{[e.section, e.ref, e.label, e.says, e.old ? 'old' : 'new'].join('; ')} <button aria-label={'Edit ' + e.section} onClick={() => e.edit(e.says + '!')}>+</button><button aria-label={'Drop ' + e.section} onClick={e.remove}>x</button></li>)}</ul>
    <Input aria-label="Ask" value={text} onChange={(e) => setText(e.target.value)} /><Button onClick={() => send((e) => e.section === 'text')}>Ask now</Button><Button onClick={() => send()}>Send all {entries.length}</Button></div></Dock>; }`;
  const rows = (name) => ({ kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: name }] } });
  const r = await plain(t, { items: { n: note, tab: rows('Loss') } }); await r.put({ mine: { kind: 'mine' } }, { components: { Mine } });
  const page = await openPage(t, r, { wait: false }); const lines = async () => (await page.locator('li').allInnerTexts()).map((s) => s.split(' +')[0]);
  await noteOf(page).fill('fine'); await page.getByLabel('Tick Loss').click(); await page.getByLabel('Ask').fill('And now?');
  assert.deepEqual(await lines(), ['text; ; Message; And now?; new', 'ticks; tab/a; Loss; Ticked; new', `fields; n; ${QUEUED}; fine; new`]);
  await page.getByLabel('Edit fields').click(); await until('the field', async () => await noteOf(page).inputValue() === 'fine!');
  await press(page, 'Ask now'); await until('the message', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['And now?']);
  await r.put({ tab: rows('Theft') }); await page.getByText('Loss; Ticked; old').waitFor(); await press(page, 'Send all 2'); await alert(page).getByText('“Loss” changed').waitFor();
  await page.getByLabel('Drop ticks').click(); await alert(page).getByText('Not sent yet').waitFor(); assert.match(await alert(page).innerText(), /fine!/);
  await press(page, 'Send all 1'); await until('the rest', () => r.cc.prompts().length === 2); await alert(page).waitFor({ state: 'detached' }); assert.equal(r.cc.prompts()[1], `"${QUEUED}" (n): fine!`);
});
