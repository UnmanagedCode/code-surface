// Rule: what a component says of a session is what cc says now, with how long only where that was seen to begin, and nothing
// at all without a component that asks for it. It never touches what the user has entered, or a mark.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choice, settle, text, until } from '../rig.mjs';
import { openPage, rig, sentLine } from './browser.mjs';

/** What the line says after the time of the send. */
const says = async (page) => (await sentLine(page).innerText()).replace(/^Sent .*?\. /, '');
const line = (page, want) => until(`the line to read “${want}”`, async () => (await sentLine(page).count()) === 1 && (await says(page)) === want);
const send = async (page, words = 'go on') => { await page.box.fill(words); await page.send(); };
const clocked = () => { let ahead = 0; return { options: { now: () => Date.now() + ahead }, pass: (ms) => { ahead += ms; } }; };
const sessionStatus = (sessions) => ({ kind: 'session-status', title: 'Who is at work', data: { sessions } });
const entry = (page, id) => page.locator(`[data-ref="x/${id}"]`);
const state = (page, id) => entry(page, id).locator('.session-state').innerText().then((t) => t.replace(/\s+/g, ' ').trim());
const shows = (page, id, want) => until(`${id} to read “${want}”`, async () => (await state(page, id)) === want);

test('the line after a send says what the conductor does, until the conductor updates', async (t) => {
  const r = await rig(t); const page = await openPage(t, r);
  await send(page); await line(page, 'Working, under 1 min');
  r.cc.set({ status: 'idle', awaitingWake: true }); await line(page, 'On a worker, under 1 min');
  r.cc.set({ backgroundRuns: [{ runId: 'run1' }] }); await line(page, 'On a program, under 1 min');
  r.cc.set({ awaitingWake: false, backgroundRuns: [], waitingOnJob: true }); await line(page, 'On a job, under 1 min');
  r.cc.set({ waitingOnJob: false, awaitingUser: 'question' }); await line(page, 'Waiting on you, under 1 min');
  await r.quiet(); await until('the line to go', async () => (await sentLine(page).count()) === 0);
});

test('of a conductor that stopped with the send unanswered the line says so, while a component says “Idle”', async (t) => {
  const r = await rig(t, { items: { x: sessionStatus([{ id: 'me', name: 'Conductor' }]) } }); const page = await openPage(t, r);
  await send(page); await line(page, 'Working, under 1 min');
  for (const [patch, words, label] of [[{ status: 'idle' }, 'Stopped without updating this surface', 'Idle'], [{ status: 'exited' }, 'The conductor is not running', 'Not running'], [{ status: 'crashed' }, 'The conductor has crashed', 'Crashed']]) {
    r.cc.set(patch); await line(page, `${words}, under 1 min`); await shows(page, 'me', `${label} under 1 min`);
  }
});

