// The acting paths against a real code-conductor with the fake CLI, in a real browser, inside cc's own frames.
// usage: npm run e2e -- <code-conductor checkout> <code-artifact checkout> [screenshot directory]
// E2E_PART=1/2 and E2E_PART=2/2 run the two halves, each on its own scratch cc, so they can run side by side.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { turn } from './fake.mjs';
import { bootScratch, until } from './scratch.mjs';
import { stage } from './stage.mjs';

const [ccSrc, artifactSrc, shots] = process.argv.slice(2);
const MARKER = '[Surface app: automatic message, not from the user]';
const block = (v) => `\`\`\`surface\n${JSON.stringify(v)}\n\`\`\``;
const planItem = (title) => ({ kind: 'plan', version: 1, title: 'Move to SQLite', data: { summary: 'Two steps.', items: [{ id: 'one', title, verified: true, basis: 'Ran it' }, { id: 'two', title: 'Switch the reader', detail: 'Behind a flag.' }] } });
const store = { kind: 'choice', version: 1, data: { prompt: 'Which store?', options: [{ id: 'a', label: 'SQLite', description: 'One file' }, { id: 'b', label: 'Files' }] } };
const ASK = [{ question: 'Which store?', header: 'Store', multiSelect: false, options: [{ label: 'SQLite', description: '' }, { label: 'Files', description: '' }] }];
const compare = { kind: 'compare', version: 1, title: 'Where to keep the data', data: { criteria: [{ id: 'speed', label: 'Speed' }], options: [{ id: 'sqlite', title: 'SQLite', summary: 'One file.', recommended: true, values: { speed: 'Fast' }, pros: ['Transactions'] }, { id: 'files', title: 'JSON files', values: { speed: 'Slow above 10k rows' }, cons: ['No transactions'] }] } };

