// Rule: a card says of its agent what the report and the feed say together, whichever comes first, and stands whatever an agent wrote in its report.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { until } from '../rig.mjs';
import { openPage, rig } from './browser.mjs';

const e = (agent, type, i) => ({ id: `line-${i + 1}`, agent, type, text: `${type} ${i}` });
/** Agents by id, each `{report?, feed}` with its events as types: a card per agent. */
const cards = (agents) => ({ kind: 'agent-cards', title: 'Agents', data: { roster: Object.keys(agents).map((id) => ({ id, name: `Agent ${id}` })), reports: Object.fromEntries(Object.entries(agents).filter(([, a]) => 'report' in a).map(([id, a]) => [id, a.report])),
  events: Object.entries(agents).flatMap(([id, a]) => (a.feed ?? []).map((type) => [id, type])).map(([id, type], i) => e(id, type, i)) } });
const card = (page, id) => page.locator(`[data-ref="x/${id}"]`);
const status = (page, id) => card(page, id).locator('h3 > span').innerText();

test('the status is that of the report until a second start, and from then on that of the feed', async (t) => {
  const TABLE = {
    none: [{}, 'Waiting'], odd: [{ report: { status: 'waiting' } }, 'Waiting'],
    reports: [{ report: { status: 'working' } }, 'Working'], starts: [{ feed: ['start'] }, 'Working'], notes: [{ feed: ['note'] }, 'Working'],
    done1: [{ report: { status: 'done' }, feed: ['start'] }, 'Done'], blocked1: [{ report: { status: 'blocked' }, feed: ['start', 'done'] }, 'Blocked'], blocked0: [{ report: { status: 'blocked' } }, 'Blocked'],
    feed: [{ feed: ['start', 'done'] }, 'Done'], behind: [{ report: { status: 'working' }, feed: ['start', 'done'] }, 'Done'], corrected: [{ feed: ['start', 'done', 'note'] }, 'Done'],
    done2: [{ report: { status: 'done' }, feed: ['start', 'done', 'start'] }, 'Working'], blocked2: [{ report: { status: 'blocked' }, feed: ['start', 'problem', 'start'] }, 'Working'],
    done3: [{ report: { status: 'done' }, feed: ['start', 'done', 'start', 'done'] }, 'Done'], blocked3: [{ report: { status: 'blocked' }, feed: ['start', 'problem', 'start', 'done'] }, 'Done'],
  };
  const r = await rig(t, { items: { x: cards(Object.fromEntries(Object.entries(TABLE).map(([id, [a]]) => [id, a]))) } }); const page = await openPage(t, r); await card(page, 'none').waitFor();
  for (const [id, [, want]] of Object.entries(TABLE)) assert.equal(await status(page, id), want, id);
});

test('before an agent has written its report its card goes by the feed; the report takes over when it comes', async (t) => {
  const r = await rig(t); const { file } = r.file('feed.jsonl', '{"agent":"a","type":"start","text":"Reading"}\n'); const report = path.join(r.dir, 'a.json');
  const v = await r.put(undefined, { layout: { x: { kind: 'agent-cards', bind: { roster: 'roster', events: 'events', reports: 'reports' } } }, set: { roster: [{ id: 'a', name: 'Agent a' }], reports: {} }, sources: { events: { file: { ...file, list: true } }, 'reports/a': { file: { path: report } } } });
  assert.deepEqual(v.problems, []); assert.equal(v.no_data.length, 1); assert.match(v.no_data[0], /reports\/a/);
  const page = await openPage(t, r); await card(page, 'a').getByText('Now: Reading').waitFor(); assert.equal(await status(page, 'a'), 'Working');
  fs.writeFileSync(report, JSON.stringify({ status: 'done', summary: 'All **fine**.', findings: [{ id: 'f1', text: 'One thing' }] }));
  await card(page, 'a').getByText('One thing').waitFor(); assert.equal(await status(page, 'a'), 'Done'); assert.equal(await card(page, 'a').locator('.md strong').innerText(), 'fine');
});

test('"Now" is what the report says while it says working, else the last event, and gone once the agent is done', async (t) => {
  const says = { status: 'working', now: 'Counting' };
  const r = await rig(t, { items: { x: cards({ report: { report: says, feed: ['start'] }, feed: { feed: ['start', 'problem'] }, second: { report: says, feed: ['start', 'start'] }, over: { report: says, feed: ['start', 'done'] }, still: { report: { ...says, status: 'done' } } }) } });
  const page = await openPage(t, r); const now = async (id) => /Now: (.*)/.exec(await card(page, id).innerText())?.[1]; await card(page, 'report').waitFor();
  assert.deepEqual(await Promise.all(['report', 'feed', 'second', 'over', 'still'].map(now)), ['Counting', 'problem 2', 'start 4', undefined, undefined]);
});

