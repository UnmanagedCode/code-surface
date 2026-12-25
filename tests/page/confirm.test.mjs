// Rule: a version that only a browser can judge is tried by one visible page. One that fails or hangs is seen by at most
// that page; the last version that worked comes back, for the page and for the rules; and the session hears why.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choice, rig, settle, sleep, text, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const lease = { leaseMs: 1500 };
const good = (word = 'fine') => `export default function Clock() { return <p>Clock is ${word}</p>; }`;
const effect = (body) => `import { useEffect } from 'react';\nexport default function Clock() {\n  useEffect(() => { ${body} }, []);\n  return <p>Clock is bad</p>;\n}`;
const item = { clock: { kind: 'clock', title: 'Time' } };
const neutral = 'This part is not ready yet. The conductor has been told.';
const told = (r) => until('the problem', async () => { const p = (await r.quiet()).problems; return p.length ? p.join('\n') : null; });

test('a component that fails in an effect: the call that sent it says where, and the last one that worked stays', async (t) => {
  const r = await rig(t, { options: lease });
  await r.put(item, { components: { Clock: good() } });
  const page = await openPage(t, r);
  await page.getByText('Clock is fine').waitFor();
  await until('the confirmation', () => !r.view().items.clock.unconfirmed);
  const answer = await r.put(undefined, { components: { Clock: effect('null.x;') } });
  assert.match(answer.problems.join(), /Clock\.tsx:3:\d+: In the user's browser: .*null.*last version that worked/s);
  await page.getByText('Clock is fine').waitFor();
  assert.equal(await page.getByText(/null/).count(), 0, 'no error text for the user');
  assert.equal(r.view().items.clock.last, undefined);
  assert.match((await r.tool('read_surface', { components: ['Clock'] })).full.components.Clock, /is fine/, 'the source went back too');
  // The item that is shown is the one the rules know.
  await r.put({ a: text('neighbour') });
  await page.getByText('neighbour').waitFor();
});

test('with nothing that worked before, the user sees a neutral line and the session is reminded once', async (t) => {
  const r = await rig(t, { options: lease });
  await r.cc.turn(() => r.call(item, { components: { Clock: effect('null.x;') } })); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  const page = await openPage(t, r);
  await page.getByText(neutral).waitFor();
  await until('the reminder', () => r.cc.prompts().length);
  assert.match(r.cc.prompts()[0], /^\[Surface app: automatic message.*does not work.*Clock\.tsx:3/s);
  assert.equal(await page.getByText(/TypeError|Cannot read/).count(), 0);
  r.cc.end(); await settle(); await settle();
  assert.equal(r.cc.prompts().length, 1, 'the turn that the reminder started gets none');
});

test('no reminder for it while a shown question waits', async (t) => {
  const r = await rig(t, { options: lease });
  await r.cc.turn(() => r.call({ ...item, q: choice() }, { components: { Clock: effect('null.x;') } }), () => r.cc.ask([{ question: 'Which store?', options: [{ label: 'SQLite' }, { label: 'Files' }] }])); await settle();
  const page = await openPage(t, r);
  await page.getByText(neutral).waitFor(); await settle();
  assert.deepEqual(r.cc.prompts(), []);
  assert.match(await told(r), /Clock\.tsx/);
});

test('one that hangs in an effect freezes only the first page, also when the backend restarts meanwhile, and is refused when sent again', async (t) => {
  const r = await rig(t, { options: lease });
  await r.put(item, { components: { Clock: good() } });
  const first = await openPage(t, r);
  await until('the confirmation', () => !r.view().items.clock.unconfirmed);
  await first.goto('about:blank');
  await r.put(undefined, { components: { Clock: effect('for (;;) {}') } });
  const frozen = await openPage(t, r, { wait: false });
  await until('the try to start', () => r.app.store.record('demo', 'clock').trying);
  const { port } = r.app;
  await r.stop(); await r.boot(port);
  const second = await openPage(t, r);
  await second.getByText('Clock is fine').waitFor();
  assert.match(await told(r), /did not finish drawing within/);
  await second.reload(); await second.getByText('Clock is fine').waitFor();
  assert.match((await r.tool('update_surface', { components: { Clock: effect('for (;;) {}') } })).error, /did not finish drawing.*send it again and it gets another try/);
  assert.equal((await r.tool('update_surface', { components: { Clock: effect('for (;;) {}') } })).error, undefined, 'one that was marked wrongly can be sent again');
  frozen.context().close().catch(() => {});
});

test('leaving the page in the middle of a try is no failure: the next page tries again', async (t) => {
  const r = await rig(t, { options: { leaseMs: 4000 } });
  await r.put(item, { components: { Clock: good() } });
  const page = await openPage(t, r, { wait: false, init: (p) => p.addInitScript(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).endsWith('api/drawn') ? new Promise(() => {}) : real(u, o)); }) });
  await until('the try to start', () => r.app.store.record('demo', 'clock').trying);
  await page.goto('about:blank');
  await until('the try to be undecided', () => !r.app.store.record('demo', 'clock').trying);
  assert.ok(r.view().items.clock.unconfirmed);
  const next = await openPage(t, r);
  await next.getByText('Clock is fine').waitFor();
  await until('the confirmation', () => !r.view().items.clock.unconfirmed);
  assert.deepEqual((await r.quiet()).problems, []);
});

