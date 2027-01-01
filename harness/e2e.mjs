// The plugin inside a real code-conductor with the fake CLI, in a real browser and in cc's own frames.
// usage: npm run e2e -- <code-conductor checkout> [screenshot directory]
// CC_BASE_PATH=/some/path serves cc under a path. E2E_PART=2 runs only the steps after `part = 2`, on a scratch cc
// of its own, so the parts can run side by side. E2E_ONLY=words runs the steps whose name holds them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import { turn } from './fake.mjs';
import { sent } from '../tests/sent.mjs';
import { bars, block } from './samples.mjs';
import { MARKER } from '../src/reminders.js';
import { stateOf } from '../src/sessions.js';
import { bootScratch, chat as say, frameOf, sleep, until } from './scratch.mjs';

const [ccSrc, shots] = process.argv.slice(2);
const QUIET = { no_change: true };
const wake = '[[cc:wake-callback]] A worker finished its turn.';
const planItem = (title) => ({ kind: 'plan', title: 'Move to SQLite', data: { summary: 'Two steps.', items: [{ id: 'one', title, verified: true, basis: 'Ran it' }, { id: 'two', title: 'Switch the reader', text: 'Behind a flag.' }] } });
const store = { kind: 'choice', data: { prompt: 'Which store?', options: [{ id: 'a', label: 'SQLite', description: 'One file' }, { id: 'b', label: 'Files' }] } };
const ASKS = { kind: 'ask', bind: '$ask' }; // shows the AskUserQuestion
const ASK = [{ question: 'Which store?', header: 'Store', multiSelect: false, options: [{ label: 'SQLite', description: '' }, { label: 'Files', description: '' }] }];
const compare = { kind: 'compare', title: 'Where to keep the data', data: { criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'sqlite', title: 'SQLite', summary: 'One file.', recommended: true, values: { speed: 'Fast' }, pros: ['Transactions'] }, { id: 'files', title: 'JSON files', values: { speed: 'Slow above 10k rows' }, cons: ['No transactions'] }] } };
const text = (t) => ({ kind: 'text', data: { text: t } });

const cc = await bootScratch({ ccSrc, basePath: process.env.CC_BASE_PATH ?? '', log: console.log });
const browser = await chromium.launch();
let page;
// The fake CLI cannot call a tool, so the harness does it as the session, once the prompt of that turn has arrived.
let acts = []; let actError = null; let looked = 0;
const promptOf = (l) => (l.type === 'user' ? l.message.content.map((b) => b.text).join('') : null);
const acting = setInterval(() => {
  const lines = cc.received(); const fresh = lines.slice(looked).map(promptOf).filter(Boolean); looked = lines.length;
  for (const t of fresh) {
    const act = acts.findLast((a) => !a.done && t.includes(a.on)); if (!act) continue; // the session made last is the one the step works with
    act.done = true; cc.tool(act.sid, 'update_surface', act.input).catch((e) => { actError ??= e; });
  }
}, 25);
after(async () => { clearInterval(acting); await Promise.race([browser.close(), sleep(5000)]); await cc.close(); });

const update = (sid, input) => cc.tool(sid, 'update_surface', input);
const rowOf = async (sid) => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid);
/** How a message ends that the user sent from a surface, other than an answer or a plan decision. */
const PAGE = '[[cc:author:plugin-page:code-surface]]';
// What reached the CLI after `from`: prompt texts and mode changes, in order.
const inbox = (from = 0) => cc.received().slice(from).flatMap((l) => (promptOf(l) !== null ? [promptOf(l)] : l.request?.subtype === 'set_permission_mode' ? [`mode:${l.request.mode}`] : []));
const mark = () => cc.received().length;
/** A conductor with a surface, which has the strip and the bar unless `bare`. `does`: words in a prompt → the update the session makes in the turn it starts. */
async function session(name, turns, { mode, does = {}, row, first = {}, bare = false } = {}) {
  const sid = await cc.sidOf(row ?? await cc.conductor(turns, { mode }));
  if (name) await update(sid, { surface: name, title: name, ...first, layout: { ...(bare ? {} : bars), ...first.layout } });
  acts.push(...Object.entries(does).map(([on, input]) => ({ on, sid, input })));
  return sid;
}
const slow = (on, parts) => turn(on, parts, { delay_ms: 250 }); // before each line: a real turn ends only after its own update
async function show(address, viewport = { width: 1280, height: 850 }) {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 500, isMobile: viewport.width < 500 });
  page = await ctx.newPage(); page.setDefaultTimeout(12000);
  await page.goto(`${cc.url}/${address}`);
}
async function ready(frame) {
  await frame.locator('[data-dock] footer').waitFor();
  frame.say = async (t) => { await frame.getByLabel('Message to the conductor').fill(t); await frame.getByRole('button', { name: 'Send', exact: true }).click(); };
  return frame;
}
async function open(name, viewport, bare = false) {
  await show(`#plugin/code-surface/?s=${name}`, viewport);
  const f = bare ? await frameOf(page) : await ready(await frameOf(page));
  await until('the session to be followed', async () => (await cc.api('GET', '/plugins/code-surface/api/surfaces')).surfaces.find((s) => s.name === name)?.running);
  return f;
}
const shot = async (n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${n}.png`) }); } };
const chat = (sid, text) => say(cc, sid, text);
const idle = (sid) => until('the turn to end', async () => (await rowOf(sid)).status === 'idle');
/** What there was to see when a step failed. */
async function explain(name) {
  if (page) { await page.screenshot({ path: path.join(shots ?? cc.root, `failure-${name.replace(/\W+/g, '-').slice(0, 60)}.png`) }).catch(() => {}); for (const f of page.frames()) console.error(f.url(), (await Promise.race([f.evaluate(() => document.body.innerText), sleep(2000)]).catch(() => ''))?.slice(0, 600)); }
  console.error(JSON.stringify(cc.received().filter((l) => l.type === 'user').map((l) => l.message.content)).slice(-1500));
  console.error(fs.readFileSync(cc.logFile, 'utf8').slice(-1500));
}
// A step may use a surface that an earlier step of its own part made, never one of another part.
let part = 1;
const wanted = Number(process.env.E2E_PART ?? 0);
const step = (name, fn) => {
  if (process.env.E2E_ONLY ? !name.includes(process.env.E2E_ONLY) : wanted && wanted !== part) return;
  test(name, async () => {
    acts = []; actError = null;
    try {
      await fn(); await sleep(150);
      await until('its turns to end', async () => (await cc.api('GET', '/api/instances')).every((r) => r.status !== 'turn')); await sleep(400);
      if (actError) throw actError;
    } catch (e) { await explain(name); throw e; }
  });
};

step("the components of @surface/ui are cc's; only the button differs, whose long labels wrap", async () => {
  const [ours, theirs] = ['frontend/src/components/ui', path.join(ccSrc, 'web/src/components/ui')];
  const differ = fs.readdirSync(ours).filter((f) => f !== 'button.tsx' && fs.readFileSync(path.join(ours, f), 'utf8') !== (fs.existsSync(path.join(theirs, f)) ? fs.readFileSync(path.join(theirs, f), 'utf8') : null));
  assert.deepEqual(differ, [], 'these differ from the cc checkout: see "In step with cc" in docs/architecture.md');
});

step("the state that the plugin tells of a session is the one that cc's own sidebar goes by, for every combination of what a row says", async () => {
  const theirs = await import(path.resolve(ccSrc, 'shared/needsYou.ts')); const { isLiveStatus, ownsRun } = await import(path.resolve(ccSrc, 'shared/conductors.ts'));
  const WORDS = { 'on a program': 'program', 'on a worker': 'worker', 'on a job': 'job', working: 'working' };
  const ccSays = (row) => {
    if (!row || !isLiveStatus(row.status)) return row?.status === 'crashed' ? 'crashed' : 'gone';
    const seen = { ...row, live: true, status: row.displayStatus ?? row.status, onRun: ownsRun(row) }; const group = theirs.stripGroupOf(seen);
    return group === 'waiting' ? 'you' : group === 'finished' ? 'idle' : WORDS[theirs.entryReason(seen, group)];
  };
  const any = (rows, key, values) => rows.flatMap((r) => values.map((v) => ({ ...r, [key]: v })));
  let rows = [{}];
  for (const [key, values] of [['status', ['crashed', 'exited', 'idle', 'turn', 'spawning']], ['displayStatus', [undefined, 'idle', 'running', 'turn']], ['awaitingUser', [null, 'question', 'plan']],
    ['awaitingWake', [false, true]], ['waitingOnJob', [false, true]], ['backgroundRuns', [[], [{ runId: 'r' }]]]]) rows = any(rows, key, values);
  const differ = [undefined, ...rows].flatMap((row) => (stateOf(row) === ccSays(row) ? [] : [{ row, ours: stateOf(row), theirs: ccSays(row) }]));
  assert.deepEqual(differ.slice(0, 5), [], 'see "In step with cc" in docs/architecture.md');
});

step('a plan-mode conductor: the plan is drawn, sent back, planned again and approved', async () => {
  const sid = await session('plan-demo', [
    turn('START', [{ plan: `Full reasoning.\n\n${block(sent({ plan: planItem('Add the schema') }))}` }]),
    turn("I'd like to revise", [{ plan: `Second try.\n\n${block(sent({ plan: planItem('Add the schema and a test') }))}` }]),
    slow('I approve the plan', ['Started.']),
  ], { mode: 'plan', does: { 'I approve the plan': QUIET } });
  const f = await open('plan-demo');
  await f.say('START');
  await f.getByText('Add the schema').first().waitFor();
  await shot('plan-desktop');
  await f.getByRole('button', { name: 'Comment on Switch the reader' }).click();
  await f.getByLabel('Your comment on Switch the reader').fill('test it first');
  let from = mark();
  await f.getByRole('button', { name: 'Send back with 1 note' }).click();
  await f.getByText('Add the schema and a test').first().waitFor();
  assert.deepEqual(inbox(from), ["I'd like to revise the plan. Refinement notes:\nOn \"Switch the reader\" (plan/two): test it first"]);
  assert.equal((await rowOf(sid)).mode, 'plan');
  from = mark();
  await f.getByRole('button', { name: 'Approve', exact: true }).click();
  await f.getByText('You approved this plan').waitFor();
  await until('the approval to reach the CLI', () => inbox(from).length > 1); // cc confirms before that
  assert.deepEqual(inbox(from), ['mode:bypassPermissions', 'I approve the plan. Please proceed with the implementation.']);
  assert.equal((await rowOf(sid)).mode, 'bypassPermissions');
});

step('a plan overtaken by a chat message cannot be approved from a page that still shows the button', async () => {
  const sid = await session('stale-demo', [turn('START', [{ plan: block(sent({ plan: planItem('Do it') })) }]), slow('hold on', ['ok'])], { mode: 'plan', does: { 'hold on': QUIET } });
  const f = await open('stale-demo');
  await f.say('START');
  await f.getByRole('button', { name: 'Approve', exact: true }).waitFor();
  const { id } = await rowOf(sid);
  const { toolUseId } = (await cc.api('GET', `/api/instances/${id}/events`)).events.findLast((e) => e.kind === 'plan_request');
  await chat(sid, 'hold on');
  await until('the message to reach the CLI', () => inbox().at(-1) === 'hold on'); // cc confirms before that
  const from = mark();
  const res = await f.evaluate(async (t) => (await fetch('api/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: 'stale-demo', text: 'keep', plan: { action: 'approve', toolUseId: t, item: 'plan' } }) })).json(), toolUseId);
  assert.equal(res.code, 'STALE'); assert.match(res.error, /no longer waiting/);
  assert.deepEqual(inbox(from), []);
  assert.equal((await rowOf(sid)).mode, 'plan');
});

step('an answer on the surface is paired by cc with its pending AskUserQuestion; without one it is plain text', async () => {
  const next = { ...store, data: { ...store.data, prompt: 'And for tests?' } };
  const sid = await session('ask-demo', [slow('START', ['Two stores fit.', { ask: ASK }]), slow('Answer to', ['Good.']), slow('My answer to', ['Noted.'])],
    { does: { START: sent({ question: ASKS }), 'Answer to': sent({ q2: next }), 'My answer to': QUIET } });
  const f = await open('ask-demo');
  await f.say('START');
  await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  await f.getByRole('radio', { name: 'SQLite' }).click();
  let from = mark();
  await f.getByRole('button', { name: 'Send answer', exact: true }).click();
  await f.getByText('And for tests?').first().waitFor();
  await f.getByText('You answered.', { exact: true }).waitFor(); assert.ok(await f.locator('.item[data-ref=question]').getByRole('radio', { name: 'SQLite' }).isChecked());
  assert.deepEqual(inbox(from), ['Answer to "Which store?": "SQLite"']);
  const { events } = await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events`);
  const ask = events.findLast((e) => e.kind === 'user_question');
  assert.equal(events.find((e) => e.kind === 'user_echo' && e.questionAnswer)?.questionAnswer.toolUseId, ask.toolUseId, 'cc paired the answer');
  await idle(sid); assert.equal((await rowOf(sid)).awaitingUser, null); from = mark();
  await f.locator('.item[data-ref=q2]').getByText('Files').click();
  await f.getByRole('button', { name: 'Send', exact: true }).click();
  await until('the plain answer', () => inbox(from).length);
  assert.deepEqual(inbox(from), [`My answer to "And for tests?" (q2): Files${PAGE}`]);
});