test('a report in any other form leaves the card standing, with what can be read of it', async (t) => {
  const odd = { list: [], number: 5, none: null, status: { status: 'finished', summary: 7 }, words: { status: 'working', now: { a: 1 }, findings: ['First **one**', { id: 'f2', text: 'Second' }, null, {}] }, single: { findings: 'Only this' } };
  const r = await rig(t, { items: { x: cards(Object.fromEntries(Object.entries(odd).map(([id, report]) => [id, { report, feed: ['start'] }]))) } }); const page = await openPage(t, r); await card(page, 'list').waitFor();
  for (const id of Object.keys(odd)) assert.equal(await status(page, id), 'Working', id);
  assert.deepEqual([await card(page, 'words').locator('li').allInnerTexts(), await card(page, 'single').locator('li').allInnerTexts()], [['First one', 'Second'], ['Only this']]); assert.deepEqual((await r.quiet()).problems, []);
});

test('the button opens the session of that agent beside the surface; an agent without one has none', async (t) => {
  const x = cards({ a: {}, b: {} }); x.data.roster[1].session = 'worker-7'; const r = await rig(t, { items: { x } }); const page = await openPage(t, r);
  await card(page, 'b').getByRole('button', { name: 'Open session' }).click(); assert.match(await page.getByRole('dialog', { name: 'Session' }).locator('iframe').getAttribute('src'), /worker-7/);
  assert.equal(await card(page, 'a').getByRole('button', { name: 'Open session' }).count(), 0);
});

test('what the conductor gets wrong is refused, with what to send instead', async (t) => {
  const r = await rig(t); const why = async (data) => (await r.tool('update_surface', { layout: { x: { kind: 'agent-cards', bind: 'x' } }, set: { x: data } })).error ?? ''; const roster = [{ id: 'a', name: 'A' }];
  assert.match(await why({ events: [] }), /"roster" must be a list/); assert.match(await why({ roster, events: 'x' }), /"events" is a text\. Name its file in "sources" with "list": true/); assert.match(await why({ roster, events: {} }), /"events" must be a list/); assert.match(await why({ roster, reports: [] }), /"reports" must be an object/); assert.equal(await why({ roster }), '');
});

// Rule: of an agent with a session that is not done or blocked, cc's own state stands in place of the word.
test('with a `session` cc\'s state takes the place of Working and Waiting, Done and Blocked stay, and "Now" becomes "Last" once the agent is not at work', async (t) => {
  const agents = { work: { feed: ['start'] }, wait: {}, done: { feed: ['start', 'done'] }, blocked: { report: { status: 'blocked' } }, plain: { feed: ['start'] } };
  const x = cards(agents); for (const a of x.data.roster) if (a.id !== 'plain') a.session = `s-${a.id}`;
  const r = await rig(t, { items: { x } }); for (const id of Object.keys(agents)) r.cc.worker(`s-${id}`, { status: 'turn' });
  const page = await openPage(t, r); await card(page, 'work').waitFor();
  const is = async (id) => (await card(page, id).locator('h3').innerText()).replace(`Agent ${id}`, '').replace(/\s+/g, ' ').trim();
  const now = async (id) => /(Now|Last): /.exec(await card(page, id).innerText())?.[1];
  const all = async () => Promise.all(Object.keys(agents).map(is));
  await until('cc\'s states', async () => (await is('wait')) === 'Working under 1 min');
  assert.deepEqual(await all(), ['Working under 1 min', 'Working under 1 min', 'Done', 'Blocked', 'Working']);
  assert.deepEqual([await now('work'), await now('plain')], ['Now', 'Now']);
  for (const id of ['work', 'wait', 'done', 'blocked']) r.cc.worker(`s-${id}`, { status: 'idle', awaitingWake: true });
  await until('the worker to wait', async () => (await is('work')) === 'On a worker under 1 min');
  assert.equal(await now('work'), 'Now');
  r.cc.worker('s-work', { awaitingWake: false }); await until('it to be idle', async () => (await is('work')) === 'Idle under 1 min'); assert.equal(await now('work'), 'Last');
  r.cc.gone('s-work'); await until('it to be gone', async () => (await is('work')) === 'Not running under 1 min'); assert.equal(await now('work'), 'Last');
  assert.deepEqual([await is('done'), await is('blocked'), await is('plain'), await now('plain')], ['Done', 'Blocked', 'Working', 'Now']);
  await r.cc.drop(); await until('it to be unknown', async () => (await is('work')) === 'Status unknown'); assert.equal(await now('work'), 'Last');
});
