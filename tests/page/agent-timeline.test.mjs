// Rule: the timeline of several agents shows each event of their feed where it belongs, stays where the user looks and follows only when asked to,
// and an entry that one agent gets wrong never takes the others away.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const ROSTER = [{ id: 'a', name: 'Agent A' }, { id: 'b', name: 'Agent B' }];
/** An event `s` seconds after ten o'clock. */
const e = (s, agent, type, text, more = {}) => ({ at: new Date(Date.UTC(2026, 2, 2, 10, 0, s)).toISOString(), agent, type, text, ...more });
const lines = (events) => events.map((x) => `${JSON.stringify(x)}\n`).join('');
/** A surface whose item `x` draws a feed of these events; `add` appends to it, as an agent does. */
async function open(t, events, { data = { roster: ROSTER }, ...more } = {}) {
  const r = await rig(t); const { file } = r.file('feed.jsonl', lines(events));
  const v = await r.put(undefined, { layout: { x: { kind: 'agent-timeline', title: 'Feed', bind: { events: 'feed' }, settings: data } }, sources: { feed: { file: { ...file, list: true } } } });
  assert.deepEqual([v.problems, v.no_data], [[], []]);
  const page = await openPage(t, r, more); const item = page.locator('.item[data-ref=x]'); await item.getByRole('button', { name: 'Follow latest' }).waitFor();
  const button = (name) => item.getByRole('button', { name, exact: true });
  return { r, page, item, button, add: (...all) => fs.appendFileSync(path.join(r.dir, 'feed.jsonl'), lines(all)),
    details: item.locator('.part[data-ref^="x/"]'), line: (name) => item.getByRole('group', { name, exact: true }), box: item.locator('.overflow-x-auto'),
    at: (n) => until(`event ${n}`, async () => await item.locator('.part[data-ref^="x/"]').getAttribute('data-ref') === `x/line-${n}`), follows: () => button('Follow latest').getAttribute('aria-pressed') };
}
const MANY = [e(0, 'a', 'start', 'A begins'), e(1, 'a', 'note', 'A early'), ...Array.from({ length: 30 }, (_, i) => e(60 + i * 60, 'b', i ? 'note' : 'start', `B ${i}`)), e(2000, 'a', 'note', 'A late')];
const scrollTo = (box, x) => box.evaluate((b, to) => new Promise((done) => { b.scrollLeft = to; requestAnimationFrame(() => requestAnimationFrame(() => done(b.scrollLeft))); }), x);
const isAtEnd = (box) => box.evaluate((b) => b.scrollLeft + b.clientWidth >= b.scrollWidth - 2);

test('a node opens its event, and Previous and Next go through all agents in order of time, then of the file', async (t) => {
  const { item, at, button, details } = await open(t, [e(0, 'a', 'start', 'one'), e(9, 'b', 'note', 'late'), e(3, 'b', 'start', 'two'), e(3, 'a', 'finding', '**three**')]);
  await at(2); assert.ok(await button('Next').isDisabled(), 'the latest by time');
  await item.getByRole('button', { name: /^Agent B, .*, Started: two$/ }).click(); await at(3); assert.match(await details.innerText(), /Agent B .*Started[^]*two/);
  await button('Next').click(); await at(4); assert.equal(await details.locator('strong').last().innerText(), 'three'); await button('Next').click(); await at(2);
  for (const n of [4, 3, 1]) { await button('Previous').click(); await at(n); } assert.ok(await button('Previous').isDisabled());
});

test('events of the same second stand beside each other', async (t) => {
  const { item } = await open(t, ['a', 'b', 'a', 'a', 'b'].map((agent, i) => e(5, agent, 'note', `n${i}`)));
  const all = await item.locator('[role=group] button').evaluateAll((l) => l.map((x) => { const b = x.getBoundingClientRect(); return [b.left, b.right]; })); all.sort((p, q) => p[0] - q[0]);
  assert.equal(all.length, 5); for (const [i, [left]] of all.slice(1).entries()) assert.ok(left >= all[i][1], `${left} is left of ${all[i][1]}`);
});

test('a time stands on the axis once, however many events of that second there are', async (t) => {
  const { box } = await open(t, [...Array(9).fill(5), ...Array(4).fill(6)].map((s, i) => e(s, 'a', 'note', `n${i}`)));
  const times = await box.locator('> div > [aria-hidden] > span').allInnerTexts(); assert.equal(times.length, 2, times.join()); assert.match(times[0], /:05/); assert.match(times[1], /:06/);
});