step('an answer on the surface reaches its question after more events than cc returns at once', async () => {
  const sid = await session('busy-demo', [slow('START', ['Two stores fit.', { ask: ASK }]), turn('wake-callback', Array(120).fill('Working on it.')), slow('Answer to', ['Good.'])], { does: { START: sent({ question: ASKS }), 'Answer to': QUIET } });
  const f = await open('busy-demo');
  await f.say('START'); await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  let from = mark(); await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await sleep(300); await idle(sid);
  const events = async (query = '') => (await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events${query}`)).events;
  assert.ok(!(await events()).some((e) => e.kind === 'user_question'), 'cc no longer returns the question unasked');
  const all = await events('?limit=500'); const after = all.length - 1 - all.findIndex((e) => e.kind === 'user_question');
  assert.ok(after > 220, `${after} events have followed it`); console.log('   seen:', after, 'events after the question');
  assert.equal((await rowOf(sid)).awaitingUser, 'question');
  from = mark(); await f.getByRole('radio', { name: 'Files' }).click(); await f.getByRole('button', { name: 'Send answer', exact: true }).click();
  await f.getByText('You answered.', { exact: true }).waitFor(); assert.deepEqual(inbox(from), ['Answer to "Which store?": "Files"']);
  assert.ok((await events()).some((e) => e.questionAnswer), 'cc paired the answer');
});

step("a half answer is paired by cc, whose chat card marks the picked option and shows the other question as skipped", async () => {
  const two = [...ASK, { question: 'Which tags?', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }];
  const sid = await session('half-demo', [slow('START', [{ ask: two }]), slow('My answers', ['Good.'])], { does: { START: sent({ question: ASKS }), 'My answers': QUIET } });
  const f = await open('half-demo');
  await f.say('START'); await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  await f.getByRole('radio', { name: 'SQLite' }).click();
  await f.getByText('Sending also closes your conductor\'s questions: 1 of 2 has no answer yet.').waitFor();
  const from = mark(); await f.getByRole('button', { name: 'Send', exact: true }).click(); await f.getByText('You answered.', { exact: true }).waitFor();
  await until('the answer', () => inbox(from).length);
  assert.deepEqual(inbox(from), ['My answers:\n1. "Which store?": "SQLite"\n2. "Which tags?": (no answer)']);
  const { events } = await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events`);
  assert.equal(events.find((e) => e.kind === 'user_echo' && e.questionAnswer)?.questionAnswer.toolUseId, events.findLast((e) => e.kind === 'user_question').toolUseId, 'cc paired the answer');
  await idle(sid); assert.equal((await rowOf(sid)).awaitingUser, null);
  await show(`#session=${sid}`);
  const picked = async (label) => page.locator(`[data-option="${label}"]`).getAttribute('aria-pressed');
  await page.locator('[data-option="SQLite"]').waitFor(); assert.deepEqual([await picked('SQLite'), await picked('Files')], ['true', 'false']);
  assert.deepEqual(await page.locator('[data-kind=option] [data-choice]').allInnerTexts(), ['SQLite']);
  await page.locator('[data-kind=none] [data-skipped]').waitFor(); await shot('half-answer-in-chat');
});

step('an answer to another question leaves the other choice open, and ends the AskUserQuestion with a word to the conductor; two tabs share the drafts; a plan inside a page is approved', async () => {
  const tests = { ...store, data: { prompt: 'Which tests?', options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }] } };
  const sid = await session('mixed-demo', [
    slow('START', ['Which tests?']), slow('next', ['Two stores fit.', { ask: ASK }]), slow('My answer to "Which tests?"', ['Noted.']),
    turn('My answer to "Which store?"', [{ plan: `Whole plan.\n\n${block(sent({ page: { kind: 'page', data: { parts: [{ id: 'steps', kind: 'plan', data: planItem('Add it').data }] } } }))}` }]),
    slow('I approve the plan', ['Started.']),
  ], { mode: 'plan', does: { START: sent({ tests }), next: sent({ store, question: ASKS }), 'My answer to "Which tests?"': QUIET, 'I approve the plan': QUIET } });
  const f = await open('mixed-demo');
  await f.say('START'); await f.getByText('Which tests?').first().waitFor(); await idle(sid);
  await f.say('next'); await f.getByText('Which store?').first().waitFor();
  await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  let from = mark();
  const other = await page.context().newPage();
  await other.goto(`${cc.url}/plugins/code-surface/?s=mixed-demo`);
  await f.locator('.item[data-ref=tests]').getByText('Unit').click();
  await other.getByLabel('Message to the conductor').fill('typed in the second tab');
  await until('the first tab to show it', async () => (await f.getByLabel('Message to the conductor').inputValue()) === 'typed in the second tab');
  const button = (x) => x.getByRole('button', { name: 'Send', exact: true });
  await Promise.all([button(f).click(), button(other).click({ timeout: 1500 }).catch(() => {})]);
  await until('both tabs to clear', async () => !(await f.getByLabel('Message to the conductor').inputValue()) && !(await other.getByLabel('Message to the conductor').inputValue()));
  await until('the message to reach the CLI', () => inbox(from).length); // cc confirms before that
  assert.deepEqual(inbox(from), ['typed in the second tab\n\nMy answer to "Which tests?" (tests): Unit\n\nYour question "Which store?" was not answered and no longer waits: ask again if you still need it.' + PAGE]);
  await other.close(); await idle(sid);
  assert.equal((await rowOf(sid)).awaitingUser, null);
  await f.locator('.item[data-ref=question]').getByText('The conductor no longer waits for this').first().waitFor();
  from = mark();
  await f.locator('.item[data-ref=store]').getByText('Files').click();
  await button(f).click();
  await f.getByText('Full plan text').waitFor();
  assert.deepEqual(inbox(from), [`My answer to "Which store?" (store): Files${PAGE}`]);
  from = mark();
  await f.getByRole('button', { name: 'Approve', exact: true }).click();
  await f.getByText('You approved this plan').waitFor();
  await until('the approval to reach the CLI', () => inbox(from).length > 1); // cc confirms before that
  assert.deepEqual(inbox(from), ['mode:bypassPermissions', 'I approve the plan. Please proceed with the implementation.']);
});

