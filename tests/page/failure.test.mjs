// Rule: a part that fails in the browser is replaced by a short notice; the rest of the page and all input go on, and the
// conductor hears of it, with the place in the source. What the workshop refuses never replaces what works.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sent, settle, text, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const NOTICE = "This part doesn't work right now. The conductor has been told.";
const good = (word = 'fine') => `export default function Clock() { return <p>Clock is ${word}</p>; }`;
const item = { clock: { kind: 'clock', title: 'Time' } };
const effect = `import { useEffect } from 'react';\nexport default function Clock() {\n  useEffect(() => { null.x; }, []);\n  return <p>Clock is bad</p>;\n}`;

describe('a part that fails', { concurrency: 5 }, () => {
  const FAILS = {
    'in an effect': [item, { components: { Clock: effect } }, /Clock\.tsx:3:\d+: In the user's browser: .*null/],
    'while its file loads': [item, { components: { Clock: `if (typeof document !== 'undefined' && document.body) null.x;\n${good()}` } }, /Clock\.tsx:1:\d+: In the user's browser: .*null/],
    'as a diagram with a mistake': [{ clock: { kind: 'diagram', data: { mermaid: 'graph TD; A--' } } }, {}, /^(- )?clock: In the user's browser: .*line 1/m],
  };
  for (const [how, [items, more, why]] of Object.entries(FAILS)) test(`${how}: the notice in its place, everything else goes on, one message, and a correction draws again`, async (t) => {
    const r = await rig(t); await r.put({ a: text('neighbour'), ...items, w: { kind: 'comment', data: { prompt: 'Why?' } } }, more); await r.cc.turn(r.quiet); await settle();
    const page = await openPage(t, r); await page.getByText(NOTICE).waitFor({ timeout: 15000 });
    await until('the message', () => r.cc.prompts().length); await page.reload(); await page.getByText(NOTICE).waitFor({ timeout: 15000 }); await settle();
    assert.equal(r.cc.prompts().length, 1); assert.match(r.cc.prompts()[0], why); assert.match((await r.quiet()).problems.map((p) => `- ${p}`).join('\n'), why);
    assert.equal(await page.getByText(/TypeError|Cannot read|Parse error/).count(), 0, 'no error text for the user');
    assert.ok(await page.getByText('neighbour').isVisible());
    await page.getByRole('textbox', { name: 'Why?', exact: true }).fill('because'); await page.send(); await until('the answer', () => r.cc.prompts().length === 2);
    await r.put({ clock: { kind: 'clock' } }, { components: { Clock: good('well') } }); await page.getByText('Clock is well').waitFor();
    assert.equal(await page.getByText(NOTICE).count(), 0);
  });
});

test('a version that the workshop refuses leaves the working one, on the page and for the conductor', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Clock: good() } }); const page = await openPage(t, r);
  assert.match((await r.tool('update_surface', { components: { Clock: 'export default function Clock() { return <p>{x.y}</p>; }' } })).error, /Nothing was changed.*Clock\.tsx:1:/s);
  await r.put({ a: text('neighbour') }); await page.getByText('neighbour').waitFor(); await page.getByText('Clock is fine').waitFor();
  assert.match((await r.tool('read_surface', { components: ['Clock'] })).full.components.Clock, /is fine/);
});

test('an error in an event handler is told with its place and changes nothing on the page', async (t) => {
  const r = await rig(t);
  await r.put(item, { components: { Clock: `export default function Clock() {\n  return <button onClick={() => { throw new Error('clicked wrong'); }}>Press</button>;\n}` } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Press' }).click();
  const told = await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length ? p.join('\n') : null; });
  assert.match(told, /Clock\.tsx:2:\d+: .*clicked wrong/);
  assert.ok(await page.getByRole('button', { name: 'Press' }).isVisible());
});

test('what a component keeps with useKept and useDraft survives a new version, which appears at once, also while the user types in it', async (t) => {
  const r = await rig(t);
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
  await page.evaluate(() => { window.gaps = 0; new MutationObserver(() => { if (document.body.textContent.includes('Loading…')) window.gaps++; }).observe(document.body, { childList: true, subtree: true }); });
  await r.put(undefined, { components: { Clock: V(2) } }); await page.getByText('version 2').waitFor();
  assert.equal(await page.evaluate(() => window.gaps), 0, 'one version gives way to the next, with nothing between');
  assert.equal(await page.getByLabel('Name').inputValue(), 'half a na');
  assert.ok(await page.getByRole('button', { name: 'opened' }).isVisible());
});

test('a component is styled by its own classes beside the shipped ones, one that uses another draws the version its item has, and the page is never without a sheet', async (t) => {
  const r = await rig(t);
  await r.put({ card: { kind: 'card-of', data: {} } }, { components: { Clock: good('one'), CardOf: `import Clock from '@surface/components/Clock';\nimport { Button } from '@surface/ui';\nexport default () => <div className="mt-[41px]" data-testid="box"><Clock /><Button>Go</Button></div>;` } });
  const page = await openPage(t, r); await page.getByText('Clock is one').waitFor();
  const margin = () => page.getByTestId('box').evaluate((e) => getComputedStyle(e).marginTop); assert.equal(await margin(), '41px');
  await page.evaluate(() => {
    const count = () => [...document.querySelectorAll('link[data-surface]')].filter((l) => l.sheet).length; // loaded
    window.fewest = count(); new MutationObserver(() => { window.fewest = Math.min(window.fewest, count()); }).observe(document.head, { childList: true });
  });
  await r.put(undefined, { components: { Clock: good('two') } }); await page.getByText('Clock is two').waitFor();
  assert.equal(await margin(), '41px'); assert.equal(await page.evaluate(() => window.fewest), 1);
});

