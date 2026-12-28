// Rule: a timeline is in order of time whatever order it was sent in, shows dates as they were written, and refuses what it cannot place.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sent, until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const line = (...events) => ({ kind: 'timeline', title: 'The move', data: { events } });
const e = (id, at, more = {}) => ({ id, title: `Event ${id}`, at, ...more });

test('events stand in order of time, and a date is shown as written in any time zone', async (t) => {
  const r = await rig(t, { items: { x: line(e('d', '2026-03-09T07:00', { state: 'planned' }), e('b', '2026-03'), e('c', '2026-03-02', { to: '2026-03' }), e('a', 2025), e('c2', '2026-03-02')) } });
  const page = await openPage(t, r, { init: async (p) => { const c = await p.context().newCDPSession(p); await c.send('Emulation.setTimezoneOverride', { timezoneId: 'Pacific/Kiritimati' }); } });
  const events = page.locator('main li'); await events.first().waitFor();
  assert.deepEqual(await events.locator('h3').allInnerTexts(), ['a', 'b', 'c', 'c2', 'd'].map((x) => `Event ${x}`));
  assert.deepEqual(await events.locator('p').allInnerTexts(), ['2025', '2026-03', '2026-03-02 to 2026-03', '2026-03-02', '2026-03-09 07:00 Planned']);
});

test('what it cannot place is refused, with the event and what to write instead', async (t) => {
  const r = await rig(t); const why = async (...events) => (await r.tool('update_surface', sent({ x: line(...events) }))).error ?? '';
  assert.match(await why(e('a', '2 March')), /"at" of the event "a" is "2 March"\. Write a date as .*"2026-03-02" or "2026-03-02T07:00"/);
  for (const at of ['2026-02-30', '2026-13', '2026-3-2', '2026-03-02T25:00', '2026-03-02T07:00Z', '', null]) assert.match(await why(e('a', at)), /Write a date as/, String(at));
  assert.match(await why(e('a')), /"a" has no "at"/);
  assert.match(await why(e('a', '2026-03-02', { to: 'later' })), /"to" of the event "a"/);
  assert.match(await why(e('a', '2026-03-02', { to: '2026-03-01' })), /"a" ends before it begins/);
  assert.match(await why(e('a', '2026', { state: 'finished' })), /"state" of the event "a" is "finished"\. It can be "done", "now", "planned", "late"/);
  assert.match(await why(e('a', '2026', { date: '2027' })), /no field "date".*It takes/);
  assert.match(await why({ id: 'a', at: '2026' }), /Entry 1 of "events" has no "title"/);
});

test('a comment on an event goes out under its name; only the event that changed is marked', async (t) => {
  const r = await rig(t, { items: { x: line(e('a', '2026-03-01'), e('b', '2026-03-02')) } }); const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Comment on Event b' }).click(); await page.getByLabel('Your comment on Event b').fill('too soon');
  await page.send(); await until('the message', () => r.cc.prompts().length); assert.equal(r.cc.prompts()[0], 'On "Event b" (x/b): too soon');
  await r.put({ x: line(e('a', '2026-03-01'), e('b', '2026-03-05')) }); await page.getByText('2026-03-05').waitFor();
  assert.deepEqual(await page.locator('main li').evaluateAll((l) => l.map((x) => x.dataset.mark ?? '')), ['', 'changed']);
});