step('an AskUserQuestion answered in chat closes on the surface, while a choice of the same words stays open; one that no ask shows is reminded', async () => {
  const sid = await session('chat-demo', [slow('START', [{ ask: ASK }]), slow('Answer to', ['Good.']), slow('My answer', ['Noted.']), turn('ASK', [{ ask: ASK }]), slow(MARKER, ['Sorry.'])],
    { does: { START: sent({ q: store, question: ASKS }), 'Answer to': QUIET, 'My answer': QUIET, [MARKER]: QUIET } });
  const f = await open('chat-demo'); await f.say('START'); await until('the question', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  await chat(sid, 'Answer to "Which store?": "SQLite"'); await until('the turn', () => inbox().at(-1).startsWith('Answer to')); await sleep(150); await idle(sid);
  await f.getByText('You answered.', { exact: true }).waitFor(); assert.equal(await f.getByRole('button', { name: 'Send answer' }).count(), 0);
  assert.ok(await f.locator('.item[data-ref=question]').getByRole('radio', { name: 'SQLite' }).isChecked());
  let from = mark(); await f.locator('.item[data-ref=q]').getByLabel('Files').click(); await f.getByRole('button', { name: 'Send', exact: true }).click(); await until('the answer', () => inbox(from).length);
  assert.deepEqual(inbox(from), [`My answer to "Which store?" (q): Files${PAGE}`]); await f.getByText('You answered: Files').waitFor(); await sleep(150); await idle(sid);
  await update(sid, sent({ question: null }));
  from = mark(); await f.say('ASK'); await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER))); assert.match(inbox(from).at(-1), /ended on a question/);
});

part = 2;
step('a session that is resumed or rewound while the surface is open keeps its shown ask and is still heard', async () => {
  const asked = (name, input) => [['user', 'START'], ['assistant', [{ type: 'tool_use', id: `tu_${name}`, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: `tu_${name}`, content: 'Delivered.' }]]];
  for (const [name, kind, lines] of [['resume-plan', 'plan', asked('ExitPlanMode', { plan: block(sent({ plan: planItem('Add the schema') })) })], ['resume-ask', 'question', asked('AskUserQuestion', { questions: ASK })]]) {
    const sid = await session(name, null, { row: await cc.resumed(lines, [turn('wake-callback', ['Noted.'])]) });
    const f = await open(name);
    if (kind === 'question') await update(sid, sent({ question: ASKS }));
    await f.getByText(kind === 'plan' ? 'Add the schema' : 'Which store?').first().waitFor(); await idle(sid);
    await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid)));
    await cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid }); await idle(sid);
    const button = f.getByRole('button', { name: 'Approve', exact: true });
    await until('the ask to be open again', async () => (await rowOf(sid)).awaitingUser === kind && (kind === 'plan' ? button.isEnabled() : f.getByRole('radio', { name: 'Files' }).isEnabled()));
    const from = mark(); await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await idle(sid);
    await sleep(1500);
    assert.deepEqual(inbox(from), [wake]);
    assert.equal((await rowOf(sid)).awaitingUser, kind);
  }
  const row = await cc.resumed([['user', 'one'], ['assistant', [{ type: 'text', text: 'ok' }]]], [slow('FIRST', ['Done.']), turn('QUIET', ['Done.']), slow(MARKER, ['Sorry.'])]);
  const sid = await session('rewind-demo', null, { row, does: { FIRST: QUIET, [MARKER]: QUIET } }); await open('rewind-demo');
  await cc.api('POST', `/api/instances/${row.id}/rewind`, { userMessageIndex: 0, text: 'one' }); await idle(sid);
  const from = mark(); await chat(sid, 'FIRST'); await until('the first turn', () => inbox(from).length); await sleep(150); await idle(sid); await chat(sid, 'QUIET');
  await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
});

step('from the Apps menu to the list and a surface; finishing disables it, and reopening goes on with the same session', async () => {
  const sid = await session('list-demo', [slow('hello', ['Hi.'])], { does: { hello: sent({ a: text('second') }) }, first: { title: 'From the list', ...sent({ a: text('first') }) } });
  await show('');
  await page.getByRole('button', { name: 'Switch app' }).first().click();
  await page.locator('[data-app-id=code-surface]').click();
  const frame = await frameOf(page);
  await frame.getByRole('heading', { name: 'Code Surface' }).waitFor(); await shot('list');
  await frame.getByText('From the list').click();
  const f = await ready(frame); await f.getByText('first').waitFor();
  await until('the address to name the surface', () => page.url().includes('s=list-demo'));
  await f.getByLabel('Message to the conductor').fill('hello');
  await f.getByRole('button', { name: 'Finish' }).click();
  await f.getByText('This surface is finished').waitFor();
  await until('the message box to go', async () => await f.getByLabel('Message to the conductor').count() === 0);
  await assert.rejects(update(sid, sent({ a: text('late') })), /finished/);
  await f.getByRole('button', { name: 'Reopen' }).click();
  await f.getByLabel('Message to the conductor').waitFor();
  assert.equal(await f.getByLabel('Message to the conductor').inputValue(), 'hello', 'what was typed before Finish is still there');
  await f.getByRole('button', { name: 'Send', exact: true }).click(); await f.getByText('second').waitFor();
});

step('a page folded into the side rail goes on: what is sent meanwhile is there when it is unfolded, with the drafts', async () => {
  const sid = await session('rail-demo', [], { first: sent({ a: text('before'), f: { kind: 'comment', data: { prompt: 'Why?' } } }) });
  const f = await open('rail-demo'); await f.getByRole('textbox', { name: 'Why?', exact: true }).fill('because');
  await page.getByRole('button', { name: 'Collapse plugin dock' }).click(); await page.locator('[data-dock-rail]').waitFor(); await sleep(300);
  const said = await update(sid, { components: { Beat: "import { useEffect, useState } from 'react';\nexport default () => { const [n, set] = useState(0); useEffect(() => { requestAnimationFrame(() => set(1)); }, []); return <p>beat {n}</p>; };" }, ...sent({ a: text('after'), d: { kind: 'diagram', data: { mermaid: 'flowchart LR; One-->Two' } }, b: { kind: 'beat' } }) });
  await sleep(4000); assert.deepEqual((said.structured ?? said).problems, []); await shot('rail');
  await page.getByRole('button', { name: 'Expand plugin dock' }).click();
  await f.getByText('after').waitFor(); await f.getByText('beat 1').waitFor(); await f.locator('.diagram svg').waitFor();
  assert.ok(await f.locator('.diagram svg').evaluate((s) => s.getBoundingClientRect().width > 100 && s.textContent.includes('Two')), 'the diagram has its size');
  assert.deepEqual((await update(sid, QUIET)).problems ?? [], []); assert.equal(await f.getByRole('textbox', { name: 'Why?', exact: true }).inputValue(), 'because');
});

step("a whole item in a worker's file, with fields that its kind does not know, is shown", async () => {
  const dir = path.join(cc.root, 'work'); fs.mkdirSync(dir); execFileSync('git', ['init', '-q', dir]); await cc.api('POST', '/api/projects/external', { name: 'work', path: dir });
  const write = (title, more) => fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ kind: 'idea', data: { pitch: title, ...more } }));
  const sid = await session('extra-demo', []); const f = await open('extra-demo'); const problems = (v) => (v.structured ?? v).problems.join('\n');
  const before = await update(sid, sent({ i: { file: { project: 'work', path: 'plan.json' } } })); assert.deepEqual([problems(before), (before.structured ?? before).no_data], ['', ['i, from plan.json in work']]); await f.getByText('Waiting for a file to be written').waitFor();
  write('First pitch', { owner: 'me', sections: [{ id: 'a', title: 'A', text: 'T', priority: 1 }] }); await f.getByText('First pitch').waitFor();
  assert.equal(problems(await update(sid, QUIET)), '');
  write('Second pitch', { owner: 'you' }); await f.getByText('Second pitch').waitFor();
});

