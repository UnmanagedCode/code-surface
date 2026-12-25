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
  assert.match((await r.tool('update_surface', { components: { Clock: effect('for (;;) {}') } })).error, /never finished drawing/);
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
  await r.put(undefined, { components: { Clock: good('two') } });
  await page.getByText('Clock is two').waitFor();
  assert.equal(await padding(), before);
  assert.equal(await page.locator('link[data-surface]').count(), 1);
});