test('data from a file follows the file; content that does not draw leaves what was there', async (t) => {
  const r = await rig(t); const page = await openPage(t, r);
  const { file } = r.file('rows.json', '[{"n":"one"}]'); const write = (n) => r.file('rows.json', JSON.stringify([{ n }]));
  await r.put({ r: { kind: 'rows', files: { rows: file } } }, { components: { Rows: 'export default ({ data }) => <p>rows: {data.rows.map((x) => x.n.toUpperCase()).join()}</p>;' } });
  await page.getByText('rows: ONE').waitFor();
  write(5); await until('the bad content to be told', async () => (await r.quiet()).problems.length); assert.ok(await page.getByText('rows: ONE').isVisible());
  write('two'); await page.getByText('rows: TWO').waitFor();
});

test('while the plugin is down the list keeps what it had and says so, and it goes on by itself afterwards', async (t) => {
  const r = await rig(t); const page = await openPage(t, r); const again = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.goto(r.url); await page.getByText('Demo').waitFor();
  await page.route('**/api/surfaces', (route) => route.fulfill({ status: 503, json: { error: 'plugin is not running' } }));
  await again(); await page.getByRole('alert').getByText('The plugin cannot be reached').waitFor(); assert.ok(await page.getByText('Demo').isVisible());
  await page.unroute('**/api/surfaces'); await again(); await page.getByRole('alert').waitFor({ state: 'detached' }); assert.ok(await page.getByText('Demo').isVisible());
});

test('a stylesheet that fails to load leaves the one before it, and the conductor hears of it', async (t) => {
  const r = await rig(t); const page = await openPage(t, r); await page.route('**/c/page-*.css', (route) => route.abort());
  await r.put(item, { components: { Clock: good() } }); await page.getByText('Clock is fine').waitFor();
  const told = await until('the problem', async () => { const p = (await r.quiet()).problems; return p.length ? p.join('\n') : null; });
  assert.match(told, /stylesheet .*could not be loaded/); assert.equal(await page.evaluate(() => [...document.querySelectorAll('link[data-surface]')].filter((l) => l.sheet).length), 1);
});

test('the conductor is told of a part that fails also when the plugin could not be reached at that moment', async (t) => {
  const r = await rig(t); await r.put(item, { components: { Clock: effect } }); let tries = 0;
  const page = await openPage(t, r, { init: (p) => p.route('**/api/failed', (route) => (++tries === 1 ? route.abort() : route.continue())) });
  await page.getByText(NOTICE).waitFor(); const told = await until('the problem', async () => (await r.quiet()).problems.join('\n')); assert.match(told, /Clock\.tsx:3/); assert.ok(tries > 1);
});

test('a Refresh that fails says so', async (t) => {
  const r = await rig(t); r.cc.hooks.http = (req) => (/\/location$/.test(req.url) ? { body: { system: 'box', path: '/x' } } : req.url === '/api/exec' ? { body: { exitCode: 0, stdout: Buffer.from('1 5\nhello').toString('base64') } } : null);
  await r.put({ n: { kind: 'text', files: { text: { project: 'far', path: 'n.md' } } } }); const page = await openPage(t, r); await page.getByText('hello').waitFor();
  await page.route('**/api/refresh', (route) => route.abort()); await page.getByRole('button', { name: 'Refresh' }).click(); await page.getByRole('alert').getByText('The plugin could not be reached').waitFor();
});

const NEVER = 'https://lib.example/never.js';
const LEFT = {
  'a part that fails': ['**/api/failed', { components: { Clock: effect } }, /Clock\.tsx:3/],
  'a library that does not come': [NEVER, { components: { Clock: `import { useLibrary } from '@surface/kit';\nexport default function Clock() { const { status } = useLibrary('${NEVER}'); return <p>Clock {status}</p>; }` } }, /never\.js could not be loaded/],
  'a stylesheet that does not come': ['**/c/page-*.css', { components: { Clock: good() } }, /stylesheet .*could not be loaded/],
};
for (const [what, [url, more, says]] of Object.entries(LEFT)) test(`${what}: told to the conductor of its surface, also when the user has gone to another one by then`, async (t) => {
  const r = await rig(t); r.cc.others.push({ id: 'inst-2', sessionId: 'sess2', status: 'idle', mode: 'bypassPermissions', conducted: false, awaitingUser: null, awaitingUserSource: null });
  await r.tool('update_surface', { surface: 'other', title: 'Other one', ...sent({ a: text('the other surface') }) }, { sessionId: 'sess2' });
  const page = await openPage(t, r); let left = false; const held = [];
  await page.route(url, (route) => { if (!left) held.push(route); else if (url.endsWith('failed')) route.continue(); else route.abort(); });
  await r.put(item, more); await until('the request', () => held.length);
  await page.evaluate(() => { history.pushState(null, '', '.'); dispatchEvent(new PopStateEvent('popstate')); });
  await page.getByText('Other one').click(); await page.getByText('the other surface').waitFor();
  left = true; for (const route of held) await route.abort();
  const heard = { sess1: '', sess2: '' }; const listen = async () => { for (const [sessionId, surface] of [['sess1', 'demo'], ['sess2', 'other']]) heard[sessionId] += (await r.tool('read_surface', { surface }, { sessionId })).problems.join('\n'); return heard.sess1 || heard.sess2; };
  await until('the problem', listen); assert.match(heard.sess1, says); assert.equal(heard.sess2, '');
});