step('agents that post with the script are followed live, as the guide says; a broken line is told once, and a comment names the line of its event', async () => {
  const sid = await session('agents-demo', [slow('checked', ['Noted.'])], { bare: true, does: { checked: QUIET } }); const found = await cc.tool(sid, 'search_library', { name: 'agent-timeline' });
  const at = /`([^`]*guide\.md)`/.exec((found.structured ?? found).matches[0].description)[1]; const guide = fs.readFileSync(at, 'utf8');
  const dir = path.join(cc.root, 'feeds'); fs.mkdirSync(dir); const feed = path.join(dir, 'feed.jsonl'); const problems = (v) => (v.structured ?? v).problems;
  const post = (...args) => execFileSync(process.execPath, [path.join(path.dirname(at), 'post.mjs'), feed, ...args]);
  post('conductor', 'note', 'Two agents start.');
  assert.deepEqual(problems(await update(sid, JSON.parse(/```json\n(\{ "layout"[\s\S]*?)```/.exec(guide)[1].replaceAll('<directory>', dir)))), []);
  const f = await open('agents-demo'); const line = f.getByRole('group', { name: 'Docs agent' }); const card = f.locator('[data-ref="agents/docs"]'); await card.getByText('Waiting', { exact: true }).waitFor();
  post('docs', 'start', 'Reading the README.'); await line.getByRole('button', { name: /Reading the README/ }).waitFor(); await card.getByText('Now: Reading the README.').waitFor();
  fs.appendFileSync(feed, 'no JSON\n'); post('docs', 'finding', 'One command was wrong.'); post('docs', 'done', 'The rest agrees.');
  await line.getByRole('button', { name: /The rest agrees/ }).waitFor(); await card.getByText('Done', { exact: true }).waitFor(); await shot('agents-demo');
  const wrong = fs.readFileSync(feed, 'utf8').split('\n').indexOf('no JSON') + 1; const own = fs.readFileSync(feed, 'utf8').split('\n').findIndex((l) => l.includes('One command')) + 1;
  assert.deepEqual([problems(await update(sid, QUIET)), problems(await update(sid, QUIET))], [[`events: Left out of ${feed}: line ${wrong} is not valid JSON.`], []]);
  await line.getByRole('button', { name: /One command was wrong/ }).click(); const event = f.locator(`[data-ref="timeline/line-${own}"]`); await event.getByRole('button', { name: /^Comment on/ }).click(); await event.getByRole('textbox').fill('is it checked?');
  const from = mark(); await f.getByRole('button', { name: 'Send', exact: true }).click(); await until('the message to reach the CLI', () => inbox(from).length); await idle(sid);
  assert.deepEqual(inbox(from), [`On "Docs agent: One command was wrong." (timeline/line-${own}): is it checked?${PAGE}`]);
});

part = 3;
step('after a restart of cc, the plan approved before it is not taken for the plan of the next turn', async () => {
  const row = await cc.resumed([['user', 'START'], ['assistant', [{ type: 'tool_use', id: 'tu_plan', name: 'ExitPlanMode', input: { plan: '# An old plan' } }]],
    ['user', [{ type: 'tool_result', tool_use_id: 'tu_plan', content: 'Delivered.' }]], ['user', 'I approve the plan. Please proceed with the implementation.'], ['assistant', [{ type: 'text', text: 'Started.' }]]],
  [slow('WRITE', ['Done.']), turn('QUIET', ['Done.']), slow(MARKER, ['Sorry.'])]);
  const sid = await session('restart-demo', null, { row, does: { WRITE: sent({ q: store }), [MARKER]: QUIET } }); const f = await open('restart-demo');
  const { events } = await cc.api('GET', `/api/instances/${row.id}/events`);
  assert.ok(events.some((e) => e.kind === 'plan_request') && events.some((e) => e.subtype === 'history_replayed') && !events.some((e) => e.kind === 'turn_end'), 'the replayed history has the plan, the mark and no turn end');
  const from = mark();
  await f.say('WRITE'); await until('the turn', () => inbox(from).length); await idle(sid);
  await sleep(1500);
  assert.deepEqual(inbox(from), [`WRITE${PAGE}`]);
  await f.say('QUIET');
  await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
  assert.match(inbox(from).at(-1), /ended without updating/);
});

step('an open plan and an open question outlive a restart of cc and a resume; one that a rewind takes away can no longer be decided', async () => {
  const use = (id, name, input) => [['assistant', [{ type: 'tool_use', id, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: id, content: 'Delivered.' }]]];
  const before = [['user', 'one'], ['assistant', [{ type: 'text', text: 'ok' }]], ['user', 'START']];
  const turns = [slow('I approve the plan', ['Started.']), slow('Answer to', ['Good.']), slow('My answer', ['Good.']), turn('✅', ['Back.']), slow(MARKER, ['Sorry.'])];
  const quiet = { 'I approve the plan': QUIET, 'Answer to': QUIET, 'My answer': QUIET, [MARKER]: QUIET };
  // Each session gets ids of its own, as cc's are: a plan that one surface has had goes to no other.
  const cases = { plan: { lines: (how) => [...before, ...use(`tu_p_${how}`, 'ExitPlanMode', { plan: block(sent({ plan: planItem('Add the schema') })) })], button: (f) => f.getByRole('button', { name: 'Approve', exact: true }), sent: /^I approve the plan\./ },
    question: { lines: (how) => [...before, ...use(`tu_q_${how}`, 'AskUserQuestion', { questions: ASK })], button: (f) => f.getByRole('radio', { name: 'Files' }), sent: /^Answer to "Which store\?": "Files"$/ } };
  const stop = async (sid) => { await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid))); };
  const resume = (sid) => cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid });
  for (const [what, c] of Object.entries(cases)) for (const how of ['restarted', 'resumed', 'rewound']) {
    const name = `${how}-${what}`; const sid = await session(name, null, { row: await cc.resumed(c.lines(how), turns), does: quiet });
    let f = await open(name); if (what === 'question') await update(sid, sent({ question: ASKS }));
    await until(`the ${what} to be open`, () => c.button(f).isEnabled());
    if (how === 'restarted') await cc.restart();
    if (how === 'resumed') { await stop(sid); await f.getByText('The conductor session of this surface is not running').waitFor(); await resume(sid); }
    if (how === 'rewound') {
      await cc.api('POST', `/api/instances/${(await rowOf(sid)).id}/rewind`, { userMessageIndex: 1, text: 'START' }); await idle(sid);
      if (what === 'plan') { await f.getByText('no longer waiting for a decision').waitFor(); assert.ok(await c.button(f).isDisabled()); console.log('   seen:', name, '→ Approve is off:', await f.locator('.warn').last().innerText()); continue; }
      // The question follows cc: it is over there, so it takes no answer here.
      await f.getByText('The conductor no longer waits for this').waitFor(); assert.ok(await c.button(f).isDisabled()); assert.equal(await f.getByRole('button', { name: 'Send answer' }).count(), 0);
      console.log('   seen:', name, '→ the question is closed'); continue;
    }
    await until('the session to be back', async () => (await rowOf(sid))?.awaitingUser === (what === 'plan' ? 'plan' : 'question'), 30000);
    await until(`the ${what} to be open again on the same page`, async () => !(await f.getByText('Reconnecting').count()) && c.button(f).isEnabled(), 30000);
    const from = mark(); await c.button(f).click(); if (what === 'question') await f.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the decision', () => inbox(from).some((x) => c.sent.test(x)));
    assert.ok(!inbox(from).some((x) => x.startsWith(MARKER)), 'no reminder'); console.log('   seen:', name, '→', inbox(from).at(-1));
    await idle(sid);
  }
});

step('a question answered before the surface was made stays away when a resume brings it back among the latest events', async () => {
  const asks = turn('START', [{ ask: ASK }]);
  const works = turn('Answer to', Array.from({ length: 120 }, () => ({ call: QUIET })));
  const sid = await session(null, [asks, works]);
  await chat(sid, 'START'); await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  await chat(sid, 'Answer to "Which store?": "SQLite"'); await until('the work', async () => (await rowOf(sid)).status === 'idle' && inbox().includes('Answer to "Which store?": "SQLite"'), 60000);
  const latest = async () => (await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events?limit=500`)).events;
  assert.ok(!(await latest()).some((e) => e.kind === 'user_question'), 'the question is further back than the latest events');
  await update(sid, { surface: 'late-demo', title: 'Late', layout: { ...bars, question: ASKS } });
  const f = await open('late-demo'); const q = f.locator('.item[data-ref=question]'); await q.waitFor({ state: 'attached' });
  assert.equal(await q.innerText(), '');
  const saved = (prompt, played) => [['user', prompt], ...played.emit.filter((e) => e.type === 'assistant' || e.type === 'user').map((e) => [e.type, e.message.content, e.message.id])];
  const cli = cc.backingId(sid);
  await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid)));
  await f.getByText('The conductor session of this surface is not running').waitFor();
  cc.transcript(cli, [...saved('START', asks), ...saved('Answer to "Which store?": "SQLite"', works)]);
  await cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid });
  await until('the session to be back', async () => (await rowOf(sid))?.status === 'idle', 30000);
  assert.ok((await latest()).some((e) => e.kind === 'user_question'), 'the replay reaches back to it');
  await until('the page to follow', async () => !(await f.getByText('The conductor session of this surface is not running').count())); await sleep(1500);
  assert.equal(await q.innerText(), ''); await shot('question-after-resume');
});