test('a state that nobody saw begin has no duration, and one that was seen to begin counts the minutes by the server\'s clock', async (t) => {
  const c = clocked();
  const r = await rig(t, { options: c.options, items: { x: sessionStatus([{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Worker', session: 'w1' }]) } });
  r.cc.worker('w1', { status: 'turn' });
  await r.stop(); await r.boot();
  const page = await openPage(t, r);
  await shows(page, 'w', 'Working'); await shows(page, 'me', 'Idle');
  await send(page); await line(page, 'Working, under 1 min');
  // The server's clock is ahead of the page's from here on; another session's change brings its time to the page.
  c.pass(125_000); r.cc.worker('w2', { status: 'turn' }); await line(page, 'Working, 2 min');
  c.pass(3_780_000); r.cc.worker('w2', { status: 'idle' }); await line(page, 'Working, 1 h 5 min');
  c.pass(183_600_000); r.cc.worker('w2', { status: 'turn' }); await line(page, 'Working, 2 d 4 h');
  await shows(page, 'w', 'Working');
});

test('“Status unknown” while the page hears nothing for a minute, cc is not heard, or the plugin is stopped', async (t) => {
  const r = await rig(t, { items: { x: sessionStatus([{ id: 'me', name: 'Conductor' }]) } });
  const page = await openPage(t, r, { init: (p) => p.clock.install() });
  await send(page); await line(page, 'Working, under 1 min');
  await page.clock.fastForward('01:05'); await line(page, 'Status unknown'); await shows(page, 'me', 'Status unknown');
  r.cc.worker('w1', { status: 'turn' }); await shows(page, 'me', 'Working under 1 min'); // heard again: the time is the server's, not the page's
  await r.cc.drop(); await line(page, 'Status unknown');
  await r.cc.up(); await line(page, 'Working');
  await r.stop(); await line(page, 'Status unknown'); await shows(page, 'me', 'Status unknown');
});

test('a run of status changes alters no draft, mark, count or focus, and replaces no element', async (t) => {
  const table = { kind: 'table', data: { tick: true, columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'a', n: 'one' }] } };
  const r = await rig(t, { items: { q: choice(), risks: table, f: { kind: 'form', data: { fields: [{ id: 'owner', label: 'Owner', type: 'text' }] } }, x: sessionStatus([{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Worker', session: 'w1' }]) } });
  r.cc.worker('w1', { status: 'turn' });
  const page = await openPage(t, r); await shows(page, 'w', 'Working under 1 min');
  await r.put({ news: text('added while the page is open') }); await page.getByText('added while the page is open').waitFor();
  await page.box.fill('half a sen'); await page.getByLabel('SQLite').click(); await page.getByRole('checkbox', { name: /one/ }).click();
  const owner = page.getByRole('textbox', { name: 'Owner', exact: true }); await owner.fill('Ada'); await owner.focus();
  await settle();
  const seen = () => page.evaluate(() => ({
    drafts: Object.entries(localStorage).filter(([k]) => /^code-surface:demo:(text|comments|answers|ticks|fields):/.test(k)).sort(),
    marks: [...document.querySelectorAll('.mark, .frame, .count')].map((e) => `${e.closest('[data-ref]')?.dataset.ref} ${e.textContent}`),
    focus: document.activeElement.value, send: [...document.querySelectorAll('button')].map((e) => e.textContent).filter((t) => /to send/.test(t)),
  }));
  const before = await seen(); const field = await owner.elementHandle();
  assert.deepEqual([before.focus, before.drafts.length >= 4, before.marks.length > 0], ['Ada', true, true]);
  for (const [patch, want] of [[{ status: 'turn' }, 'Working'], [{ status: 'idle' }, 'Idle'], [{ status: 'idle', awaitingWake: true }, 'On a worker'], [{ awaitingWake: false }, 'Idle'], [{ status: 'turn' }, 'Working']]) {
    r.cc.set(patch); await shows(page, 'me', `${want} under 1 min`);
    r.cc.worker('w1', patch); await shows(page, 'w', `${want} under 1 min`);
  }
  r.cc.gone('w1'); await shows(page, 'w', 'Not running under 1 min');
  assert.deepEqual(await seen(), before);
  assert.ok(await field.evaluate((e) => e.isConnected && e === document.activeElement), 'the field is the same element');
});

test('a surface without these components reads the same whatever the sessions do', async (t) => {
  const r = await rig(t, { items: { a: text('The plan is ready.'), q: choice() } });
  // What the stream has told the page, so that the test knows when a change has arrived.
  const page = await openPage(t, r, { init: (p) => p.addInitScript(() => {
    window.EventSource = class extends window.EventSource { constructor(url) { super(url); this.addEventListener('sessions', (e) => { window.__told = JSON.parse(e.data).sessions; }); } };
  }) });
  const before = await page.locator('body').innerText();
  for (const patch of [{ status: 'turn' }, { status: 'idle', awaitingWake: true }, { awaitingWake: false }]) { r.cc.set(patch); r.cc.worker('w1', patch); }
  r.cc.worker('w1', { status: 'turn' });
  await until('the page to be told', () => page.evaluate(() => window.__told?.w1?.state === 'working'));
  assert.equal(await page.locator('body').innerText(), before);
  assert.equal(await page.locator('.session-state').count(), 0);
});

test('a component of an agent that uses only `useSession` shows what `session-status` shows', async (t) => {
  const Own = `import { useSession } from '@surface/kit';
export default function Own({ data }) { const { words, lasts, state } = useSession(data.session); return <p data-testid={data.session ?? 'me'} data-state={state}>{lasts ? words + ' ' + lasts : words}</p>; }`;
  const r = await rig(t); await r.put({ x: sessionStatus([{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Worker', session: 'w1' }]), mine: { kind: 'own', data: {} }, theirs: { kind: 'own', data: { session: 'w1' } } }, { components: { Own } });
  const page = await openPage(t, r);
  const same = (id, own, want) => until(`both to read “${want}”`, async () => (await state(page, id)) === want && (await page.getByTestId(own).innerText()) === want);
  await same('me', 'me', 'Idle'); await same('w', 'w1', 'Not running');
  r.cc.worker('w1', { status: 'turn' }); await same('w', 'w1', 'Working under 1 min');
  r.cc.set({ status: 'turn' }); await same('me', 'me', 'Working under 1 min');
  assert.equal(await page.getByTestId('w1').getAttribute('data-state'), 'working');
});

test('session-status: an entry without `session` is the conductor, each button opens its own, and what is wrong is refused', async (t) => {
  const r = await rig(t, { items: { x: sessionStatus([{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Worker', session: 'worker-7' }]) } }); const page = await openPage(t, r);
  const src = () => page.getByRole('dialog', { name: 'Session' }).locator('iframe').getAttribute('src');
  await entry(page, 'w').getByRole('button', { name: 'Open session' }).click(); assert.match(await src(), /focus=worker-7/);
  await page.getByRole('dialog', { name: 'Session' }).getByRole('button', { name: 'Close' }).click();
  await entry(page, 'me').getByRole('button', { name: 'Open session' }).click(); assert.match(await src(), /focus=sess1/);
  const why = async (data) => (await r.tool('update_surface', { layout: { y: { kind: 'session-status', bind: 'y' } }, set: { y: data } })).error ?? '';
  assert.match(await why({}), /"sessions" must be a list/);
  assert.match(await why({ sessions: [{ id: 'a' }] }), /has no "name"/);
  for (const session of ['a b', 5, '']) assert.match(await why({ sessions: [{ id: 'a', name: 'A', session }] }), /"session" of "a" in "sessions" must be a session id/);
  assert.equal(await why({ sessions: [{ id: 'a', name: 'A' }] }), '');
});
