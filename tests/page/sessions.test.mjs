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
  const cards = { kind: 'agent-cards', title: 'Agents', data: { roster: [{ id: 'a', name: 'Agent a', session: 'w1' }], events: [{ id: 'line-1', agent: 'a', type: 'start', text: 'Reading.' }] } };
  const r = await rig(t, { items: { q: choice(), risks: table, f: { kind: 'form', data: { fields: [{ id: 'owner', label: 'Owner', type: 'text' }] } }, x: sessionStatus([{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Worker', session: 'w1' }]), y: cards } });
  r.cc.worker('w1', { status: 'turn' });
  const page = await openPage(t, r); await shows(page, 'w', 'Working under 1 min');
  await r.put({ news: text('added while the page is open') }); await page.getByText('added while the page is open').waitFor();
  await page.box.fill('half a sen'); await page.getByLabel('SQLite').click(); await page.getByRole('checkbox', { name: /one/ }).click();
  const owner = page.getByRole('textbox', { name: 'Owner', exact: true }); await owner.fill('Ada');
  // A comment box in an entry of each, typed in.
  for (const [at, name, words] of [['x/w', 'Worker', 'is it stuck'], ['y/a', 'Agent a', 'why so long']]) {
    await page.locator(`[data-ref="${at}"]`).getByRole('button', { name: `Comment on ${name}` }).click();
    await page.getByRole('textbox', { name: `Your comment on ${name}` }).fill(words);
  }
  const seen = () => page.evaluate(() => ({
    drafts: Object.entries(localStorage).filter(([k]) => /^code-surface:demo:(text|comments|answers|ticks|fields):/.test(k)).sort(),
    marks: [...document.querySelectorAll('.mark, .frame, .count')].map((e) => `${e.closest('[data-ref]')?.dataset.ref} ${e.textContent}`),
    focus: document.activeElement.value, send: [...document.querySelectorAll('button')].map((e) => e.textContent).filter((t) => /to send/.test(t)),
  }));
  const STEPS = [[{ status: 'turn' }, 'Working'], [{ status: 'idle' }, 'Idle'], [{ status: 'idle', awaitingWake: true }, 'On a worker'], [{ awaitingWake: false }, 'Idle'], [{ status: 'turn' }, 'Working']];
  for (const [field, words] of [[owner, 'Ada'], [page.getByRole('textbox', { name: 'Your comment on Worker' }), 'is it stuck'], [page.getByRole('textbox', { name: 'Your comment on Agent a' }), 'why so long']]) {
    await field.focus(); await settle();
    const before = await seen(); const element = await field.elementHandle();
    assert.deepEqual([before.focus, before.drafts.length >= 6, before.marks.length > 0], [words, true, true]);
    for (const [patch, want] of STEPS) {
      r.cc.set(patch); await shows(page, 'me', `${want} under 1 min`);
      r.cc.worker('w1', patch); await shows(page, 'w', `${want} under 1 min`);
    }
    r.cc.gone('w1'); await shows(page, 'w', 'Not running under 1 min');
    assert.deepEqual(await seen(), before);
    assert.ok(await element.evaluate((e) => e.isConnected && e === document.activeElement), `the field with “${words}” is the same element`);
  }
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

/** Where everything of the items stands, but for the status itself. */
const places = (page) => page.evaluate(() => [...document.querySelectorAll('.item[data-ref] *')].filter((e) => !e.closest('.session-state')).map((e) => {
  const b = e.getBoundingClientRect();
  return `${e.closest('[data-ref]').dataset.ref} ${e.tagName} ${[b.x, b.y, b.width, b.height].map(Math.round)}`;
}));
/** Every state, as a row of cc gives it. */
const EVERY = [[{ status: 'turn' }, 'Working'], [{ status: 'idle', awaitingUser: 'question' }, 'Waiting on you'], [{ awaitingUser: null, awaitingWake: true, backgroundRuns: [{ runId: 'r' }] }, 'On a program'],
  [{ backgroundRuns: [] }, 'On a worker'], [{ awaitingWake: false, waitingOnJob: true }, 'On a job'], [{ waitingOnJob: false }, 'Idle'], [{ status: 'exited' }, 'Not running'], [{ status: 'crashed' }, 'Crashed'], [{ status: 'turn' }, 'Working']];
/** Every form of a duration, as the server's time that passes before it shows. */
const LONG = [[125_000, '2 min'], [3_900_000, '1 h 5 min'], [86_340_000, '23 h 59 min'], [8_636_400_000, '99 d 23 h']];

// 360 is the narrowest phone, 640 the narrowest with two columns of `agent-cards`.
for (const width of [360, 390, 640, 1280]) {
  test(`${width} px: no state and no duration moves anything, also not a comment box that is typed in`, async (t) => {
    const c = clocked();
    const names = { one: 'Docs worker', two: 'A worker with a rather long name that tests everything', three: 'worker_for_the_live_session_status_of_the_whole_release_and_more_of_it' };
    const ids = Object.keys(names);
    const events = ids.map((id, i) => ({ id: `line-${i}`, agent: id, type: 'start', text: 'Reading the README beside the code, then every page of the documentation again.' }));
    const r = await rig(t, { options: c.options, items: {
      x: sessionStatus(ids.map((id) => ({ id, name: names[id], session: id }))),
      y: { kind: 'agent-cards', title: 'Agents', data: { roster: ids.map((id) => ({ id, name: names[id], session: id })), events } },
      z: text('What follows.'),
    } });
    for (const id of ids) r.cc.worker(id, { status: 'idle' });
    await r.stop(); await r.boot(); // nobody saw these states begin
    const page = await openPage(t, r, { width });
    await page.locator('[data-ref="x/two"]').getByRole('button', { name: `Comment on ${names.two}` }).click();
    const box = page.getByRole('textbox', { name: `Your comment on ${names.two}` }); await box.fill('half a sen');
    await page.locator('[data-ref="y/two"]').getByRole('button', { name: `Comment on ${names.two}` }).click();
    await page.getByRole('textbox', { name: `Your comment on ${names.two}` }).nth(1).fill('and this');
    await settle();
    const all = (want) => until(`every status to read “${want}”`, async () => {
      const read = await page.locator('.session-state').allInnerTexts();
      return read.length === 2 * ids.length && read.every((s) => s.replace(/\s+/g, ' ').trim() === want);
    });
    await all('Idle');
    const before = await places(page);
    const stays = async (what) => assert.deepEqual(await places(page), before, what);
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), 'the page does not scroll sideways');
    assert.deepEqual(await page.locator('[data-ref="x/three"], [data-ref="y/three"]').evaluateAll((parts) => parts.flatMap((part) => {
      const name = part.querySelector('h3'); const button = part.querySelector('.comment-btn').getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(name.firstChild);
      return [...range.getClientRects()].filter((l) => l.right > part.getBoundingClientRect().right || (l.right > button.left + 1 && l.top < button.bottom - 1 && l.bottom > button.top + 1)).map(() => `${part.dataset.ref}: the name leaves its part or runs under the button`);
    })), []);
    for (const [patch, words] of EVERY) {
      for (const id of ids) r.cc.worker(id, patch);
      await all(`${words} under 1 min`); await stays(words);
    }
    for (const [ms, lasts] of LONG) {
      for (const id of ids) r.cc.worker(id, { status: 'idle', awaitingUser: null });
      await all('Idle under 1 min');
      for (const id of ids) r.cc.worker(id, { status: 'idle', awaitingUser: 'plan' });
      await all('Waiting on you under 1 min');
      c.pass(ms); r.cc.worker(`other${ms}`, { status: 'turn' }); // its change brings the server's time to the page
      await all(`Waiting on you ${lasts}`); await stays(lasts);
    }
    await r.cc.drop(); await all('Status unknown'); await stays('Status unknown');
    assert.ok(await page.evaluate(() => document.activeElement.tagName === 'TEXTAREA'));
  });
}

for (const width of [390, 1280]) {
  test(`${width} px: no state and no duration moves anything in a dialog with a send in it, also when the line about it wraps`, async (t) => {
    const c = clocked();
    const Ask = `import { Dialog, DialogContent, DialogTitle } from '@surface/components/Dialog';
export default function Ask() { return <Dialog defaultOpen><DialogContent aria-describedby={undefined}><DialogTitle>Ship it?</DialogTitle><input aria-label="Why" /></DialogContent></Dialog>; }`;
    const r = await rig(t, { options: c.options }); await r.put({ x: { kind: 'asks', data: {} } }, { components: { Asks: Ask } });
    const page = await openPage(t, r, { width, wait: false });
    const dialog = page.getByRole('dialog', { name: 'Ship it?' }); const why = dialog.getByRole('textbox', { name: 'Why' }); await why.fill('because'); await why.focus();
    assert.equal((await r.submit({ text: 'go on' })).status, 200);
    const read = (want) => until(`the line to read “${want}”`, async () => (await sentLine(dialog).count()) === 1 && (await says(dialog)) === want);
    await read('Working, under 1 min');
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    const places = () => dialog.evaluate((d) => [d, ...d.querySelectorAll('*')].filter((e) => !e.closest('.sent-line')).map((e) => { const b = e.getBoundingClientRect(); return `${e.tagName} ${[b.x, b.y, b.width, b.height].map(Math.round)}`; }));
    const before = await places(); let lines = 0;
    // Of a conductor that has ended, and of a lost cc, the page adds a warning of its own above the line, which does take room: then only the line is measured.
    const gone = 'The conductor session of this surface is not running'; const warns = { 'Not running': gone, Crashed: gone, 'Status unknown': 'Reconnecting to code-conductor.' };
    const stays = async (what) => {
      if (warns[what]) assert.deepEqual([await dialog.getByText(warns[what]).count(), (await sentLine(dialog).boundingBox()).height], [1, 32], what);
      else assert.deepEqual(await places(), before, what);
      // All of the line is inside the dialog, wrapped or not.
      const [line, frame, count] = await dialog.evaluate((d) => { const p = d.querySelector('.sent-line'); const range = document.createRange(); range.selectNodeContents(p); const rects = [...range.getClientRects()]; return [Math.max(...rects.map((x) => x.bottom)), d.getBoundingClientRect().bottom, new Set(rects.map((x) => Math.round(x.top))).size]; });
      assert.ok(line <= frame, `${what}: the line leaves the dialog`); lines = Math.max(lines, count);
    };
    const WORDS = { 'Idle': 'Stopped without updating this surface', 'Not running': 'The conductor is not running', 'Crashed': 'The conductor has crashed' };
    for (const [patch, words] of EVERY) { r.cc.set(patch); await read(`${WORDS[words] ?? words}, under 1 min`); await stays(words); }
    r.cc.set({ status: 'idle' }); await read('Stopped without updating this surface, under 1 min');
    for (const [ms, lasts] of LONG) {
      r.cc.set({ status: 'turn' }); await read('Working, under 1 min'); r.cc.set({ status: 'idle' }); await read('Stopped without updating this surface, under 1 min'); // it starts anew
      c.pass(ms); r.cc.worker(`other${ms}`, { status: 'turn' }); await read(`Stopped without updating this surface, ${lasts}`); await stays(lasts);
    }
    await r.cc.drop(); await read('Status unknown'); await stays('Status unknown');
    assert.equal(lines, 2, 'the longest words wrap, so this saw a second line');
    assert.equal(await page.evaluate(() => document.activeElement.value), 'because');
  });
}

/** What of an item is outside its card, is cut off, or makes the page scroll sideways. */
const spills = (page) => page.evaluate(() => [...document.querySelectorAll('.item[data-ref] section *')].flatMap((e) => {
  if (e.closest('.sr-only') || e.matches('textarea, textarea *')) return [];
  const range = document.createRange(); range.selectNodeContents(e); const card = e.closest('section').getBoundingClientRect();
  const out = [e.getBoundingClientRect(), ...range.getClientRects()].some((b) => b.width && (b.left < card.left - 1 || b.right > card.right + 1));
  const cut = getComputedStyle(e).overflow !== 'visible' && e.scrollWidth > e.clientWidth + 1;
  return out || cut ? [`${e.closest('[data-ref]').dataset.ref}: ${e.tagName} “${e.textContent.slice(0, 40)}”`] : [];
}).concat(document.querySelector('main').scrollWidth > innerWidth ? ['the page scrolls sideways'] : []));

test('360 px with large text: a status takes the room that it needs, inside its card and the page', async (t) => {
  const c = clocked(); const ids = ['one', 'two'];
  const r = await rig(t, { options: c.options, items: { x: sessionStatus(ids.map((id) => ({ id, name: `Worker ${id}`, session: id }))),
    y: { kind: 'agent-cards', title: 'Agents', data: { roster: ids.map((id) => ({ id, name: `Agent ${id}`, session: id })), events: ids.map((id, i) => ({ id: `line-${i}`, agent: id, type: 'start', text: 'Reading.' })) } } } });
  for (const id of ids) r.cc.worker(id, { status: 'turn' });
  const page = await openPage(t, r, { width: 360 });
  const read = (want) => until(`every status to read “${want}”`, async () => (await page.locator('.session-state').allInnerTexts()).filter((s) => s.replace(/\s+/g, ' ').trim() === want).length === 4);
  for (const id of ids) r.cc.worker(id, { status: 'idle', awaitingUser: 'plan' });
  await read('Waiting on you under 1 min'); c.pass(8_636_400_000); r.cc.worker('other', { status: 'turn' });
  await read('Waiting on you 99 d 23 h');
  for (const size of [20, 24, 28]) {
    await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, size);
    assert.deepEqual(await spills(page), [], `${size} px text`);
  }
  await r.cc.drop(); await read('Status unknown'); assert.deepEqual(await spills(page), []);
});

test('390 px with large text: the line about a send in a dialog takes more than two lines where it needs them, and the dialog grows', async (t) => {
  const c = clocked();
  const Ask = `import { Dialog, DialogContent, DialogTitle } from '@surface/components/Dialog';
export default function Ask() { return <Dialog defaultOpen><DialogContent aria-describedby={undefined}><DialogTitle>Ship it?</DialogTitle></DialogContent></Dialog>; }`;
  const r = await rig(t, { options: c.options }); await r.put({ x: { kind: 'asks', data: {} } }, { components: { Asks: Ask } });
  const page = await openPage(t, r, { width: 390, wait: false }); const dialog = page.getByRole('dialog', { name: 'Ship it?' }); await dialog.waitFor();
  assert.equal((await r.submit({ text: 'go on' })).status, 200);
  const read = (want) => until(`the line to read “${want}”`, async () => (await sentLine(dialog).count()) === 1 && (await says(dialog)) === want);
  await read('Working, under 1 min'); r.cc.set({ status: 'idle' }); await read('Stopped without updating this surface, under 1 min');
  c.pass(8_636_400_000); r.cc.worker('other', { status: 'turn' }); await read('Stopped without updating this surface, 99 d 23 h');
  const most = [];
  for (const size of [16, 20, 24, 28]) {
    await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, size);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    const seen = await dialog.evaluate((d) => {
      const p = d.querySelector('.sent-line'); const foot = p.closest('.overflow-y-auto'); const range = document.createRange(); range.selectNodeContents(p); const rects = [...range.getClientRects()]; const frame = d.getBoundingClientRect();
      return { lines: new Set(rects.map((x) => Math.round(x.top))).size, outside: rects.filter((x) => x.left < frame.left || x.right > frame.right || x.top < frame.top || x.bottom > foot.getBoundingClientRect().bottom || x.bottom > frame.bottom).length, scrolls: foot.scrollHeight > foot.clientHeight + 1 };
    });
    assert.deepEqual([seen.outside, seen.scrolls], [0, false], `${size} px text`); most.push(seen.lines);
  }
  assert.ok(Math.max(...most) > 2, `the lines were ${most}: none needed more than two`);
});