step('a worker that calls a tool is refused, and the surface does not change', async () => {
  const boss = await session('boss-demo', [turn('', ['ok'])], { first: sent({ a: text('mine') }) });
  const spawned = await (await fetch(`${cc.url}/mcp/${boss}/tools/spawn_instance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'code-surface', playbook: 'freeform', stage: 'freeform' }) })).json();
  const worker = await until('the worker', async () => (await cc.api('GET', '/api/instances')).find((r) => r.conducted && r.sessionId), 8000).catch(() => { throw new Error(JSON.stringify(spawned)); });
  for (const [tool, input] of [['update_surface', { surface: 'boss-demo', ...sent({ a: text('theirs') }) }], ['read_surface', { surface: 'boss-demo' }], ['search_library', {}], ['propose_save', { type: 'component', name: 'X', description: 'x' }]]) await assert.rejects(cc.tool(worker.sessionId, tool, input), (e) => { if (tool === 'update_surface') console.log('   seen:', e.message); return /conductor-only tool/.test(e.message); });
  assert.match(JSON.stringify(await cc.tool(boss, 'read_surface', { context: ['a'] })), /mine/);
});

step('a component that throws, and one that fails only on file data: the user goes on, and the conductor hears where', async () => {
  fs.mkdirSync(path.join(cc.root, 'data'), { recursive: true }); execFileSync('git', ['init', '-q', path.join(cc.root, 'data')]); await cc.api('POST', '/api/projects/external', { name: 'data', path: path.join(cc.root, 'data') });
  const file = path.join(cc.root, 'data/rows.json'); fs.writeFileSync(file, '[{"n":"one"}]');
  const sid = await session('fail-demo', [1, 2].map(() => slow(MARKER, ['Sorry.']))); const f = await open('fail-demo'); const notice = f.getByText("This part doesn't work right now. The conductor has been told.");
  const body = (effect, draw = '') => `import { useEffect } from 'react';\nexport default function Rows({ data }) {\n  useEffect(() => { ${effect} }, [data]);\n  return <p>rows: {data.rows.map((r) => r.n${draw}).join()}</p>;\n}`;
  const send = (source) => update(sid, { components: { Rows: source } });
  const problems = (v) => (v.structured ?? v).problems.join('\n');
  const reminded = async (from, words) => { const x = await until('the message', () => inbox(from).find((m) => m.startsWith(MARKER))); assert.match(x, words); await sleep(300); await idle(sid); return x; };
  assert.equal(problems(await update(sid, { ...sent({ r: { kind: 'rows', data: { rows: { file: { project: 'data', path: 'rows.json' } } } }, q: store }), components: { Rows: body('') } })), '');
  await f.getByText('rows: one').waitFor();
  let from = mark(); await send(body("throw new Error('broken on purpose');")); await notice.waitFor(); console.log('   seen, throws:', await reminded(from, /Rows\.tsx:3.*broken on purpose/));
  await f.getByLabel('Files').click(); assert.ok(await f.getByLabel('Files').isChecked(), 'the neighbour works'); await shot('failed');
  // Data that the drawing cannot take: the workshop finds it, and the page keeps the content that worked.
  await send(body('', '.toUpperCase()')); await f.getByText('rows: ONE').waitFor();
  fs.writeFileSync(file, '[{"n":5}]'); console.log('   seen, bad file data:', await until('the conductor to hear of it', async () => { const p = problems(await update(sid, QUIET)); return /toUpperCase/.test(p) && p; })); await f.getByText('rows: ONE').waitFor();
  fs.writeFileSync(file, '[{"n":"two"}]'); await f.getByText('rows: TWO').waitFor();
  // Data that only an effect cannot take: nothing but the page can find it.
  await send(body("if (data.rows[0].n === 'bad') throw new Error('effect on data');")); await f.getByText('rows: two').waitFor();
  from = mark(); fs.writeFileSync(file, '[{"n":"bad"}]'); await notice.waitFor(); console.log('   seen, bad data in an effect:', await reminded(from, /effect on data/));
  fs.writeFileSync(file, '[{"n":"good"}]'); await f.getByText('rows: good').waitFor();
});

step('a choice is made, changed, noted and sent with the keyboard alone', async () => {
  const sid = await session('keys-demo', [slow('My answer', ['Noted.'])], { does: { 'My answer': QUIET }, first: sent({ q: store, m: { kind: 'choice', data: { prompt: 'Which tests?', multi: true, options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }] } } }) });
  const f = await open('keys-demo'); const focused = () => f.evaluate(() => { const e = document.activeElement; return e.closest('label')?.innerText.split('\n')[0] || e.getAttribute('aria-label') || e.innerText; });
  await f.getByRole('button', { name: 'Comment on q' }).focus();
  const seen = []; const key = async (k) => { await page.keyboard.press(k); seen.push(`${k}: ${await focused()}`); };
  await key('Tab'); await key('Space'); assert.ok(await f.getByLabel('SQLite').isChecked());
  await key('ArrowDown'); assert.ok(await f.getByLabel('Files').isChecked() && !(await f.getByLabel('SQLite').isChecked()), 'an arrow moves the pick'); 
  await key('Tab'); assert.equal(await focused(), 'Your own words on Which store?'); await page.keyboard.type('for now');
  await f.getByLabel('Unit').focus(); await key('Space'); await key('Tab'); await key('Space'); await key('Space'); assert.ok(await f.getByLabel('Unit').isChecked() && !(await f.getByLabel('End to end').isChecked()));
  const from = mark(); await f.getByLabel('Message to the conductor').focus(); await page.keyboard.press('Enter');
  await until('the answers', () => inbox(from).length); console.log('   seen:', seen.join(' | '), '→', inbox(from)[0]);
  assert.match(inbox(from)[0], /\(q\): Files\. Note: for now[^]*\(m\): Unit\[\[cc:author:plugin-page:code-surface\]\]$/);
  assert.ok(sid);
});

step("a worker's wake-up that ends without an update leaves a shown plan and a shown question pending, and both can be decided", async () => {
  for (const [name, kind, first, does] of [['wake-plan', 'plan', turn('START', [{ plan: block(sent({ plan: planItem('Add the schema') })) }]), {}], ['wake-question', 'question', slow('START', ['Two stores fit.', { ask: ASK }]), { START: sent({ question: ASKS }) }]]) {
    const sid = await session(name, [first, turn('wake-callback', ['Noted.']), slow('I approve the plan', ['Started.']), slow('Answer to', ['Good.'])], { does: { ...does, 'I approve the plan': QUIET, 'Answer to': QUIET } });
    const f = await open(name);
    await f.say('START'); await f.getByText(kind === 'plan' ? 'Add the schema' : 'Which store?').first().waitFor();
    await until('the ask', async () => (await rowOf(sid)).awaitingUser === kind); await idle(sid);
    const from = mark();
    await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await idle(sid);
    await sleep(1500);
    assert.deepEqual(inbox(from), [wake]);
    assert.equal((await rowOf(sid)).awaitingUser, kind);
    if (kind === 'plan') await f.getByRole('button', { name: 'Approve', exact: true }).click();
    else { await f.getByText('Files').first().click(); await f.getByRole('button', { name: 'Send', exact: true }).click(); }
    await until('the decision', () => inbox(from).length > 1);
    assert.equal(inbox(from).at(-1), kind === 'plan' ? 'I approve the plan. Please proceed with the implementation.' : 'Answer to "Which store?": "Files"');
  }
});

part = 4;
step('a plan with a mistake is told when the page opens, and presented again it is approved; a silent turn after that is reminded', async () => {
  const wrong = planItem('Do it'); wrong.data.items[1].detail = 'x';
  const sid = await session('first-plan', [turn('START', [{ plan: block(sent({ plan: wrong })) }]), turn(MARKER, [{ plan: block(sent({ plan: planItem('Do it well') })) }]), turn('I approve', ['Done.']), turn(MARKER, ['Sorry.'])], { mode: 'plan' });
  let from = mark(); await chat(sid, 'START'); await until('the plan', async () => (await rowOf(sid)).awaitingUser === 'plan'); await idle(sid);
  const f = await open('first-plan'); await until('the reason', () => inbox(from).some((x) => x.startsWith(MARKER) && /no field "detail"/.test(x))); console.log('   seen:', inbox(from).at(-1));
  await f.getByText('Do it well').first().waitFor(); await page.close(); from = mark();
  await (await open('first-plan')).getByRole('button', { name: 'Approve', exact: true }).click();
  await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER))); assert.match(inbox(from).at(-1), /ended without updating/);
});

step('a silent turn gets one reminder, then the notice, which opens the session dialog; phone width', async () => {
  await session('quiet-demo', [slow('HELLO', ['Hi.']), turn('START', ['All done.']), turn(MARKER, ['Hm.']), slow('from the dialog', ['Hi.'])], { does: { HELLO: QUIET, 'from the dialog': sent({ c: compare, q: store }) } });
  const f = await open('quiet-demo', { width: 390, height: 844 });
  await f.say('HELLO'); await until('the first turn', () => inbox().includes(`HELLO${PAGE}`)); await sleep(300); await until('it to end', async () => (await cc.api('GET', '/api/instances')).every((x) => x.status !== 'turn'));
  const from = mark();
  await f.say('START');
  await f.getByText('The last turn ended without an update here.').waitFor();
  await sleep(1500);
  assert.equal(inbox(from).filter((t) => t.startsWith(MARKER)).length, 1);
  assert.equal(page.frames().some((x) => x.url().includes('focus=')), false, 'no dialog by itself');
  await shot('notice-phone');
  await f.getByRole('button', { name: 'Open the session' }).click();
  const d = await until('the dialog', () => page.frames().find((x) => x.url().includes('focus=')));
  await d.getByText('All done.').first().waitFor();
  await d.locator('textarea').first().fill('from the dialog');
  await shot('dialog-phone');
  await d.getByRole('button', { name: /^send/i }).first().click();
  await f.getByRole('button', { name: 'Close', exact: true }).click();
  await f.getByText('Where to keep the data').waitFor();
  assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('compare-phone');
});

const gauge = (word) => `import { useKept, Part } from '@surface/kit';
import { Button } from '@surface/ui';
import Table from '@surface/components/Table';
import { useEffect, useState } from 'react';
export const about = { description: 'A number that can be hidden.', example: { value: 5, rows: [] } };
export const check = (d) => (typeof d.value === 'number' ? null : '"value" must be a number.');
export default function Gauge({ data }) {
const [open, setOpen] = useKept('open', true); const [ran, setRan] = useState(false);
useEffect(() => { setRan(true); }, []);
return <div className="text-primary"><Button onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</Button>{open && <Part id="value">${word} {data.value}{ran && ' for sure'}</Part>}
  <Table data={{ columns: [{ id: 'n', label: 'N' }], rows: data.rows }} /></div>;
}`;
step('a component with state, live data and another inside; a broken change leaves the page as it was', async () => {
  fs.mkdirSync(path.join(cc.root, 'other'), { recursive: true }); execFileSync('git', ['init', '-q', path.join(cc.root, 'other')]);
  await cc.api('POST', '/api/projects/external', { name: 'other', path: path.join(cc.root, 'other') });
  const rows = path.join(cc.root, 'other/rows.json'); fs.writeFileSync(rows, JSON.stringify([{ id: 'a', n: 'first row' }]));
  const sid = await session('gauge-demo', []);
  const f = await open('gauge-demo');
  const v = await update(sid, { ...sent({ g: { kind: 'gauge', data: { value: 7, rows: { file: { project: 'other', path: 'rows.json' } } } }, a: text('neighbour') }), components: { Gauge: gauge('at') } });
  assert.deepEqual(v.structured?.problems ?? v.problems, []);
  await f.getByText('at 7 for sure').waitFor(); await f.getByText('first row').waitFor(); await shot('component');
  fs.writeFileSync(rows, JSON.stringify([{ id: 'a', n: 'second row' }])); await f.getByText('second row').waitFor();
  await f.getByRole('button', { name: 'Hide' }).click(); await f.getByText('at 7').waitFor({ state: 'detached' });
  await assert.rejects(update(sid, { components: { Gauge: gauge('at').replace('return <div', 'data.nope.x; return <div') } }), /Gauge\.tsx:10/);
  await update(sid, { components: { Gauge: gauge('now') } });
  await f.getByRole('button', { name: 'Show' }).click(); await f.getByText('now 7 for sure').waitFor();
});

step('a component is offered, saved by the user, and used on a surface of another session', async () => {
  const sid = await session('offer-demo', [], { first: { components: { Gauge: gauge('saved') }, ...sent({ a: text('hello'), offers: { kind: 'save-offer' } }) } });
  const f = await open('offer-demo');
  await cc.tool(sid, 'propose_save', { type: 'component', name: 'Gauge', description: 'A number that can be hidden' });
  await f.getByText('A component for all projects').waitFor(); await f.getByText('saved 5').waitFor(); await shot('proposal');
  assert.equal(fs.existsSync(path.join(cc.dataDir, 'library')), false);
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await until('the library', () => fs.existsSync(path.join(cc.dataDir, 'library/all/components/Gauge/1/entry.json')));
  assert.match(JSON.stringify(await update(sid, QUIET)), /user saved the component Gauge/);
  await session('reuse-demo', [], { first: { template: 'shape-an-idea', ...sent({ g: { kind: 'gauge', data: { value: 3, rows: [] } } }) } });
  await (await open('reuse-demo')).getByText('saved 3 for sure').waitFor();
});

step('a template is offered from a filled surface, saved by the user, and put up by another session in one call, which waits and is filled', async () => {
  const sid = await session('tpl-source', [], { first: sent({ what: { kind: 'text', title: 'What is being decided', data: { text: 'Where this job keeps its data.' } }, offers: { kind: 'save-offer' } }) });
  const f = await open('tpl-source');
  await cc.tool(sid, 'propose_save', { type: 'template', name: 'decide', description: 'Decide one thing', guide: 'Ask what is to be decided.', context: { what: { text: 'A made-up decision.' } } });
  await f.getByText('A template for all projects').waitFor(); await f.getByText('A made-up decision.').waitFor(); await f.getByText(/The same for every job/).waitFor(); await shot('proposal-template');
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await until('the library', () => fs.existsSync(path.join(cc.dataDir, 'library/all/templates/decide/1/entry.json')));
  const other = await session('tpl-reuse', [], { bare: true, first: { template: 'decide' } });
  const g = await open('tpl-reuse'); await g.getByText('Waiting for content.').waitFor(); await g.getByText('What is being decided').waitFor(); await shot('template-waiting');
  await update(other, { set: { what: { text: 'This job decides where to keep its data.' } } });
  await g.getByText('This job decides where to keep its data.').waitFor(); assert.equal(await g.getByText('Waiting for content.').count(), 0); await shot('template-filled');
});

step('review-a-plan is put up by its name, and a plan whose block has only set is approved on the surface', async () => {
  await session('review-demo', [turn('START', [{ plan: block({ set: { plan: planItem('Add the schema').data } }) }]), slow('I approve the plan', ['Started.'])], { mode: 'plan', bare: true, first: { template: 'review-a-plan' }, does: { 'I approve the plan': QUIET } });
  const f = await open('review-demo'); await f.getByText('Waiting for content.').first().waitFor();
  await f.say('START'); await f.getByText('Add the schema').first().waitFor();
  const from = mark(); await f.getByRole('button', { name: 'Approve', exact: true }).click(); await f.getByText('You approved this plan').waitFor();
  await until('the approval to reach the CLI', () => inbox(from).length > 1);
  assert.deepEqual(inbox(from), ['mode:bypassPermissions', 'I approve the plan. Please proceed with the implementation.']);
});

step('a change of the plan that waits is answered with what it did to Approve, and the page shows it off', async () => {
  const sid = await session('changed-demo', [turn('START', [{ plan: block(sent({ plan: planItem('Do it') })) }])], { mode: 'plan' });
  await chat(sid, 'START'); await until('the plan to be pending', async () => (await rowOf(sid)).awaitingUser === 'plan'); await idle(sid);
  const { problems } = await update(sid, { set: { 'plan/items/one/title': 'Do it otherwise' } }); // no page was opened: the call applies the block first
  assert.deepEqual(problems, ["plan: This changed the plan that waits for the user's approval, so Approve is now off. Call ExitPlanMode again, with a ```surface block in the plan: a `set` of only what changed is enough."]);
  const f = await open('changed-demo'); await f.getByText('Do it otherwise').first().waitFor(); await f.getByText(/no longer the plan that the conductor submitted/).waitFor();
  assert.ok(await f.getByRole('button', { name: 'Approve', exact: true }).isDisabled()); await shot('plan-changed');
});

step('a plan that was approved in chat while no page was opened is there for a later set, far back in the session', async () => {
  const work = Array.from({ length: 600 }, (_, i) => `working ${i}`);
  const sid = await session('unopened-demo', [turn('START', [{ plan: block(sent({ plan: planItem('Do it') })) }]), turn('I approve the plan', work)], { mode: 'plan' });
  await chat(sid, 'START'); await until('the plan to be pending', async () => (await rowOf(sid)).awaitingUser === 'plan'); await idle(sid);
  await chat(sid, 'I approve the plan.'); await until('the work', async () => (await rowOf(sid)).status === 'idle' && inbox().includes('I approve the plan.'), 60000);
  const latest = await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events?limit=500`);
  assert.ok(latest.hasMore && !latest.events.some((e) => e.kind === 'plan_request'), 'the plan is further back than cc hands out at once');
  assert.deepEqual((await update(sid, { set: { 'plan/items/two/title': 'Reader switched' } })).problems, []);
  const f = await open('unopened-demo'); await f.getByText('Reader switched').first().waitFor(); await f.getByText('Do it').first().waitFor(); await shot('plan-unopened');
});

step('compare-options is put up by its name, and its AskUserQuestion is answered there', async () => {
  const sid = await session('compare-demo', [slow('START', ['Two stores fit.', { ask: ASK }]), slow('Answer to', ['Good.'])], { bare: true, first: { template: 'compare-options' }, does: { 'Answer to': QUIET, START: QUIET } });
  const f = await open('compare-demo'); await f.getByText('Waiting for content.').first().waitFor();
  assert.equal(await f.locator('.item[data-ref=question]').innerText(), '');
  await f.say('START'); await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
  const q = f.locator('.item[data-ref=question]'); await q.getByRole('radio', { name: 'SQLite' }).click(); await shot('template-asked');
  const from = mark(); await q.getByRole('button', { name: 'Send answer', exact: true }).click();
  await f.getByText('You answered.', { exact: true }).waitFor(); await until('the answer', () => inbox(from).length);
  assert.deepEqual(inbox(from), ['Answer to "Which store?": "SQLite"']);
});

step('a file on another System is shown with its source, and said to be unreachable when it is', async () => {
  const far = path.join(cc.root, 'far'); const down = path.join(cc.root, 'far-is-down');
  fs.mkdirSync(far); execFileSync('git', ['init', '-q', far]); fs.writeFileSync(path.join(far, 'note.md'), 'from afar');
  // cc's reference provider, which can be made to fail.
  await cc.api('POST', '/api/settings/systems', { id: 'refbox', label: 'Reference box', launch: ['sh', '-c', `[ ! -e "${down}" ] && exec "${process.execPath}" "${path.join(cc.root, 'cc/src/systems/referenceProvider.ts')}"`] });
  const made = await cc.api('POST', '/api/projects/external', { name: 'far', path: far, system: 'refbox' }); assert.notEqual(made.ok, false, JSON.stringify(made));
  const sid = await session('far-demo', [], { first: sent({ n: { kind: 'text', data: { text: { file: { project: 'far', path: 'note.md' } } } } }) });
  const f = await open('far-demo');
  await f.getByText('from afar').waitFor(); await f.getByText(/^From far on refbox, read/).waitFor(); await shot('remote');
  fs.writeFileSync(path.join(far, 'note.md'), 'changed afar'); await f.getByRole('button', { name: 'Refresh' }).click(); await f.getByText('changed afar').waitFor();
  fs.writeFileSync(down, ''); for (const pid of cc.pids('referenceProvider')) process.kill(pid, 'SIGKILL');
  await f.getByRole('button', { name: 'Refresh' }).click();
  await f.getByText(/refbox cannot be reached\. Showing what was read at/).waitFor({ timeout: 30000 }); await shot('remote-unreachable');
  assert.ok(await f.getByText('changed afar').isVisible());
  fs.rmSync(down); assert.ok(sid);
});

step('the page comes back by itself, with its content, when the plugin restarts', async () => {
  const sid = await session('back-demo', [], { first: sent({ a: text('before') }) });
  const f = await open('back-demo'); await f.getByText('before').waitFor();
  await f.getByLabel('Message to the conductor').fill('half a sen');
  await cc.plugins('stop'); await cc.plugins('start');
  await update(sid, sent({ a: text('after') }));
  await f.getByText('after').waitFor({ timeout: 20000 });
  await until('it to be connected', async () => !(await f.getByText('Reconnecting…').count()));
  assert.equal(await f.getByLabel('Message to the conductor').inputValue(), 'half a sen');
});

part = 5;
const SIZES = [['desktop', { width: 1280, height: 850 }], ['phone', { width: 390, height: 844 }]];
/** Two buttons over the whole screen, each of which sends at once. `once`: they are off until the surface is updated. */
const verdict = (once) => `import { SendStatus, useAddress, useDraft, useSurface } from '@surface/kit';
import { Button } from '@surface/ui';
export default function Verdict({ data }) {
const [, enter, sendThis] = useDraft('fields', useAddress()); const off = useSurface((s) => s.finished || !!s.sent)${once ? '' : ' && false'};
const press = (value) => { enter({ label: data.question, value }); sendThis(); };
return <div className="grid h-full place-content-center gap-3 p-6 text-center"><h1 className="text-xl font-semibold">{data.question}</h1>
  <Button disabled={off} onClick={() => press('Yes')}>Yes</Button><Button disabled={off} variant="outline" onClick={() => press('No')}>No</Button><SendStatus /></div>;
}`;
const alone = (question, once = true) => ({ bare: true, first: { ...sent({ v: { kind: 'verdict', data: { question } } }), components: { Verdict: verdict(once) } } });
/** Opens the surface as its link in the session's chat does: with that session selected in cc. */
async function openFrom(sid, name, viewport) {
  await show(`#session=${sid}`, viewport); await page.locator('textarea').first().waitFor();
  await page.goto(`${cc.url}/#plugin/code-surface/?s=${name}`); return frameOf(page);
}

step('a surface of two buttons only: a press reaches the conductor once and alone, and its update replaces the surface', async () => {
  for (const [size, viewport] of SIZES) {
    const name = `buttons-${size}`; const question = `Ship it from the ${size}?`;
    await session(name, [slow(question, ['Shipping.'])], { does: { [question]: sent({ v: null, done: text('It is on its way.') }) }, ...alone(question) });
    const f = await open(name, viewport, true); await f.getByRole('button', { name: 'Yes', exact: true }).waitFor(); await shot(`buttons-${size}`);
    assert.deepEqual(await f.evaluate(() => { const b = document.querySelector('main .grid').getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }), await f.evaluate(() => [0, 0, innerWidth, innerHeight]), 'it has the whole frame');
    const from = mark(); await f.getByRole('button', { name: 'Yes', exact: true }).click();
    await f.getByText('It is on its way.').waitFor(); assert.equal(await f.getByRole('button', { name: 'Yes', exact: true }).count(), 0);
    await sleep(500); assert.deepEqual(inbox(from), [`"${question}" (v): Yes${PAGE}`]);
  }
});

step('two quick presses into a running turn both arrive, in order and once', async () => {
  for (const [size, viewport] of SIZES) {
    const name = `quick-${size}`; const long = turn(`LONG ${size}`, ['One.', 'Two.', 'Three.'], { delay_ms: 250 });
    const sid = await session(name, [long, slow('Yes', ['Noted.']), slow('No', ['Noted.'])], { does: { [`LONG ${size}`]: QUIET, '(v): Yes': QUIET, '(v): No': QUIET }, ...alone('Go on?', false) });
    const f = await open(name, viewport, true); await f.getByRole('button', { name: 'Yes', exact: true }).waitFor();
    const from = mark(); await chat(sid, `LONG ${size}`); await until('the turn to run', async () => (await rowOf(sid)).status === 'turn');
    await f.getByRole('button', { name: 'Yes', exact: true }).click(); await f.getByRole('button', { name: 'No', exact: true }).click();
    assert.equal((await rowOf(sid)).status, 'turn', 'the turn still runs');
    // cc puts words of its own before a message that arrives during a turn.
    const arrived = () => inbox(from).flatMap((x) => (x.endsWith(PAGE) ? /"Go on\?" \(v\): \w+$/.exec(x.slice(0, -PAGE.length)) ?? [] : [])); await until('both', () => arrived().length > 1); await sleep(800);
    assert.deepEqual(arrived(), ['"Go on?" (v): Yes', '"Go on?" (v): No']);
  }
});

step("a surface whose own bar breaks: the notice shows, and cc's own bar leads to a chat in which a message arrives", async () => {
  for (const [size, viewport] of SIZES) {
    const name = `broken-bar-${size}`; const words = `fix your bar on the ${size}`;
    const sid = await session(name, [slow(MARKER, ['Sorry.']), slow(words, ['Yes.'])], { does: { [MARKER]: QUIET, [words]: QUIET }, bare: true, first: { ...sent({ a: text('The plan is ready.'), mine: { kind: 'mine' } }),
      components: { Mine: "import { useEffect } from 'react';\nexport default () => { useEffect(() => { throw new Error('bar broken on purpose'); }, []); return <footer>my bar</footer>; };" } } });
    const f = await openFrom(sid, name, viewport);
    await f.getByText("This part doesn't work right now. The conductor has been told.").waitFor(); assert.ok(await f.getByText('The plan is ready.').isVisible());
    await until('the conductor to be told', () => inbox().some((x) => x.startsWith(MARKER) && x.includes('bar broken on purpose'))); await sleep(300); await idle(sid); await shot(`broken-bar-${size}`);
    await page.getByRole('button', { name: size === 'phone' ? 'Close plugin' : 'Dock to side' }).click();
    const from = mark(); await page.locator('textarea').first().fill(words); await shot(`broken-bar-chat-${size}`); await page.getByRole('button', { name: /^send/i }).first().click();
    await until('the message', () => inbox(from).includes(words)); assert.equal((await rowOf(sid)).sessionId, sid);
    if (size === 'desktop') assert.ok(await f.getByText('The plan is ready.').isVisible(), 'the surface stays beside the chat');
  }
});

step('a surface finished without a strip is reopened from the list, and goes on', async () => {
  for (const [size, viewport] of SIZES) {
    const name = `stripless-${size}`; const sid = await session(name, [slow('Go on', ['Good.'])], { does: { 'Go on': sent({ v: null, a: text('and it went on') }) }, ...alone('Go on now?') });
    const f = await openFrom(sid, name, viewport); await f.getByRole('button', { name: 'Yes', exact: true }).waitFor(); await update(sid, { finished: true });
    await until('its buttons to be off', () => f.getByRole('button', { name: 'Yes', exact: true }).isDisabled());
    // On a desktop cc offers Collapse here; its app switcher leaves the page on both.
    if (size === 'phone') await page.getByRole('button', { name: 'Close plugin' }).click(); else { await page.getByRole('button', { name: 'Switch app' }).last().click(); await page.getByRole('menuitemradio', { name: 'Conductor' }).click(); }
    await page.locator('textarea').first().waitFor(); if (size === 'phone') await page.getByRole('button', { name: 'Open sidebar' }).first().click();
    await page.getByRole('button', { name: 'Switch app' }).first().click(); await page.locator('[data-app-id=code-surface]').click();
    const list = await frameOf(page); await list.getByRole('heading', { name: 'Code Surface' }).waitFor(); await sleep(300); await shot(`list-finished-${size}`);
    await list.getByRole('button', { name: `Reopen ${name}` }).click(); await list.getByRole('button', { name: `Reopen ${name}` }).waitFor({ state: 'detached' });
    await list.getByText(name).click(); await list.getByRole('button', { name: 'Yes', exact: true }).click(); await list.getByText('and it went on').waitFor();
  }
});

part = 6;
const count = async (f, words) => Number((await f.getByRole('button', { name: words }).allInnerTexts()).join().match(/\d+/)?.[0] ?? 0);
const long = text(Array(30).fill('A line that stays.').join('\n\n'));
step('three items changed while the page was closed are counted when it opens, and the taps reach them', async () => {
  for (const [size, viewport] of SIZES) {
    const name = `changed-${size}`; const sid = await session(name, [], { first: sent({ a: text('one'), f1: long, b: text('two'), f2: long, c: text('three') }) });
    const f = await open(name, viewport); await f.getByText('three').waitFor(); await sleep(300); assert.equal(await f.locator('.mark, .count').count(), 0, 'a first visit marks nothing');
    await f.goto('about:blank'); await update(sid, sent({ a: text('one now'), b: text('two now') })); await update(sid, sent({ c: text('three now') }));
    await page.goto('about:blank'); await page.goto(`${cc.url}/#plugin/code-surface/?s=${name}`); const g = await ready(await frameOf(page)); await until('the count', async () => await count(g, /changed\. Go/) === 3); await shot(`changed-${size}`);
    for (const [words, left] of [['one now', 2], ['two now', 1], ['three now', 0]]) {
      await g.getByRole('button', { name: /changed\. Go/ }).click(); await until(`${words} to be in view`, () => g.getByText(words).evaluate((e) => { const b = e.getBoundingClientRect(); const m = document.querySelector('main').getBoundingClientRect(); return b.top >= m.top && b.bottom <= m.bottom; }));
      await until(`${left} to be left`, async () => await count(g, /changed\. Go/) === left);
    }
  }
});

step('a question of cc waits on the surface and in the list; one tap and Send answer it', async () => {
  for (const [size, viewport] of SIZES) {
    const name = `waits-${size}`; const sid = await session(name, [slow('START', ['Two stores fit.', { ask: ASK }]), slow('Answer to', ['Good.'])], { does: { START: sent({ question: ASKS }), 'Answer to': QUIET }, first: sent({ a: long }) });
    const f = await open(name, viewport); await f.say('START'); await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
    const waits = async () => (await cc.api('GET', '/plugins/code-surface/api/surfaces')).surfaces.find((s) => s.name === name).waits;
    await until('the count', async () => await count(f, /waiting on you/) === 1); await until('the list to agree', waits); await f.getByRole('button', { name: /waiting on you/ }).click(); await sleep(700); await shot(`waits-${size}`);
    const from = mark(); await f.getByLabel('Files', { exact: true }).click(); await f.getByText('Not sent yet').waitFor(); assert.equal(await count(f, /waiting on you/), 0); await f.getByRole('button', { name: 'Send answer', exact: true }).click();
    await f.getByText('You answered.', { exact: true }).waitFor(); assert.deepEqual(inbox(from), ['Answer to "Which store?": "Files"']); await until('the marks to go', async () => !(await f.locator('.item[data-ref=question] .mark').count())); assert.equal(await waits(), false);
  }
});

step('an update that arrives while the page is folded into the side rail is still counted when it is unfolded', async () => {
  const sid = await session('rail-marks', [], { first: sent({ a: text('before') }) }); const f = await open('rail-marks'); await f.getByText('before').waitFor(); await sleep(300);
  await page.getByRole('button', { name: 'Collapse plugin dock' }).click(); await page.locator('[data-dock-rail]').waitFor(); await sleep(300); await update(sid, sent({ a: text('after') }));
  for (let i = 0; i < 12; i++) { await page.mouse.move(500 + 9 * i, 300); await sleep(200); }
  await page.getByRole('button', { name: 'Expand plugin dock' }).click(); await f.getByText('after').waitFor(); assert.equal(await count(f, /changed\. Go/), 1);
  let x = 600; await until('it to be seen', async () => { x += 4; await page.mouse.move(x, 400); return await count(f, /changed\. Go/) === 0; }); assert.equal(await f.locator('.item[data-ref=a] > .mark').innerText(), 'Changed');
});

step('a card moved on a board and a filled form field arrive in one message; a pick whose option the conductor removed is not in it', async () => {
  const board = { kind: 'board', data: { lanes: [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }], cards: [{ id: 'login', title: 'Fix the login', lane: 'todo' }] } };
  const form = (options) => ({ kind: 'form', data: { fields: [{ id: 'owner', label: 'Owner', type: 'text' }, { id: 'store', label: 'Store', type: 'pick', options }] } });
  const sid = await session('board-form', [slow('Fix the login', ['Noted.'])], { does: { 'Fix the login': QUIET }, first: sent({ board, form: form(['SQLite', 'Files']) }) });
  const f = await open('board-form');
  const lane = f.getByRole('combobox', { name: 'Lane of Fix the login' }); const picked = f.getByRole('combobox', { name: 'Store', exact: true });
  const send = f.getByRole('button', { name: 'Send', exact: true });
  await lane.selectOption('Done');
  await f.getByRole('textbox', { name: 'Owner', exact: true }).fill('Ann');
  await picked.selectOption('Files');
  await f.getByRole('button', { name: '3 to send' }).waitFor();
  await update(sid, sent({ form: form(['SQLite']) }));
  await f.getByText('“Files” is no longer an option, so it is not sent.').waitFor(); await shot('board-form');
  const from = mark();
  await send.click();
  await until('the message to reach the CLI', () => inbox(from).length); // cc confirms before that
  await until('nothing to be left to send', async () => (await send.isDisabled()) && !(await f.getByRole('button', { name: /to send|not sent/ }).count()) && !(await f.getByText('Not sent yet').count()));
  await idle(sid);
  assert.deepEqual(inbox(from), [`"Fix the login" (board/login): Done\n"Owner" (form/owner): Ann${PAGE}`]);
});

part = 7;
/** Calls one of cc's own tools as the session does. */
const ccTool = async (sid, tool, args) => {
  const r = await fetch(`${cc.url}/mcp/${sid}/tools/${tool}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) }); const v = await r.json();
  if (!r.ok || v.ok === false) throw new Error(`${tool}: ${JSON.stringify(v).slice(0, 800)}`);
  return v;
};
/** Spawns a worker of `boss`: its row. Its fake CLI plays the turns of the conductor that was made last. */
async function hire(boss) {
  const known = new Set((await cc.api('GET', '/api/instances')).map((r) => r.sessionId));
  await ccTool(boss, 'spawn_instance', { project: 'code-surface', playbook: 'freeform', stage: 'freeform' });
  return until('the worker', async () => (await cc.api('GET', '/api/instances')).find((r) => r.conducted && r.sessionId && !known.has(r.sessionId)));
}
const parts = (n) => Array.from({ length: n }, (_, i) => `Part ${i + 1}.`);
/** Keeps every text that the line after a send has, and null for the times without one. */
const record = (f) => f.evaluate(() => {
  window.seen = [];
  const look = () => { const p = [...document.querySelectorAll('[role=status]')].find((e) => e.textContent.startsWith('Sent ')); const t = p ? p.textContent.replace(/^Sent .*?\. /, '') : null; if (window.seen.at(-1) !== t) window.seen.push(t); };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const seenWords = async (f) => (await f.evaluate(() => window.seen)).map((t) => t?.replace(/, .*/, '') ?? null);
const lineOf = (f) => f.getByText(/^Sent /);

step('after a send the line says Working, then On a worker while its turn is over and the worker runs, and goes when it wakes and updates', async () => {
  const boss = await session('live-demo', [slow('wake-callback', ['Done.']), turn(MARKER, ['Noted.']), slow('DIG', parts(8)), slow('HIREGO', parts(5))], { does: { 'wake-callback': QUIET } });
  const f = await open('live-demo'); await record(f);
  await f.say('HIREGO'); await lineOf(f).waitFor(); await shot('sent-working');
  const worker = await hire(boss); await ccTool(boss, 'send_prompt', { sessionId: worker.sessionId, text: 'DIG' });
  await f.getByText(/^Sent .*On a worker/).waitFor({ timeout: 30000 }); await shot('sent-on-a-worker');
  await until('the line to go', async () => !(await lineOf(f).count()), 60000);
  const seen = await seenWords(f); console.log('   seen:', JSON.stringify(seen));
  const words = seen.filter((w) => w !== null);
  assert.equal(words[0], 'Working'); assert.ok(words.includes('On a worker')); assert.equal(seen.at(-1), null);
  assert.deepEqual(words.filter((w) => !['Working', 'On a worker'].includes(w)), []);
});

step('a worker killed in mid-turn reads Not running, with how long, on agent-cards and session-status', async () => {
  const boss = await session('kill-demo', [turn('wake-callback', ['Noted.']), turn(MARKER, ['Noted.']), slow('DIG', parts(30))], { does: { 'wake-callback': QUIET, [MARKER]: QUIET } });
  const worker = await hire(boss);
  await update(boss, sent({ cards: { kind: 'agent-cards', title: 'Agents', data: { roster: [{ id: 'w', name: 'Digger', session: worker.sessionId }], events: [{ id: 'line-1', agent: 'w', type: 'start', text: 'Digging.' }] } },
    live: { kind: 'session-status', title: 'Who is at work', data: { sessions: [{ id: 'me', name: 'Conductor' }, { id: 'w', name: 'Digger', session: worker.sessionId }] } } }));
  const f = await open('kill-demo'); const states = f.locator('[data-ref="cards/w"] h3 .session-state, [data-ref="live/w"] .session-state');
  const both = (words) => until(`both to read ${words}`, async () => (await states.allInnerTexts()).filter((t) => words.test(t)).length === 2, 30000);
  await ccTool(boss, 'send_prompt', { sessionId: worker.sessionId, text: 'DIG' }); await both(/^Working/); await shot('agents-working');
  await until('the turn to run', async () => (await rowOf(worker.sessionId)).status === 'turn');
  process.kill((await rowOf(worker.sessionId)).pid, 'SIGKILL');
  await both(/^Not running.*(under 1 min|\d+ min)$/); assert.equal(await rowOf(worker.sessionId), undefined, 'cc has dropped the row');
  await f.locator('[data-ref="cards/w"]').getByText('Last: Digging.').waitFor(); await shot('agents-killed');
});

step('a plugin that is stopped during a turn reads Status unknown, and once started again Working without a duration', async () => {
  await session('stopped-demo', [slow('LONGWORK', parts(12))]);
  const f = await open('stopped-demo'); await f.say('LONGWORK'); await f.getByText(/^Sent .*Working, /).waitFor(); await record(f);
  await cc.plugins('stop'); await f.getByText(/^Sent .*Status unknown$/).waitFor({ timeout: 20000 });
  await cc.plugins('start'); await f.getByText(/^Sent .*Working$/).waitFor({ timeout: 30000 }); await shot('sent-after-restart');
  const seen = await seenWords(f); console.log('   seen:', JSON.stringify(seen));
  assert.deepEqual([seen.includes('Status unknown'), seen.at(-1)], [true, 'Working']);
});