const cc = await bootScratch({ ccSrc, artifactSrc, log: console.log });
const browser = await chromium.launch();
const passed = [];
let page;
try {
  const app = await cc.publishApp(stage(path.join(cc.root, 'app')), 'Surface');
  console.log('app running');
  const sidOf = async (row) => row.sessionId ?? until('a session id', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === row.id)?.sessionId);
  const rowOf = async (sid) => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid);
  // What reached the CLI after `from`: prompt texts and mode changes, in order.
  const inbox = (from = 0) => cc.received().slice(from).flatMap((l) => (l.type === 'user' ? [l.message.content.map((b) => b.text).join('')] : l.request?.subtype === 'set_permission_mode' ? [`mode:${l.request.mode}`] : []));
  const mark = () => cc.received().length;
  async function open(name, sid, viewport = { width: 1280, height: 850 }) {
    const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 500, isMobile: viewport.width < 500 });
    page = await ctx.newPage(); page.setDefaultTimeout(12000);
    await page.goto(`${cc.url}/#plugin/code-artifact/app/${app}/?s=${name}&session=${sid}`);
    const frame = await until('the surface frame', () => page.frames().find((f) => new URL(f.url(), 'http://x').pathname.includes(`/app/${app}/`)));
    await frame.locator('.composer').waitFor();
    await until('the session to be followed', async () => !(await frame.locator('.banner').count()));
    frame.say = async (t) => { await frame.getByLabel('Message to the conductor').fill(t); await frame.getByRole('button', { name: 'Send', exact: true }).click(); };
    return frame;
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
  // A step may use a surface that an earlier step of its own half made, never one of the other half.
  let half = 1;
  const [part] = (process.env.E2E_PART ?? '').split('/');
  const step = async (name, fn) => { if (part && Number(part) !== half) return; await fn(); passed.push(name); console.log('ok -', name); };

  await step('a plan-mode conductor: link creates the surface, the plan is drawn, sent back, re-planned and approved', async () => {
    const sid = await sidOf(await cc.conductor([
      turn('START', [{ plan: `Full reasoning.\n\n${block({ items: { plan: planItem('Add the schema') } })}` }]),
      turn("I'd like to revise", [{ plan: `Second try.\n\n${block({ items: { plan: planItem('Add the schema and a test') } })}` }]),
      turn('I approve the plan', ['Started.\n\n[surface: no change]']),
    ], { mode: 'plan' }));
    const f = await open('plan-demo', sid);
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
    const sid = await sidOf(await cc.conductor([turn('START', [{ plan: block({ items: { plan: planItem('Do it') } }) }]), turn('hold on', ['ok\n\n[surface: no change]'])], { mode: 'plan' }));
    const f = await open('stale-demo', sid);
    await f.say('START');
    const approve = f.getByRole('button', { name: 'Approve', exact: true });
    await approve.waitFor();
    const { id } = await rowOf(sid);
    const toolUseId = (await cc.api('GET', `/api/instances/${id}/events`)).events.findLast((e) => e.kind === 'plan_request').toolUseId;
    await page.evaluate(({ id: i }) => new Promise((done) => { const w = new WebSocket(`ws://${location.host}/ws`); w.onopen = () => w.send(JSON.stringify({ t: 'prompt', id: i, text: 'hold on', reqId: 'x' })); w.onmessage = (m) => JSON.parse(m.data).t === 'ack' && done(); }), { id });
    await until('the message to reach the CLI', () => inbox().at(-1) === 'hold on'); // cc confirms before that
    const from = mark();
    const res = await f.evaluate(async (t) => (await fetch('api/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface: 'stale-demo', submitId: 'late', text: 'keep', plan: { action: 'approve', toolUseId: t, item: 'plan' } }) })).json(), toolUseId);
    assert.equal(res.code, 'STALE'); assert.match(res.error, /new turn started/);
    assert.deepEqual(inbox(from), []);
    assert.equal((await rowOf(sid)).mode, 'plan');
  });

  await step('an answer on the surface is paired by cc with its pending AskUserQuestion; without one it is plain text', async () => {
    const sid = await sidOf(await cc.conductor([
      turn('START', [block({ items: { q: store } }), { ask: ASK }]),
      turn('Answer to', [`Good.\n${block({ items: { q2: { ...store, data: { ...store.data, prompt: 'And for tests?' } } } })}`]),
      turn('My answer to', ['Noted.\n\n[surface: no change]']),
    ]));
    const f = await open('ask-demo', sid);
    await f.say('START');
    await f.getByText('SQLite').first().click();
    let from = mark();
    await f.getByRole('button', { name: 'Send', exact: true }).click();
    await f.getByText('And for tests?').first().waitFor();
    assert.deepEqual(inbox(from), ['Answer to "Which store?": "SQLite"']);
    const { events } = await cc.api('GET', `/api/instances/${(await rowOf(sid)).id}/events`);
    const ask = events.findLast((e) => e.kind === 'user_question');
    assert.equal(events.find((e) => e.kind === 'user_echo' && e.questionAnswer)?.questionAnswer.toolUseId, ask.toolUseId, 'cc paired the answer');
    from = mark();
    await f.locator('.item[data-ref=q2]').getByText('Files').click();
    await f.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the plain answer', () => inbox(from).length);
    assert.deepEqual(inbox(from), ['My answer to "And for tests?" (q2): Files']);
  });

  await step('an answer to another question leaves the pending one open; two tabs share the drafts; a plan inside a page is approved', async () => {
    const tests = { ...store, data: { prompt: 'Which tests?', options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'End to end' }] } };
    const sid = await sidOf(await cc.conductor([
      turn('START', [`${block({ items: { tests } })}`]),
      turn('next', [block({ items: { store } }), { ask: ASK }]),
      turn('My answer to "Which tests?"', ['Noted.\n\n[surface: no change]']),
      turn('My answer to "Which store?"', [{ plan: `Whole plan.\n\n${block({ items: { page: { kind: 'page', version: 1, data: { parts: [{ id: 'steps', kind: 'plan', data: planItem('Add it').data }] } } } })}` }]),
      turn('I approve the plan', ['Started.\n\n[surface: no change]']),
    ], { mode: 'plan' }));
    const f = await open('mixed-demo', sid);
    await f.say('START'); await f.getByText('Which tests?').first().waitFor();
    await f.say('next'); await f.getByText('Which store?').first().waitFor();
    await until('the question to be pending', async () => (await rowOf(sid)).awaitingUser === 'question');
    let from = mark();
    const other = await page.context().newPage();
    await other.goto(`${cc.url}/plugins/code-artifact/app/${app}/?s=mixed-demo`);
    await f.locator('.item[data-ref=tests]').getByText('Unit').click();
    await other.getByLabel('Message to the conductor').fill('typed in the second tab');
    await until('the first tab to show it', async () => (await f.getByLabel('Message to the conductor').inputValue()) === 'typed in the second tab');
    const button = (x) => x.getByRole('button', { name: 'Send', exact: true });
    await Promise.all([button(f).click(), button(other).click({ timeout: 1500 }).catch(() => {})]);
    await until('both tabs to clear', async () => !(await f.getByLabel('Message to the conductor').inputValue()) && !(await other.getByLabel('Message to the conductor').inputValue()));
    assert.deepEqual(inbox(from), ['typed in the second tab\n\nMy answer to "Which tests?" (tests): Unit']);
    await other.close();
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

  await step('a question asked before its choice is written, and answered in chat, is closed: before the first open and within the grace', async () => {
    const turns = [turn('START', [{ ask: ASK }, block({ items: { q: store } })]), turn('Answer to', ['Good.\n\n[surface: no change]'])];
    const early = await sidOf(await cc.conductor(turns));
    await chat(early, 'START'); await idle(early); await chat(early, 'Answer to "Which store?": "SQLite"'); await idle(early);
    await refused(await open('early-demo', early), mark());
    const live = await sidOf(await cc.conductor(turns));
    const f = await open('grace-demo', live);
    await chat(live, 'START'); await idle(live); await chat(live, 'Answer to "Which store?": "SQLite"'); await idle(live);
    await refused(f, mark());
  });

  await step('an answer that left cc\'s snapshot, in a history read from disk, still counts; a skipped question stays open', async () => {
    const say = (t) => ['assistant', [{ type: 'text', text: t }]];
    const history = (answer) => [['user', 'START'], ['assistant', [{ type: 'tool_use', id: 'tu_old', name: 'AskUserQuestion', input: { questions: ASK } }]],
      ['user', [{ type: 'tool_result', tool_use_id: 'tu_old', content: 'Delivered.' }]], say(block({ items: { q: store } })), ['user', `Answer to "Which store?": ${answer}`], say('[surface: no change]'),
      ...Array.from({ length: 1200 }, (_, i) => [['user', `more ${i}`], say('[surface: no change]')]).flat()];
    const surface = (name, session) => { fs.mkdirSync(path.join(cc.surfaces, name), { recursive: true }); fs.writeFileSync(path.join(cc.surfaces, name, 'surface.json'), JSON.stringify({ title: name, session })); fs.writeFileSync(path.join(cc.surfaces, name, 'q.json'), JSON.stringify(store)); };
    for (const [name, answer] of [['old-answered', '"SQLite"'], ['old-skipped', '(no answer)']]) {
      const row = await cc.resumed(history(answer)); const sid = await sidOf(row);
      const newest = await cc.api('GET', `/api/instances/${row.id}/events?limit=1`);
      assert.ok(newest.trimmedBefore > 100, `the question left the snapshot (${newest.trimmedBefore})`);
      surface(name, sid);
      const f = await open(name, sid); const from = mark();
      if (name === 'old-answered') { await refused(f, from); continue; }
      await f.getByText('Files').first().click();
      await f.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the answer', () => inbox(from).length);
      assert.deepEqual(inbox(from), ['My answer to "Which store?" (q): Files']);
    }
  });

  await step('a session that is resumed or rewound while the surface is open keeps its shown ask and is still heard', async () => {
    const wake = '[[cc:wake-callback]] A worker finished its turn.';
    const asked = (name, input) => [['user', 'START'], ['assistant', [{ type: 'tool_use', id: `tu_${name}`, name, input }]], ['user', [{ type: 'tool_result', tool_use_id: `tu_${name}`, content: 'Delivered.' }]]];
    for (const [name, kind, lines] of [['resume-plan', 'plan', asked('ExitPlanMode', { plan: block({ items: { plan: planItem('Add the schema') } }) })], ['resume-ask', 'question', asked('AskUserQuestion', { questions: ASK })]]) {
      const sid = await sidOf(await cc.resumed(lines, [turn('wake-callback', ['Noted.'])]));
      const f = await open(name, sid);
      if (kind === 'question') fs.writeFileSync(path.join(cc.surfaces, name, 'q.json'), JSON.stringify(store));
      await f.getByText(kind === 'plan' ? 'Add the schema' : 'Which store?').first().waitFor(); await idle(sid);
      await cc.api('DELETE', `/api/instances/${(await rowOf(sid)).id}`); await until('the session to end', async () => !(await rowOf(sid)));
      await cc.api('POST', '/api/instances', { project: '.conduct', mode: 'bypassPermissions', resume: sid }); await idle(sid);
      const button = f.getByRole('button', { name: 'Approve', exact: true });
      await until('the ask to be open again', async () => (await rowOf(sid)).awaitingUser === kind && (kind === 'plan' ? button.isEnabled() : f.getByLabel('Files').isEnabled()));
      const from = mark(); await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await idle(sid);
      await new Promise((r) => setTimeout(r, 1500));
      assert.deepEqual(inbox(from), [wake]);
      assert.equal((await rowOf(sid)).awaitingUser, kind);
    }
    const row = await cc.resumed([['user', 'one'], ['assistant', [{ type: 'text', text: 'ok' }]]], [turn('QUIET', ['Done.']), turn(MARKER, ['[surface: no change]'])]);
    const sid = await sidOf(row); await open('rewind-demo', sid);
    await cc.api('POST', `/api/instances/${row.id}/rewind`, { userMessageIndex: 0, text: 'one' }); await idle(sid);
    const from = mark(); await chat(sid, 'QUIET');
    await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
  });

  await step('a question a wake-up asks in chat while a plan is open is announced, not sent; the plan can still be approved', async () => {
    const sid = await sidOf(await cc.conductor([turn('START', [{ plan: block({ items: { plan: planItem('Add the schema') } }) }]), turn('wake-callback', ['The worker is done. Shall I merge?']), turn('I approve the plan', ['[surface: no change]'])]));
    const f = await open('announce-demo', sid);
    await f.say('START'); await f.getByText('Add the schema').first().waitFor(); await idle(sid);
    const from = mark(); await chat(sid, '[[cc:wake-callback]] A worker finished its turn.');
    await f.getByText('asked something in chat').waitFor(); await shot('announce');
    assert.ok(await f.getByRole('button', { name: 'Open the session' }).isVisible());
    assert.equal(inbox(from).length, 1);
    await f.getByRole('button', { name: 'Approve', exact: true }).click();
    await f.getByText('asked something in chat').waitFor({ state: 'detached' });
    assert.equal(inbox(from).at(-1), 'I approve the plan. Please proceed with the implementation.');
  });

  half = 2;
  await step('after a restart of cc, the plan approved before it is not taken for the plan of the next turn', async () => {
    const row = await cc.resumed([['user', 'START'], ['assistant', [{ type: 'tool_use', id: 'tu_plan', name: 'ExitPlanMode', input: { plan: '# An old plan' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: 'tu_plan', content: 'Delivered.' }]], ['user', 'I approve the plan. Please proceed with the implementation.'], ['assistant', [{ type: 'text', text: 'Started.' }]]],
    [turn('WRITE', ['Done.']), turn('QUIET', ['Done.']), turn(MARKER, ['[surface: no change]'])]);
    const sid = await sidOf(row); const f = await open('restart-demo', sid);
    const { events } = await cc.api('GET', `/api/instances/${row.id}/events`);
    assert.ok(events.some((e) => e.kind === 'plan_request') && events.some((e) => e.subtype === 'history_replayed') && !events.some((e) => e.kind === 'turn_end'), 'the replayed history has the plan, the mark and no turn end');
    const from = mark();
    fs.writeFileSync(path.join(cc.surfaces, 'restart-demo', 'q.json'), JSON.stringify(store));
    await f.say('WRITE'); await until('the turn', () => inbox(from).length); await idle(sid);
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(inbox(from), ['WRITE']);
    await f.say('QUIET');
    await until('the reminder', () => inbox(from).some((x) => x.startsWith(MARKER)));
    assert.match(inbox(from).at(-1), /ended without updating/);
  });

  await step("a worker's wake-up that ends without an update leaves a shown plan and a shown question pending, and both can be decided", async () => {
    const wake = '[[cc:wake-callback]] A worker finished its turn.';
    for (const [name, kind, parts] of [['wake-plan', 'plan', [{ plan: block({ items: { plan: planItem('Add the schema') } }) }]], ['wake-question', 'question', [block({ items: { q: store } }), { ask: ASK }]]]) {
      const sid = await sidOf(await cc.conductor([turn('START', parts), turn('wake-callback', ['Noted.']), turn('I approve the plan', ['[surface: no change]']), turn('Answer to', ['[surface: no change]'])]));
      const f = await open(name, sid);
      await f.say('START'); await f.getByText(kind === 'plan' ? 'Add the schema' : 'Which store?').first().waitFor(); await idle(sid);
      const from = mark();
      await chat(sid, wake); await until('the wake-up', () => inbox(from).length); await idle(sid);
      await new Promise((r) => setTimeout(r, 1500));
      assert.deepEqual(inbox(from), [wake]);
      assert.equal((await rowOf(sid)).awaitingUser, kind);
      if (kind === 'plan') await f.getByRole('button', { name: 'Approve', exact: true }).click();
      else { await f.getByText('Files').first().click(); await f.getByRole('button', { name: 'Send', exact: true }).click(); }
      await until('the decision', () => inbox(from).length > 1);
      assert.equal(inbox(from).at(-1), kind === 'plan' ? 'I approve the plan. Please proceed with the implementation.' : 'Answer to "Which store?": "Files"');
    }
  });

  await step('a plain-text question is shown only by a choice of its own turn, with or without the no-change line', async () => {
    const reminded = (from) => until('the reminder', () => inbox(from).find((x) => x.startsWith(MARKER)));
    const tests = { ...store, data: { ...store.data, prompt: 'Which tests?' } };
    const sid = await sidOf(await cc.conductor([
      turn('OPEN', [block({ items: { t: tests } })]), turn('NOTE', ['I checked it, the reader is slow. Want me to rewrite it?']),
      turn('LINE', ['Which store do you prefer, SQLite or files?\n\n[surface: no change]']),
      turn('SHOW', [block({ items: { q: store } }), 'Which store?\n\n[surface: no change]']), turn('wake-callback', ['Noted.']), ...[1, 2].map(() => turn(MARKER, ['[surface: no change]']))])); // each is played once
    const f = await open('text-demo', sid);
    await f.say('OPEN'); await f.getByText('Which tests?').waitFor(); await idle(sid);
    for (const say of ['NOTE please look at the reader', 'LINE']) {
      const from = mark(); await f.say(say);
      assert.match(await reminded(from), /ended on a question/); await idle(sid);
    }
    await f.say('SHOW'); await f.getByText('Which store?').first().waitFor(); await idle(sid);
    const from = mark(); await chat(sid, '[[cc:wake-callback]] A worker finished its turn.');
    await until('the wake-up', () => inbox(from).length); await idle(sid); await new Promise((r) => setTimeout(r, 1500));
    assert.equal(inbox(from).length, 1);
  });

  await step('a silent turn gets one reminder, then the notice, which opens the session dialog; phone width', async () => {
    const sid = await sidOf(await cc.conductor([turn('START', ['All done.']), turn(MARKER, ['Hm.']), turn('from the dialog', [`Hi.\n${block({ items: { c: compare, q: store } })}`])]));
    const f = await open('quiet-demo', sid, { width: 390, height: 844 });
    const from = mark();
    await f.say('START');
    await f.getByText('The last turn ended without an update here.').waitFor();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(inbox(from).filter((t) => t.startsWith(MARKER)).length, 1);
    assert.equal(page.frames().some((x) => x.url().includes('focus=') && x !== page.mainFrame()), false, 'no dialog by itself');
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

  await step('a component written for one surface is used by name on a second', async () => {
    fs.mkdirSync(path.join(cc.surfaces, '_components'), { recursive: true });
    fs.writeFileSync(path.join(cc.surfaces, '_components/gauge.js'), "import { html } from '../surface.js';\nexport default ({ data }) => html`<p>Gauge at ${data.value}</p>`;");
    for (const [name, value] of [['quiet-demo', 1], ['text-demo', 2]]) {
      fs.writeFileSync(path.join(cc.surfaces, name, 'g.json'), JSON.stringify({ kind: 'gauge', version: 1, data: { value } }));
      const { session } = JSON.parse(fs.readFileSync(path.join(cc.surfaces, name, 'surface.json'), 'utf8'));
      const f = await open(name, session);
      await f.getByText(`Gauge at ${value}`).waitFor();
      if (name === 'text-demo') { fs.writeFileSync(path.join(cc.surfaces, name, 'c.json'), JSON.stringify(compare)); await f.getByText('JSON files').waitFor(); await shot('ask-desktop'); }
    }
  });

  await step('the surface comes back by itself, with its content, when the app restarts', async () => {
    const f = page.frames().find((x) => x.url().includes(`/app/${app}/`) && x !== page.mainFrame());
    await cc.stopApp(app); await f.getByText('Reconnecting…').waitFor();
    await cc.startApp(app); await f.getByText('Reconnecting…').waitFor({ state: 'detached', timeout: 15000 });
    fs.writeFileSync(path.join(cc.surfaces, 'text-demo', 'g.json'), JSON.stringify({ kind: 'gauge', version: 1, data: { value: 3 } }));
    await f.getByText('Gauge at 3').waitFor();
  });
  console.log(`${passed.length} passed`);
} catch (e) {
  console.error('FAILED after:', passed); console.error(e);
  if (page) { await page.screenshot({ path: path.join(shots ?? '.', 'failure.png') }).catch(() => {}); for (const f of page.frames()) console.error(f.url(), (await f.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 600)); }
  console.error(JSON.stringify(cc.received().filter((l) => l.type === 'user').map((l) => l.message.content)).slice(-1500));
  process.exitCode = 1;
} finally { await browser.close(); await cc.close(); }
