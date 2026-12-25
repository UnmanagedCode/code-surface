// The plugin inside a real code-conductor with the fake CLI, in a real browser and in cc's own frames.
// usage: npm run e2e -- <code-conductor checkout> [screenshot directory]
// CC_BASE_PATH=/some/path serves cc under a path. E2E_PART=2 runs only the steps after `part = 2`, on a scratch cc
// of its own, so the parts can run side by side. E2E_ONLY=words runs the steps whose name holds them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createStore } from '../src/store.js';
import { turn } from './fake.mjs';
import { block } from './samples.mjs';
import { bootScratch, until } from './scratch.mjs';

const [ccSrc, shots] = process.argv.slice(2);
const MARKER = '[Surface app: automatic message, not from the user]';
const QUIET = { no_change: true };
const wake = '[[cc:wake-callback]] A worker finished its turn.';
const planItem = (title) => ({ kind: 'plan', title: 'Move to SQLite', data: { summary: 'Two steps.', items: [{ id: 'one', title, verified: true, basis: 'Ran it' }, { id: 'two', title: 'Switch the reader', text: 'Behind a flag.' }] } });
const store = { kind: 'choice', data: { prompt: 'Which store?', options: [{ id: 'a', label: 'SQLite', description: 'One file' }, { id: 'b', label: 'Files' }] } };
const ASK = [{ question: 'Which store?', header: 'Store', multiSelect: false, options: [{ label: 'SQLite', description: '' }, { label: 'Files', description: '' }] }];
const compare = { kind: 'compare', title: 'Where to keep the data', data: { criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'sqlite', title: 'SQLite', summary: 'One file.', recommended: true, values: { speed: 'Fast' }, pros: ['Transactions'] }, { id: 'files', title: 'JSON files', values: { speed: 'Slow above 10k rows' }, cons: ['No transactions'] }] } };
const text = (t) => ({ kind: 'text', data: { text: t } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cc = await bootScratch({ ccSrc, basePath: process.env.CC_BASE_PATH ?? '', log: console.log });
const browser = await chromium.launch();
const passed = [];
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
try {
  const update = (sid, input) => cc.tool(sid, 'update_surface', input);
  const sidOf = async (row) => row.sessionId ?? until('a session id', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === row.id)?.sessionId);
  const rowOf = async (sid) => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid);
  // What reached the CLI after `from`: prompt texts and mode changes, in order.
  const inbox = (from = 0) => cc.received().slice(from).flatMap((l) => (promptOf(l) !== null ? [promptOf(l)] : l.request?.subtype === 'set_permission_mode' ? [`mode:${l.request.mode}`] : []));
  const mark = () => cc.received().length;
  /** A conductor with a surface. `does`: words in a prompt → the update the session makes in the turn it starts. */
  async function session(name, turns, { mode, does = {}, row, first = {} } = {}) {
    const sid = await sidOf(row ?? await cc.conductor(turns, { mode }));
    if (name) await update(sid, { surface: name, title: name, ...first });
    acts.push(...Object.entries(does).map(([on, input]) => ({ on, sid, input })));
    return sid;
  }
  const slow = (on, parts) => turn(on, parts, { delay_ms: 100 }); // leaves time for the session's update
  async function show(address, viewport = { width: 1280, height: 850 }) {
    const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 500, isMobile: viewport.width < 500 });
    page = await ctx.newPage(); page.setDefaultTimeout(12000);
    await page.goto(`${cc.url}/${address}`);
  }
  const frameOf = () => until('the plugin\'s frame', () => page.frames().find((f) => f !== page.mainFrame() && new URL(f.url(), 'http://x').pathname.endsWith('/plugins/code-surface/')));
  async function ready(frame) {
    await frame.locator('.composer').waitFor();
    frame.say = async (t) => { await frame.getByLabel('Message to the conductor').fill(t); await frame.getByRole('button', { name: 'Send', exact: true }).click(); };
    return frame;
  }
  async function open(name, viewport) {
    await show(`#plugin/code-surface/?s=${name}`, viewport);
    const f = await ready(await frameOf());
    await until('the session to be followed', async () => (await cc.api('GET', '/plugins/code-surface/api/surfaces')).surfaces.find((s) => s.name === name)?.running);
    return f;
  }
  const shot = async (n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${n}.png`) }); } };
  // Types a message in cc's own chat, as its page does.
  const chat = async (sid, text) => {
    const { id } = await rowOf(sid);
    const w = new WebSocket(`${cc.url.replace('http', 'ws')}/ws`);
    await new Promise((done, fail) => { w.onerror = fail; w.onopen = () => w.send(JSON.stringify({ t: 'prompt', id, text, reqId: 'chat' })); w.onmessage = (m) => { const v = JSON.parse(m.data); if (v.t === 'ack') (v.ok ? done : fail)(v.error); }; });
    w.close();
  };
  const idle = (sid) => until('the turn to end', async () => (await rowOf(sid)).status === 'idle');
  const refused = async (f, from) => {
    await f.getByText('Answered in chat.').waitFor();
    assert.ok(await f.getByLabel('SQLite').isDisabled());
    const name = new URL(f.url()).searchParams.get('s');
    const res = await f.evaluate(async (s) => (await fetch('api/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: s, submitId: `late-${s}`, answers: [{ ref: 'q', picks: ['b'] }] }) })).json(), name);
    assert.equal(res.code, 'STALE'); assert.match(res.error, /already answered/);
    assert.deepEqual(inbox(from), []);
  };
  // A step may use a surface that an earlier step of its own part made, never one of another part.
  let part = 1;
  const wanted = Number(process.env.E2E_PART ?? 0);
  const step = async (name, fn) => { if (process.env.E2E_ONLY ? !name.includes(process.env.E2E_ONLY) : wanted && wanted !== part) return; acts = []; await fn(); await sleep(150); await until('its turns to end', async () => (await cc.api('GET', '/api/instances')).every((r) => r.status !== 'turn')); await sleep(400); if (actError) throw actError; passed.push(name); console.log('ok -', name); };

  await step('a plan-mode conductor: the plan is drawn, sent back, planned again and approved', async () => {
    const sid = await session('plan-demo', [
      turn('START', [{ plan: `Full reasoning.\n\n${block({ items: { plan: planItem('Add the schema') } })}` }]),
      turn("I'd like to revise", [{ plan: `Second try.\n\n${block({ items: { plan: planItem('Add the schema and a test') } })}` }]),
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
    await f.getByText('already approved').waitFor();
    assert.deepEqual(inbox(from), ['mode:bypassPermissions', 'I approve the plan. Please proceed with the implementation.']);
    assert.equal((await rowOf(sid)).mode, 'bypassPermissions');
  });

  await step('a plan overtaken by a chat message cannot be approved from a page that still shows the button', async () => {
    const sid = await session('stale-demo', [turn('START', [{ plan: block({ items: { plan: planItem('Do it') } }) }]), slow('hold on', ['ok'])], { mode: 'plan', does: { 'hold on': QUIET } });
    const f = await open('stale-demo');
    await f.say('START');
    await f.getByRole('button', { name: 'Approve', exact: true }).waitFor();
    const { id } = await rowOf(sid);
    const { toolUseId } = (await cc.api('GET', `/api/instances/${id}/events`)).events.findLast((e) => e.kind === 'plan_request');
    await chat(sid, 'hold on');
    await until('the message to reach the CLI', () => inbox().at(-1) === 'hold on'); // cc confirms before that
    const from = mark();
    const res = await f.evaluate(async (t) => (await fetch('api/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: 'stale-demo', submitId: 'late', text: 'keep', plan: { action: 'approve', toolUseId: t, item: 'plan' } }) })).json(), toolUseId);
    assert.equal(res.code, 'STALE'); assert.match(res.error, /new turn started/);
    assert.deepEqual(inbox(from), []);
    assert.equal((await rowOf(sid)).mode, 'plan');
  });

  await step('an answer on the surface is paired by cc with its pending AskUserQuestion; without one it is plain text', async () => {
    const next = { ...store, data: { ...store.data, prompt: 'And for tests?' } };
    const sid = await session('ask-demo', [slow('START', ['Two stores fit.', { ask: ASK }]), slow('Answer to', ['Good.']), slow('My answer to', ['Noted.'])],
      { does: { START: { items: { q: store } }, 'Answer to': { items: { q2: next } }, 'My answer to': QUIET } });
    const f = await open('ask-demo');
    await f.say('START');
    await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question'); await idle(sid);
    await f.getByText('SQLite').first().click();
    let from = mark();
    await f.getByRole('button', { name: 'Send', exact: true }).click();
    await f.getByText('And for tests?').first().waitFor();
    assert.deepEqual(inbox(from), ['Answer to "Which store?": "SQLite"']);
    const { events } = await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events`);
    const ask = events.findLast((e) => e.kind === 'user_question');
    assert.equal(events.find((e) => e.kind === 'user_echo' && e.questionAnswer)?.questionAnswer.toolUseId, ask.toolUseId, 'cc paired the answer');
    await idle(sid); from = mark();
    await f.locator('.item[data-ref=q2]').getByText('Files').click();
    await f.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the plain answer', () => inbox(from).length);
    assert.deepEqual(inbox(from), ['My answer to "And for tests?" (q2): Files']);
  });

  await step('an answer to another question leaves the pending one open; two tabs share the drafts; a plan inside a page is approved', async () => {
    const tests = { ...store, data: { prompt: 'Which tests?', options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }] } };
    const sid = await session('mixed-demo', [
      slow('START', ['Which tests?']), slow('next', ['Two stores fit.', { ask: ASK }]), slow('My answer to "Which tests?"', ['Noted.']),
      turn('My answer to "Which store?"', [{ plan: `Whole plan.\n\n${block({ items: { page: { kind: 'page', data: { parts: [{ id: 'steps', kind: 'plan', data: planItem('Add it').data }] } } } })}` }]),
      slow('I approve the plan', ['Started.']),
    ], { mode: 'plan', does: { START: { items: { tests } }, next: { items: { store } }, 'My answer to "Which tests?"': QUIET, 'I approve the plan': QUIET } });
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
    assert.deepEqual(inbox(from), ['typed in the second tab\n\nMy answer to "Which tests?" (tests): Unit']);
    await other.close(); await idle(sid);
    from = mark();
    await f.locator('.item[data-ref=store]').getByText('Files').click();
    await button(f).click();
    await f.getByText('Full plan text').waitFor();
    assert.deepEqual(inbox(from), ['My answer to "Which store?" (store): Files']);
    from = mark();
    await f.getByRole('button', { name: 'Approve', exact: true }).click();
    await f.getByText('already approved').waitFor();
    assert.deepEqual(inbox(from), ['mode:bypassPermissions', 'I approve the plan. Please proceed with the implementation.']);
  });

  await step('a question asked before its choice is put up, and answered in chat, is closed: before the first open and within the grace', async () => {
    const turns = [slow('START', [{ ask: ASK }, 'It is on the surface too.']), slow('Answer to', ['Good.'])];
    const run = async (sid) => {
      await chat(sid, 'START'); await until('the question', async () => (await rowOf(sid)).awaitingUser === 'question');
      await update(sid, { items: { q: store } }); await idle(sid);
      await chat(sid, 'Answer to "Which store?": "SQLite"'); await until('the turn', () => inbox().at(-1).startsWith('Answer to')); await idle(sid);
    };
    await run(await session('early-demo', turns, { does: { 'Answer to': QUIET } }));
    await refused(await open('early-demo'), mark());
    const live = await session('grace-demo', turns, { does: { 'Answer to': QUIET } });
    const f = await open('grace-demo'); await run(live);
    await refused(f, mark());
  });

  part = 2;
  await step('an answer that left cc\'s snapshot, in a history read from disk, still counts; a skipped question stays open', async () => {
    const say = (t) => ['assistant', [{ type: 'text', text: t }]];
    const use = (id, name, input) => [['assistant', [{ type: 'tool_use', id, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: id, content: 'Delivered.' }]]];
    const history = (answer) => [['user', 'START'], ...use('tu_old', 'AskUserQuestion', { questions: ASK }), ...use('tu_up', 'mcp__code-conductor__code-surface__update_surface', { items: { q: store } }),
      say('It is on the surface.'), ['user', `Answer to "Which store?": ${answer}`], say('Good.'), ...Array.from({ length: 1200 }, (_, i) => [['user', `more ${i}`], say('Noted.')]).flat()];
    for (const [name, answer] of [['old-answered', '"SQLite"'], ['old-skipped', '(no answer)']]) {
      const row = await cc.resumed(history(answer), [slow('My answer', ['Noted.'])]); const sid = await session(null, null, { row, does: { 'My answer': QUIET } });
      const newest = await cc.api('GET', `/api/instances/${row.id}/events?limit=1`);
      assert.ok(newest.trimmedBefore > 100, `the question left the snapshot (${newest.trimmedBefore})`);
      // Put up an hour ago, as that history says; the store has one writer, so the backend is stopped meanwhile.
      await cc.plugins('stop');
      const disk = createStore({ dataDir: cc.dataDir }); disk.create(name, { title: name, session: sid }); disk.putItem(name, 'q', { item: store, components: {} }, { at: Date.now() - 3600e3 });
      await cc.plugins('start');
      const f = await open(name); const from = mark();
      if (name === 'old-answered') { await refused(f, from); continue; }
      await f.getByText('Files').first().click();
      await f.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the answer', () => inbox(from).length);
      assert.deepEqual(inbox(from), ['My answer to "Which store?" (q): Files']);
    }
  });

  await step('a session that is resumed or rewound while the surface is open keeps its shown ask and is still heard', async () => {
    const asked = (name, input) => [['user', 'START'], ['assistant', [{ type: 'tool_use', id: `tu_${name}`, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: `tu_${name}`, content: 'Delivered.' }]]];
    for (const [name, kind, lines] of [['resume-plan', 'plan', asked('ExitPlanMode', { plan: block({ items: { plan: planItem('Add the schema') } }) })], ['resume-ask', 'question', asked('AskUserQuestion', { questions: ASK })]]) {
      const sid = await session(name, null, { row: await cc.resumed(lines, [turn('wake-callback', ['Noted.'])]) });
      const f = await open(name);
      if (kind === 'question') await update(sid, { items: { q: store } });
      await f.getByText(kind === 'plan' ? 'Add the schema' : 'Which store?').first().waitFor(); await idle(sid);
      await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid)));
      await cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid }); await idle(sid);
      const button = f.getByRole('button', { name: 'Approve', exact: true });
      await until('the ask to be open again', async () => (await rowOf(sid)).awaitingUser === kind && (kind === 'plan' ? button.isEnabled() : f.getByLabel('Files').isEnabled()));
      const from = mark(); await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await idle(sid);
      await sleep(1500);
      assert.deepEqual(inbox(from), [wake]);
      assert.equal((await rowOf(sid)).awaitingUser, kind);
    }
    const row = await cc.resumed([['user', 'one'], ['assistant', [{ type: 'text', text: 'ok' }]]], [turn('QUIET', ['Done.']), slow(MARKER, ['Sorry.'])]);
    const sid = await session('rewind-demo', null, { row, does: { [MARKER]: QUIET } }); await open('rewind-demo');
    await cc.api('POST', `/api/instances/${row.id}/rewind`, { userMessageIndex: 0, text: 'one' }); await idle(sid);
    const from = mark(); await chat(sid, 'QUIET');
    await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
  });

  await step('a question a wake-up asks in chat while a plan is open is announced, not sent; the plan can still be approved', async () => {
    const sid = await session('announce-demo', [turn('START', [{ plan: block({ items: { plan: planItem('Add the schema') } }) }]), turn('wake-callback', ['The worker is done. Shall I merge?']), slow('I approve the plan', ['Started.'])], { does: { 'I approve the plan': QUIET } });
    const f = await open('announce-demo');
    await f.say('START'); await f.getByText('Add the schema').first().waitFor(); await idle(sid);
    const from = mark(); await chat(sid, wake);
    await f.getByText('asked something in chat').waitFor(); await shot('announce');
    assert.ok(await f.getByRole('button', { name: 'Open the session' }).isVisible());
    assert.equal(inbox(from).length, 1);
    await f.getByRole('button', { name: 'Approve', exact: true }).click();
    await f.getByText('asked something in chat').waitFor({ state: 'detached' });
    assert.equal(inbox(from).at(-1), 'I approve the plan. Please proceed with the implementation.');
  });

  await step('from the Apps menu to the list and a surface; finishing disables it, and reopening goes on with the same session', async () => {
    const sid = await session('list-demo', [slow('hello', ['Hi.'])], { does: { hello: { items: { a: text('second') } } }, first: { title: 'From the list', items: { a: text('first') } } });
    await show('');
    await page.getByRole('button', { name: 'Switch app' }).first().click();
    await page.locator('[data-app-id=code-surface]').click();
    const frame = await frameOf();
    await frame.getByRole('heading', { name: 'Surfaces' }).waitFor(); await shot('list');
    await frame.getByText('From the list').click();
    const f = await ready(frame); await f.getByText('first').waitFor();
    await until('the address to name the surface', () => page.url().includes('s=list-demo'));
    await f.getByLabel('Message to the conductor').fill('hello');
    await f.getByRole('button', { name: 'Finish' }).click();
    await f.getByText('This surface is finished').waitFor();
    await until('the message box to go', async () => await f.getByLabel('Message to the conductor').count() === 0);
    await assert.rejects(update(sid, { items: { a: text('late') } }), /finished/);
    await f.getByRole('button', { name: 'Reopen' }).click();
    await f.getByLabel('Message to the conductor').waitFor();
    assert.equal(await f.getByLabel('Message to the conductor').inputValue(), 'hello', 'what was typed before Finish is still there');
    await f.getByRole('button', { name: 'Send', exact: true }).click(); await f.getByText('second').waitFor();
  });

  await step('a page folded into the side rail goes on: what is sent meanwhile is tried and there when it is unfolded, with the drafts', async () => {
    const sid = await session('rail-demo', [], { first: { items: { a: text('before'), f: { kind: 'comment', data: { prompt: 'Why?' } } } } });
    const f = await open('rail-demo'); await f.getByRole('textbox', { name: 'Why?', exact: true }).fill('because');
    await page.getByRole('button', { name: 'Collapse plugin dock' }).click(); await page.locator('[data-dock-rail]').waitFor(); await sleep(300);
    const said = await update(sid, { components: { Beat: "import { useEffect, useState } from 'react';\nexport default () => { const [n, set] = useState(0); useEffect(() => { requestAnimationFrame(() => set(1)); }, []); return <p>beat {n}</p>; };" }, items: { a: text('after'), d: { kind: 'diagram', data: { mermaid: 'flowchart LR; One-->Two' } }, b: { kind: 'beat' } } });
    const state = async () => (await (await fetch(`${cc.url}/plugins/code-surface/api/surfaces`)).json()).surfaces.length && Object.fromEntries(['d', 'b'].map((n) => [n, JSON.parse(fs.readFileSync(path.join(cc.dataDir, 'surfaces/rail-demo/items', `${n}.json`), 'utf8')).unconfirmed ? 'not tried' : 'tried']));
    await sleep(7000); console.log('   seen, folded for 7 s:', JSON.stringify(await state()), 'problems:', JSON.stringify((said.structured ?? said).problems)); await shot('rail');
    await page.getByRole('button', { name: 'Expand plugin dock' }).click();
    await f.getByText('after').waitFor(); await f.getByText('beat 1').waitFor(); await f.locator('.diagram svg').waitFor();
    assert.ok(await f.locator('.diagram svg').evaluate((s) => s.getBoundingClientRect().width > 100 && s.textContent.includes('Two')), 'the diagram has its size');
    await until('both to be tried', async () => Object.values(await state()).every((v) => v === 'tried'));
    assert.deepEqual((await update(sid, QUIET)).problems ?? [], []); assert.equal(await f.getByRole('textbox', { name: 'Why?', exact: true }).inputValue(), 'because');
  });

  await step("a whole item in a worker's file, with fields that its kind does not know, is shown, and the conductor is told", async () => {
    const dir = path.join(cc.root, 'work'); fs.mkdirSync(dir); execFileSync('git', ['init', '-q', dir]); await cc.api('POST', '/api/projects/external', { name: 'work', path: dir });
    const write = (title, more) => fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ kind: 'idea', data: { pitch: title, ...more } }));
    const sid = await session('extra-demo', []); const f = await open('extra-demo'); const problems = (v) => (v.structured ?? v).problems.join('\n');
    console.log('   seen, before the file is there:', problems(await update(sid, { items: { i: { file: { project: 'work', path: 'plan.json' } } } }))); await f.getByText('Waiting for a file to be written').waitFor();
    write('First pitch', { owner: 'me', sections: [{ id: 'a', title: 'A', text: 'T', priority: 1 }] }); await f.getByText('First pitch').waitFor();
    const told = await until('the conductor to hear of it', async () => { const p = problems(await update(sid, QUIET)); return /owner/.test(p) && /priority/.test(p) && p; }); console.log('   seen, with unknown fields:', told);
    write('Second pitch', { owner: 'you' }); await f.getByText('Second pitch').waitFor();
  });

  part = 3;
  await step('after a restart of cc, the plan approved before it is not taken for the plan of the next turn', async () => {
    const row = await cc.resumed([['user', 'START'], ['assistant', [{ type: 'tool_use', id: 'tu_plan', name: 'ExitPlanMode', input: { plan: '# An old plan' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: 'tu_plan', content: 'Delivered.' }]], ['user', 'I approve the plan. Please proceed with the implementation.'], ['assistant', [{ type: 'text', text: 'Started.' }]]],
    [slow('WRITE', ['Done.']), turn('QUIET', ['Done.']), slow(MARKER, ['Sorry.'])]);
    const sid = await session('restart-demo', null, { row, does: { WRITE: { items: { q: store } }, [MARKER]: QUIET } }); const f = await open('restart-demo');
    const { events } = await cc.api('GET', `/api/instances/${row.id}/events`);
    assert.ok(events.some((e) => e.kind === 'plan_request') && events.some((e) => e.subtype === 'history_replayed') && !events.some((e) => e.kind === 'turn_end'), 'the replayed history has the plan, the mark and no turn end');
    const from = mark();
    await f.say('WRITE'); await until('the turn', () => inbox(from).length); await idle(sid);
    await sleep(1500);
    assert.deepEqual(inbox(from), ['WRITE']);
    await f.say('QUIET');
    await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
    assert.match(inbox(from).at(-1), /ended without updating/);
  });

  await step('an open plan and an open question outlive a restart of cc and a resume; one that a rewind takes away can no longer be decided', async () => {
    const use = (id, name, input) => [['assistant', [{ type: 'tool_use', id, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: id, content: 'Delivered.' }]]];
    const before = [['user', 'one'], ['assistant', [{ type: 'text', text: 'ok' }]], ['user', 'START']];
    const turns = [slow('I approve the plan', ['Started.']), slow('Answer to', ['Good.']), slow('My answer', ['Good.']), turn('✅', ['Back.']), slow(MARKER, ['Sorry.'])];
    const quiet = { 'I approve the plan': QUIET, 'Answer to': QUIET, 'My answer': QUIET, [MARKER]: QUIET };
    const cases = { plan: { lines: [...before, ...use('tu_p', 'ExitPlanMode', { plan: block({ items: { plan: planItem('Add the schema') } }) })], button: (f) => f.getByRole('button', { name: 'Approve', exact: true }), sent: /^I approve the plan\./ },
      question: { lines: [...before, ...use('tu_q', 'AskUserQuestion', { questions: ASK })], button: (f) => f.getByLabel('Files'), sent: /^Answer to "Which store\?": "Files"$/ } };
    const stop = async (sid) => { await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid))); };
    const resume = (sid) => cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid });
    for (const [what, c] of Object.entries(cases)) for (const how of ['restarted', 'resumed', 'rewound']) {
      const name = `${how}-${what}`; const sid = await session(name, null, { row: await cc.resumed(c.lines, turns), does: quiet });
      let f = await open(name); if (what === 'question') await update(sid, { items: { q: store } });
      await until(`the ${what} to be open`, () => c.button(f).isEnabled());
      if (how === 'restarted') await cc.restart();
      if (how === 'resumed') { await stop(sid); await f.getByText('The conductor session of this surface is not running').waitFor(); await resume(sid); }
      if (how === 'rewound') {
        await cc.api('POST', `/api/instances/${(await rowOf(sid)).id}/rewind`, { userMessageIndex: 1, text: 'START' }); await idle(sid);
        if (what === 'plan') { await f.getByText("no longer in the conductor's session").waitFor(); assert.ok(await c.button(f).isDisabled()); console.log('   seen:', name, '→ Approve is off:', await f.locator('.warn').last().innerText()); continue; }
        // The question itself is still on the surface, so it can be answered, in plain words.
        const from = mark(); await c.button(f).click(); await f.getByRole('button', { name: 'Send', exact: true }).click(); await until('the answer', () => inbox(from).length);
        assert.deepEqual(inbox(from), ['My answer to "Which store?" (q): Files']); console.log('   seen:', name, '→', inbox(from)[0]); continue;
      }
      await until('the session to be back', async () => (await rowOf(sid))?.awaitingUser === (what === 'plan' ? 'plan' : 'question'), 30000);
      await until(`the ${what} to be open again on the same page`, async () => !(await f.getByText('Reconnecting').count()) && c.button(f).isEnabled(), 30000);
      const from = mark(); await c.button(f).click(); if (what === 'question') await f.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the decision', () => inbox(from).some((x) => c.sent.test(x)));
      assert.ok(!inbox(from).some((x) => x.startsWith(MARKER)), 'no reminder'); console.log('   seen:', name, '→', inbox(from).at(-1));
      await idle(sid);
    }
  });

  await step('a worker that calls a tool is refused, and the surface does not change', async () => {
    const boss = await session('boss-demo', [turn('', ['ok'])], { first: { items: { a: text('mine') } } });
    const spawned = await (await fetch(`${cc.url}/mcp/${boss}/tools/spawn_instance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'code-surface', playbook: 'freeform', stage: 'freeform' }) })).json();
    const worker = await until('the worker', async () => (await cc.api('GET', '/api/instances')).find((r) => r.conducted && r.sessionId), 8000).catch(() => { throw new Error(JSON.stringify(spawned)); });
    for (const [tool, input] of [['update_surface', { surface: 'boss-demo', items: { a: text('theirs') } }], ['read_surface', { surface: 'boss-demo' }], ['search_library', {}], ['propose_save', { type: 'component', name: 'X', description: 'x' }]]) await assert.rejects(cc.tool(worker.sessionId, tool, input), (e) => { if (tool === 'update_surface') console.log('   seen:', e.message); return /conductor-only tool/.test(e.message); });
    assert.match(JSON.stringify(await cc.tool(boss, 'read_surface', { items: ['a'] })), /mine/);
  });

  await step('a component that throws, one that loops and one that fails only on file data: the user goes on, and the conductor hears where', async () => {
    fs.mkdirSync(path.join(cc.root, 'data'), { recursive: true }); execFileSync('git', ['init', '-q', path.join(cc.root, 'data')]); await cc.api('POST', '/api/projects/external', { name: 'data', path: path.join(cc.root, 'data') });
    const file = path.join(cc.root, 'data/rows.json'); fs.writeFileSync(file, '[{"n":"one"}]');
    const sid = await session('fail-demo', []); const f = await open('fail-demo');
    const body = (effect, draw = '') => `import { useEffect } from 'react';\nexport default function Rows({ data }) {\n  useEffect(() => { ${effect} }, [data]);\n  return <p>rows: {data.rows.map((r) => r.n${draw}).join()}</p>;\n}`;
    const send = (source) => update(sid, { components: { Rows: source } });
    const problems = (v) => (v.structured ?? v).problems.join('\n');
    assert.equal(problems(await update(sid, { items: { r: { kind: 'rows', files: { rows: { project: 'data', path: 'rows.json' } } }, q: store }, components: { Rows: body('') } })), '');
    await f.getByText('rows: one').waitFor();
    const thrown = problems(await send(body("throw new Error('broken on purpose');"))); assert.match(thrown, /Rows\.tsx:3.*broken on purpose/); console.log('   seen, throws:', thrown); await f.getByText('rows: one').waitFor();
    const told = async (words) => until('the conductor to hear of it', async () => { const p = problems(await update(sid, QUIET)); return words.test(p) && p; });
    // Data that the drawing cannot take: the workshop finds it, and the page keeps the content that worked.
    await send(body('', '.toUpperCase()')); await f.getByText('rows: ONE').waitFor();
    fs.writeFileSync(file, '[{"n":5}]'); console.log('   seen, bad file data:', await told(/toUpperCase/)); await f.getByText('rows: ONE').waitFor();
    fs.writeFileSync(file, '[{"n":"two"}]'); await f.getByText('rows: TWO').waitFor();
    // Data that only an effect cannot take: nothing but the page can find it.
    await send(body("if (data.rows[0].n === 'bad') throw new Error('effect on data');")); await f.getByText('rows: two').waitFor();
    fs.writeFileSync(file, '[{"n":"bad"}]'); console.log('   seen, bad data in an effect:', await told(/effect on data/)); await f.getByText('This part is not ready yet').waitFor();
    fs.writeFileSync(file, '[{"n":"good"}]'); await f.getByText('rows: good').waitFor();
    await f.getByLabel('Files').click(); assert.ok(await f.getByLabel('Files').isChecked(), 'the neighbour works');
    const hung = problems(await send(body('for (;;) {}'))); console.log('   seen, loops:', hung); assert.match(hung, /did not finish drawing/); // this page is frozen now, as the user's would be
    const again = await open('fail-demo'); await again.getByText('rows: good').waitFor();
    await assert.rejects(send(body('for (;;) {}')), /gets another try/);
  });

  await step('a choice is made, changed, noted and sent with the keyboard alone', async () => {
    const sid = await session('keys-demo', [slow('My answer', ['Noted.'])], { does: { 'My answer': QUIET }, first: { items: { q: store, m: { kind: 'choice', data: { prompt: 'Which tests?', multi: true, options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }] } } } } });
    const f = await open('keys-demo'); const focused = () => f.evaluate(() => { const e = document.activeElement; return e.closest('label')?.innerText.split('\n')[0] || e.getAttribute('aria-label') || e.innerText; });
    await f.getByRole('button', { name: 'Comment on q' }).focus();
    const seen = []; const key = async (k) => { await page.keyboard.press(k); seen.push(`${k}: ${await focused()}`); };
    await key('Tab'); await key('Space'); assert.ok(await f.getByLabel('SQLite').isChecked());
    await key('ArrowDown'); assert.ok(await f.getByLabel('Files').isChecked() && !(await f.getByLabel('SQLite').isChecked()), 'an arrow moves the pick'); 
    await key('Tab'); await key('Tab'); assert.equal(await focused(), 'Note on Which store?'); await page.keyboard.type('for now');
    await f.getByLabel('Unit').focus(); await key('Space'); await key('Tab'); await key('Space'); await key('Space'); assert.ok(await f.getByLabel('Unit').isChecked() && !(await f.getByLabel('End to end').isChecked()));
    const from = mark(); await f.getByLabel('Message to the conductor').focus(); await page.keyboard.press('Control+Enter');
    await until('the answers', () => inbox(from).length); console.log('   seen:', seen.join(' | '), '→', inbox(from)[0]);
    assert.match(inbox(from)[0], /\(q\): Files\. Note: for now[^]*\(m\): Unit$/);
    assert.ok(sid);
  });

  await step("a worker's wake-up that ends without an update leaves a shown plan and a shown question pending, and both can be decided", async () => {
    for (const [name, kind, first, does] of [['wake-plan', 'plan', turn('START', [{ plan: block({ items: { plan: planItem('Add the schema') } }) }]), {}], ['wake-question', 'question', slow('START', ['Two stores fit.', { ask: ASK }]), { START: { items: { q: store } } }]]) {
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
  await step('a plain-text question is shown only by a choice of its own turn, whether or not the turn said that nothing changes', async () => {
    const tests = { ...store, data: { ...store.data, prompt: 'Which tests?' } };
    const sid = await session('text-demo', [slow('OPEN', ['Look there.']), turn('NOTE', ['I checked it, the reader is slow. Want me to rewrite it?']), slow('LINE', ['Which store do you prefer, SQLite or files?']),
      slow('SHOW', ['Which store?']), turn('wake-callback', ['Noted.']), ...[1, 2].map(() => slow(MARKER, ['Sorry.']))], // each is played once
    { does: { OPEN: { items: { t: tests } }, LINE: QUIET, SHOW: { items: { q: store } } } });
    acts.push(...[1, 2].map(() => ({ on: MARKER, sid, input: QUIET })));
    const f = await open('text-demo');
    await f.say('OPEN'); await f.getByText('Which tests?').waitFor(); await idle(sid);
    for (const say of ['NOTE please look at the reader', 'LINE']) {
      const from = mark(); await f.say(say);
      assert.match(await until('the reminder', () => inbox(from).find((x) => x.startsWith(MARKER))), /ended on a question/); await idle(sid);
    }
    await f.say('SHOW'); await f.getByText('Which store?').first().waitFor(); await idle(sid);
    const from = mark(); await chat(sid, wake);
    await until('the wake-up', () => inbox(from).length); await idle(sid); await sleep(1500);
    assert.equal(inbox(from).length, 1);
  });

  await step('a silent turn gets one reminder, then the notice, which opens the session dialog; phone width', async () => {
    await session('quiet-demo', [turn('START', ['All done.']), turn(MARKER, ['Hm.']), slow('from the dialog', ['Hi.'])], { does: { 'from the dialog': { items: { c: compare, q: store } } } });
    const f = await open('quiet-demo', { width: 390, height: 844 });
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
  await step('a component with state, live data and another inside; a broken change leaves the page as it was, an endless one a newly opened page usable', async () => {
    fs.mkdirSync(path.join(cc.root, 'other'), { recursive: true }); execFileSync('git', ['init', '-q', path.join(cc.root, 'other')]);
    await cc.api('POST', '/api/projects/external', { name: 'other', path: path.join(cc.root, 'other') });
    const rows = path.join(cc.root, 'other/rows.json'); fs.writeFileSync(rows, JSON.stringify([{ id: 'a', n: 'first row' }]));
    const sid = await session('gauge-demo', []);
    const f = await open('gauge-demo');
    const v = await update(sid, { items: { g: { kind: 'gauge', data: { value: 7 }, files: { rows: { project: 'other', path: 'rows.json' } } }, a: text('neighbour') }, components: { Gauge: gauge('at') } });
    assert.deepEqual(v.structured?.problems ?? v.problems, []);
    await f.getByText('at 7 for sure').waitFor(); await f.getByText('first row').waitFor(); await shot('component');
    fs.writeFileSync(rows, JSON.stringify([{ id: 'a', n: 'second row' }])); await f.getByText('second row').waitFor();
    await f.getByRole('button', { name: 'Hide' }).click(); await f.getByText('at 7').waitFor({ state: 'detached' });
    await assert.rejects(update(sid, { components: { Gauge: gauge('at').replace('return <div', 'data.nope.x; return <div') } }), /Gauge\.tsx:10/);
    await update(sid, { components: { Gauge: gauge('now') } });
    await f.getByRole('button', { name: 'Show' }).click(); await f.getByText('now 7 for sure').waitFor();
    await page.goto('about:blank'); // the page that would freeze is another one
    await until('no page to be open', async () => { const r = await cc.tool(sid, 'read_surface', {}); return (r.structured ?? r).page === 'closed'; });
    await update(sid, { components: { Gauge: gauge('never').replace('setRan(true);', 'for (;;) {}') } });
    await show('#plugin/code-surface/?s=gauge-demo'); await sleep(9000);
    const again = await open('gauge-demo');
    await again.getByText('now 7 for sure').waitFor(); await again.getByText('neighbour').waitFor();
    assert.match(JSON.stringify(await update(sid, QUIET)), /did not finish drawing/);
  });

  await step('a component is offered, saved by the user, and used on a surface of another session', async () => {
    const sid = await session('offer-demo', [], { first: { components: { Gauge: gauge('saved') }, items: { a: text('hello') } } });
    const f = await open('offer-demo');
    await cc.tool(sid, 'propose_save', { type: 'component', name: 'Gauge', description: 'A number that can be hidden' });
    await f.getByText('A component for all projects').waitFor(); await f.getByText('saved 5').waitFor(); await shot('proposal');
    assert.equal(fs.existsSync(path.join(cc.dataDir, 'library')), false);
    await f.getByRole('button', { name: 'Save', exact: true }).click();
    await until('the library', () => fs.existsSync(path.join(cc.dataDir, 'library/all/components/Gauge/1/entry.json')));
    assert.match(JSON.stringify(await update(sid, QUIET)), /user saved the component Gauge/);
    await session('reuse-demo', [], { first: { template: 'shape-an-idea', items: { g: { kind: 'gauge', data: { value: 3, rows: [] } } } } });
    await (await open('reuse-demo')).getByText('saved 3 for sure').waitFor();
  });

  await step('a file on another System is shown with its source, and said to be unreachable when it is', async () => {
    const far = path.join(cc.root, 'far'); const down = path.join(cc.root, 'far-is-down');
    fs.mkdirSync(far); execFileSync('git', ['init', '-q', far]); fs.writeFileSync(path.join(far, 'note.md'), 'from afar');
    // cc's reference provider, which can be made to fail.
    await cc.api('POST', '/api/settings/systems', { id: 'refbox', label: 'Reference box', launch: ['sh', '-c', `[ ! -e "${down}" ] && exec "${process.execPath}" "${path.join(cc.root, 'cc/src/systems/referenceProvider.ts')}"`] });
    const made = await cc.api('POST', '/api/projects/external', { name: 'far', path: far, system: 'refbox' }); assert.notEqual(made.ok, false, JSON.stringify(made));
    const sid = await session('far-demo', [], { first: { items: { n: { kind: 'text', files: { text: { project: 'far', path: 'note.md' } } } } } });
    const f = await open('far-demo');
    await f.getByText('from afar').waitFor(); await f.getByText(/^From far on refbox, read/).waitFor(); await shot('remote');
    fs.writeFileSync(path.join(far, 'note.md'), 'changed afar'); await f.getByRole('button', { name: 'Refresh' }).click(); await f.getByText('changed afar').waitFor();
    fs.writeFileSync(down, ''); for (const pid of cc.pids('referenceProvider')) process.kill(pid, 'SIGKILL');
    await f.getByRole('button', { name: 'Refresh' }).click();
    await f.getByText(/refbox cannot be reached\. Showing what was read at/).waitFor({ timeout: 30000 }); await shot('remote-unreachable');
    assert.ok(await f.getByText('changed afar').isVisible());
    fs.rmSync(down); assert.ok(sid);
  });

  await step('the page comes back by itself, with its content, when the plugin restarts', async () => {
    const sid = await session('back-demo', [], { first: { items: { a: text('before') } } });
    const f = await open('back-demo'); await f.getByText('before').waitFor();
    await f.getByLabel('Message to the conductor').fill('half a sen');
    await cc.plugins('stop'); await cc.plugins('start');
    await update(sid, { items: { a: text('after') } });
    await f.getByText('after').waitFor({ timeout: 20000 });
    await until('it to be connected', async () => !(await f.getByText('Reconnecting…').count()));
    assert.equal(await f.getByLabel('Message to the conductor').inputValue(), 'half a sen');
  });
  console.log(`${passed.length} passed`);
} catch (e) {
  console.error('FAILED after:', passed); console.error(e);
  if (page) { await page.screenshot({ path: path.join(shots ?? cc.root, 'failure.png') }).catch(() => {}); for (const f of page.frames()) console.error(f.url(), (await Promise.race([f.evaluate(() => document.body.innerText), sleep(2000)]).catch(() => ''))?.slice(0, 600)); }
  console.error(JSON.stringify(cc.received().filter((l) => l.type === 'user').map((l) => l.message.content)).slice(-1500));
  console.error(fs.readFileSync(cc.logFile, 'utf8').slice(-1500));
  process.exitCode = 1;
} finally { clearInterval(acting); await Promise.race([browser.close(), sleep(5000)]); await cc.close(); process.exit(process.exitCode ?? 0); }