test('nothing changes its height while the feed is scrolled on a phone', async (t) => {
  const { item, box } = await open(t, MANY, { width: 390 }); const heights = () => item.evaluate((x) => [x.querySelector('section'), ...x.querySelectorAll('[role=group]')].map((el) => el.getBoundingClientRect().height));
  const width = await box.evaluate((b) => b.scrollWidth); await scrollTo(box, 0); const first = await heights(); assert.equal(first.length, 3);
  for (let x = 0; x < width; x += 170) { await scrollTo(box, x); assert.deepEqual(await heights(), first, `at ${x}`); }
});

test('a line with no node in view has its nearest events at the edges, and a press shows one in view; a line with a node in view has none', async (t) => {
  const { box, line, at } = await open(t, MANY, { width: 390 }); const waits = (name) => line(name).locator('button').filter({ visible: true }).evaluateAll((l) => l.filter((b) => /than the view/.test(b.ariaLabel)).map((b) => b.ariaLabel.replace(/^.*?, .*?, .*?, /, '')));
  const inView = (x) => x.evaluate((n) => { const b = n.closest('.overflow-x-auto').getBoundingClientRect(); const c = n.getBoundingClientRect(); return c.left >= b.left - 1 && c.right <= b.right + 1; });
  await scrollTo(box, 1000); await until('the edges', async () => (await waits('Agent A')).length === 2);
  assert.deepEqual([await waits('Agent A'), await waits('Agent B')], [['earlier than the view: A early', 'later than the view: A late'], []]);
  for (const b of await line('Agent A').getByRole('button', { name: /than the view/ }).all()) assert.ok(await inView(b));
  await line('Agent A').getByRole('button', { name: /A early/ }).click(); await at(2); await until('it to be no edge', async () => !(await waits('Agent A')).length); assert.ok(await inView(line('Agent A').getByRole('button', { name: /A early/ })));
});

test('it follows a new event; not after the user scrolled away, until Follow latest, and not while an event is picked', async (t) => {
  const { box, add, at, button, follows, line } = await open(t, MANY, { width: 390 }); assert.deepEqual([await isAtEnd(box), await follows()], [true, 'true']);
  add(e(2100, 'a', 'note', 'new 1')); await at(34); assert.ok(await isAtEnd(box));
  await scrollTo(box, 500); await until('it to stop', async () => await follows() === 'false'); add(e(2200, 'a', 'note', 'new 2')); await at(35); assert.equal(await box.evaluate((b) => b.scrollLeft), 500);
  await button('Follow latest').click(); assert.deepEqual([await isAtEnd(box), await follows()], [true, 'true']);
  await line('Agent A').getByRole('button', { name: /new 2/ }).click(); assert.equal(await follows(), 'false'); const was = await box.evaluate((b) => b.scrollLeft);
  add(e(2300, 'a', 'note', 'new 3')); await line('Agent A').getByRole('button', { name: /new 3/ }).waitFor({ state: 'attached' }); await at(35); assert.equal(await box.evaluate((b) => b.scrollLeft), was);
  await button('Follow latest').click(); await at(36); assert.ok(await isAtEnd(box));
});

test('a picked event that is no longer in the feed counts as no pick', async (t) => {
  const { r, item, at, follows } = await open(t, MANY.slice(0, 5)); await item.getByRole('button', { name: /B 1$/ }).click(); await at(4); assert.equal(await follows(), 'false');
  r.file('feed.jsonl', lines(MANY.slice(0, 3))); await at(3); assert.equal(await follows(), 'true');
});

test('the event that the user comments on stays while others come in, and the message names it', async (t) => {
  const { r, page, details, add, at, line } = await open(t, MANY.slice(0, 3)); await at(3);
  await details.getByRole('button', { name: /^Comment on/ }).click(); const words = details.getByRole('textbox'); await words.fill('why so');
  add(e(90, 'a', 'note', 'meanwhile')); await line('Agent A').getByRole('button', { name: /meanwhile/ }).waitFor(); await at(3);
  assert.equal(await words.inputValue(), 'why so'); await words.pressSequentially('on?'); await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Agent B: B 0" (x/line-3): why soon?');
});