test('a diagram with a mistake: neutral line, the session hears mermaid\'s reason, and its neighbour goes on working', async (t) => {
  const r = await rig(t, { items: { d: { kind: 'diagram', data: { mermaid: 'graph TD; A--' } }, q: choice() }, options: { leaseMs: 5000 } });
  const page = await openPage(t, r);
  await page.getByText(neutral).waitFor({ timeout: 15000 });
  assert.match(await told(r), /^d: In the user's browser: .*line 1/s);
  await page.getByText('Files').click(); await page.send();
  await until('the answer', () => r.cc.prompts().length); // the neighbour works
});

test('an error in an event handler is reported with its place and changes nothing on the page', async (t) => {
  const r = await rig(t, { options: lease });
  await r.put(item, { components: { Clock: `export default function Clock() {\n  return <button onClick={() => { throw new Error('clicked wrong'); }}>Press</button>;\n}` } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Press' }).click();
  assert.match(await told(r), /Clock\.tsx:2:\d+: .*clicked wrong/);
  assert.ok(await page.getByRole('button', { name: 'Press' }).isVisible());
});

test('state kept with useKept and useDraft survives a new version of the component, which waits until typing stops', async (t) => {
  const r = await rig(t, { options: lease });
  const V = (n) => `import { useAddress, useDraft, useKept } from '@surface/kit';
import { Input } from '@surface/ui';
export default function Clock() {
  const ref = useAddress(); const [open, setOpen] = useKept('open', false); const [f, set] = useDraft('fields', ref);
  return <div><b>version ${n}</b><button onClick={() => setOpen(!open)}>{open ? 'opened' : 'closed'}</button>
    <Input aria-label="Name" value={f?.value ?? ''} onChange={(e) => set({ ref, label: 'Name', value: e.target.value })} /></div>;
}`;
  await r.put({ ...item, a: text('elsewhere') }, { components: { Clock: V(1) } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'closed' }).click();
  await page.getByLabel('Name').fill('half a na');
  const update = r.put(undefined, { components: { Clock: V(2) } });
  await sleep(300);
  await page.keyboard.type('me');
  assert.equal(await page.getByText('version 1').count(), 1, 'not while the user types in it');
  assert.equal(await page.getByLabel('Name').inputValue(), 'half a name');
  await page.box.focus();
  await page.getByText('version 2').waitFor(); await update;
  assert.equal(await page.getByLabel('Name').inputValue(), 'half a name');
  assert.ok(await page.getByRole('button', { name: 'opened' }).isVisible());
});

test('a component is styled by its own classes beside the shipped ones, and one that uses another draws the version its item has', async (t) => {
  const r = await rig(t, { options: lease });
  await r.put({ card: { kind: 'card-of', data: {} } }, { components: { Clock: good('one'), CardOf: `import Clock from '@surface/components/Clock';\nimport { Button } from '@surface/ui';\nexport default () => <div className="mt-[41px]" data-testid="box"><Clock /><Button>Go</Button></div>;` } });
  const page = await openPage(t, r);
  await page.getByText('Clock is one').waitFor();
  assert.equal(await page.getByTestId('box').evaluate((e) => getComputedStyle(e).marginTop), '41px');
  const padding = () => page.getByRole('button', { name: 'Send', exact: true }).evaluate((e) => getComputedStyle(e).paddingLeft);
  const before = await padding();
  await page.evaluate(() => {
    const count = () => [...document.querySelectorAll('link[data-surface]')].filter((l) => l.sheet).length; // loaded
    window.fewest = count(); new MutationObserver(() => { window.fewest = Math.min(window.fewest, count()); }).observe(document.head, { childList: true });
  });
  await r.put(undefined, { components: { Clock: good('two') } });
  await page.getByText('Clock is two').waitFor();
  assert.equal(await padding(), before);
  // The sheet is made again once the new version is confirmed; the old one stays until the new one has loaded.
  await until('the confirmation', () => !r.view().items.card.unconfirmed);
  await until('one sheet', async () => await page.locator('link[data-surface]').count() === 1);
  assert.equal(await page.evaluate(() => window.fewest), 1, 'never without a sheet');
});

// Rule: a page that is not on screen hangs nothing: the watch stops while it is hidden or folded, and goes on when it is back.
const LIB = 'https://cdn.example/slow.js';
const loads = (body) => ({ components: { Clock: `import { useLibrary } from '@surface/kit';\nexport default () => { const { lib, status } = useLibrary('${LIB}'); ${body} return <div>{status}{lib && <p>Clock is loaded</p>}</div>; };` } });
/** The page in a frame that can be folded, as cc shows it. `answer()` lets the library arrive. */
async function framed(t, r) {
  let answer; const held = new Promise((done) => { answer = done; });
  const page = await openPage(t, r, { wait: false, init: async (p) => {
    await p.route('**/host', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe style="width:900px;height:700px" src="${r.url}?s=demo"></iframe>` }));
    await p.route(LIB, async (route) => { await held; return route.fulfill({ body: 'export default 1;', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); });
    const { goto } = p; p.goto = () => goto.call(p, `${r.url}host`);
  } });
  return { page, answer, frame: page.frameLocator('iframe'), fold: (on) => page.locator('iframe').evaluate((e, v) => { e.style.display = v ? 'none' : ''; }, on) };
}
const record = (r) => r.app.store.record('demo', 'clock');
for (const early of [true, false]) test(`a component that is ${early ? 'sent' : 'waiting for a download'} while the page is folded is tried when it is back, and is not taken for a hang`, async (t) => {
  const r = await rig(t, { options: { leaseMs: 700 }, items: { a: text('here') } });
  const { frame, fold, answer } = await framed(t, r); await frame.getByText('here').waitFor();
  if (early) await fold(true);
  await r.put(item, loads(''));
  if (!early) { await frame.getByText('Loading…').first().waitFor(); await fold(true); }
  answer(); await sleep(2500);
  assert.deepEqual([!!record(r).unconfirmed, !!record(r).failed, r.app.store.state('demo').hung ?? []], [true, false, []]);
  await fold(false); await frame.getByText('Clock is loaded').waitFor();
  await until('the confirmation', () => !record(r).unconfirmed);
  assert.deepEqual((await r.quiet()).problems, []);
});

test('one that loops once the folded page is back is still caught', async (t) => {
  const r = await rig(t, { options: { leaseMs: 1000 }, items: { a: text('here') } });
  const { frame, fold, answer } = await framed(t, r); await frame.getByText('here').waitFor();
  await fold(true); await r.put(item, loads('if (lib) for (;;) {}')); answer(); await sleep(1500);
  assert.ok(!record(r).failed);
  await fold(false).catch(() => {});
  await until('it to be given up', () => record(r).failed, 8000);
  assert.equal(r.app.store.state('demo').hung.length, 1);
});

test('a tab that goes to the background in the middle of a try is not blamed, even if the browser stops it there', async (t) => {
  const r = await rig(t, { options: { leaseMs: 700 }, items: { a: text('here') } });
  // Headless pages are never hidden: this one says that it is, and gets no frames, as in the background.
  const page = await openPage(t, r, { init: (p) => p.addInitScript(() => {
    let hidden = false; const real = window.requestAnimationFrame; const held = [];
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.requestAnimationFrame = (f) => (hidden ? held.push(f) : real(f));
    window.hide = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); if (!v) held.splice(0).forEach((f) => real(f)); };
    const { fetch } = window; window.fetch = (u, o) => (hidden ? new Promise(() => {}) : fetch(u, o));
    window.hideAt = (word) => { const w = setInterval(() => { if (document.body.innerText.includes(word)) { clearInterval(w); window.hide(true); } }, 1); };
  }) });
  await page.evaluate(() => window.hideAt('Clock is fine'));
  await r.put(item, { components: { Clock: good() } }); await sleep(2000);
  assert.ok(!record(r).failed); assert.equal(r.app.store.state('demo').hung, undefined);
  await page.evaluate(() => window.hide(false));
  await until('the confirmation', () => !record(r).unconfirmed);
});

test('a second download that takes longer than the first is no hang', async (t) => {
  const r = await rig(t, { options: { leaseMs: 700 } });
  await r.put(item, { components: { Clock: `import { useLibrary } from '@surface/kit';\nexport default () => { const a = useLibrary('https://cdn.example/a.js'); const b = useLibrary('https://cdn.example/b.js'); return <p>{a.lib && 'first'} {b.lib && 'second'}</p>; };` } });
  const page = await openPage(t, r, { init: (p) => p.route(/^https:/, async (route) => { await sleep(route.request().url().endsWith('b.js') ? 2500 : 100); return route.fulfill({ body: 'export default 1;', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); }) });
  await page.getByText('first second').waitFor(); await until('the confirmation', () => !record(r).unconfirmed);
  assert.deepEqual((await r.quiet()).problems, []);
});

// Rule: an item keeps its file's content in every version that is on screen, and follows the file whatever was tried before.
test('while a new version of a component is tried and fails, the last one keeps its file data, and later data still appears', async (t) => {
  const r = await rig(t, { options: lease }); const page = await openPage(t, r);
  const { file } = r.file('rows.json', '[{"n":"one"}]'); const write = (n) => r.file('rows.json', JSON.stringify([{ n }]));
  const rows = (effect, draw = '') => ({ components: { Rows: `import { useEffect } from 'react';\nexport default function Rows({ data }) {\n  useEffect(() => { ${effect} }, []);\n  return <p className="mt-[41px]">rows: {data.rows.map((x) => x.n${draw}).join()}</p>;\n}` } });
  await r.put({ r: { kind: 'rows', files: { rows: file } } }, rows('')); await page.getByText('rows: one').waitFor();
  const { problems } = await r.put(undefined, rows("throw new Error('on purpose');"));
  assert.equal(problems.length, 1, problems.join('\n')); assert.match(problems[0], /on purpose/);
  await page.getByText('rows: one').waitFor();
  await r.put(undefined, rows('', '.toUpperCase()')); await page.getByText('rows: ONE').waitFor(); await until('the confirmation', () => !r.view().items.r.unconfirmed);
  write(5); await sleep(300); write('two'); await page.getByText('rows: TWO').waitFor();
  assert.equal(await page.getByText('rows: TWO').evaluate((e) => getComputedStyle(e).marginTop), '41px', 'and keeps its style');
});