test('the line of an agent runs on until its done, not again after a correction, and again after a new start; one without events has not started', async (t) => {
  const { add, line, at } = await open(t, [e(0, 'a', 'start', 'one')]); const runs = (name) => line(name).locator('[data-works]').count();
  assert.deepEqual([await runs('Agent A'), await runs('Agent B')], [1, 0]); assert.match(await line('Agent B').innerText(), /has not started/);
  add(e(9, 'a', 'done', 'two')); await at(2); assert.equal(await runs('Agent A'), 0);
  add(e(12, 'a', 'note', 'I was wrong')); await at(3); assert.equal(await runs('Agent A'), 0);
  add(e(20, 'a', 'start', 'three')); await at(4); assert.equal(await runs('Agent A'), 1);
});

test('a type that the job adds has its name and sign, also in the legend; one that nobody declared stands under its own name', async (t) => {
  const { item, details } = await open(t, [e(0, 'a', 'fix', 'one'), e(9, 'a', 'guess', 'two')], { data: { roster: ROSTER, types: [{ id: 'fix', name: 'Repaired', color: 'warning', sign: '+' }, { id: 'unused', name: 'Unused' }] } });
  for (const [word, sign] of [['Repaired', '+'], ['guess', '•']]) {
    const node = item.getByRole('button', { name: new RegExp(`, ${word}: `) }); assert.equal(await node.innerText(), sign); await node.click(); await details.getByText(word, { exact: true }).waitFor();
    assert.equal(await item.getByText(`${sign}${word}`, { exact: true }).count(), 1, 'in the legend');
  }
  assert.equal(await item.getByText('Unused').count(), 0);
});

test('an entry that lacks something takes nothing else away: without agent or text it is counted, without a time it stands after the one before it, and an unknown agent has a line of its own', async (t) => {
  const { r, item, line, button, at, details, add } = await open(t, [e(0, 'a', 'start', 'one'), e(5, 'a', 'note', 'timeless', { at: 'soon' }), e(9, 'b', 'start', 'later'), { at: 5, agent: 'b' }, e(10, 7, 'note', 'whose'), e(3, 'conductor', 'note', 'by me', { extra: { odd: true } })]);
  assert.match(await item.innerText(), /2 entries are not shown: an event needs “agent” and “text”/); assert.match(await item.innerText(), /4 of 4/);
  assert.deepEqual(await item.getByRole('group').evaluateAll((l) => l.map((x) => x.getAttribute('aria-label'))), ['conductor', 'Agent A', 'Agent B']); assert.equal(await line('conductor').locator('[data-works]').count(), 0);
  await item.getByRole('button', { name: 'Agent A, Note: timeless' }).click(); await at(2); assert.doesNotMatch(await details.innerText(), /\d\d:\d\d/);
  await button('Previous').click(); await at(1); await button('Next').click(); await button('Next').click(); await at(6);
  add({ note: 'nothing' }, e(20, 'a', 'note', 'goes on')); await line('Agent A').getByRole('button', { name: /goes on/ }).waitFor(); assert.match(await item.innerText(), /3 entries are not shown/); assert.deepEqual((await r.quiet()).problems, []);
});

test('what the conductor gets wrong is refused, with what to send instead', async (t) => {
  const r = await rig(t); const why = async (data) => (await r.tool('update_surface', { layout: { x: { kind: 'agent-timeline', bind: 'x' } }, set: { x: data } })).error ?? ''; const events = [{ id: 'line-1', agent: 'a', text: 'x' }];
  assert.match(await why({ events: '{"agent":"a"}' }), /"events" is a text\. Name its file in "sources" with "list": true/); assert.match(await why({ events: {} }), /"events" must be a list/);
  assert.match(await why({ events, types: [{ id: 'fix', name: 'Fix', color: 'red' }] }), /"color" of the type "fix" can be "primary", /); assert.match(await why({ events, types: [{ id: 'done', name: 'Ready' }] }), /"done" is a standard one/);
  assert.match(await why({ events, types: [{ id: 'fix', name: 'Fix', sign: 'ok' }] }), /"sign" of the type "fix" must be one character/); assert.match(await why({ events, roster: [{ id: 'a' }] }), /Entry 1 of "roster" has no "name"/);
  assert.equal(await why({ events, types: [{ id: 'fix', name: 'Fix', color: 'muted', sign: '⚑' }] }), '');
});
