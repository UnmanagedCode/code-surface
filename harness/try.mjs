// Boots a scratch code-conductor with a filled surface to look at. Ctrl+C stops it and removes everything.
// usage: npm run try -- <code-conductor checkout> [screenshot directory]; with a directory it takes pictures and ends.
import fs from 'node:fs';
import path from 'node:path';
import { turn } from './fake.mjs';
import { asking, atWork, components, context, deliveries, guide, items, order, PLAN_TEXT, QUESTIONS, release, VERDICT } from './samples.mjs';
import { sent } from '../tests/sent.mjs';
import { bootScratch, chat, frameOf, until } from './scratch.mjs';
import { componentOf, kindOf } from '../shared/names.js';

const [ccSrc, shots] = process.argv.slice(2);
const looks = ['light', 'dark'].flatMap((scheme) => [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]].map(([size, viewport]) => ({ scheme, size, viewport })));
const cc = await bootScratch({ ccSrc, log: console.log });
const conductor = async (turns) => cc.sidOf(await cc.conductor(turns));
let stopping = false;
const stop = async (code = 0) => { if (stopping) return; stopping = true; await cc.close(); process.exit(code); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop());
try {
  const sid = await conductor([turn('START', [{ plan: PLAN_TEXT }]), ...['I approve', "I'd like to revise", ''].map((t) => turn(t, ['Noted.']))]);
  await cc.tool(sid, 'update_surface', { surface: 'pick-a-store', title: 'Pick a store', ...sent(items), components });
  // Another session's, with nothing but one component of its own: no strip and no bar.
  const sid2 = await conductor([turn('', ['Noted.'])]);
  await cc.tool(sid2, 'update_surface', { surface: 'ship-it', title: 'Ship it', ...sent({ ask: { kind: 'verdict', data: { question: 'Ship the new reader today?' } } }), components: { Verdict: VERDICT } });
  await cc.tool(sid, 'update_surface', { order: order.filter((n) => n !== 'plan') });
  // Every component that comes with the plugin, with its own example.
  const shipped = path.join(import.meta.dirname, '../library/components');
  const examples = fs.readdirSync(shipped).map((n) => [kindOf(n), JSON.parse(fs.readFileSync(path.join(shipped, n, 'component.json'), 'utf8')).example]).filter(([, example]) => example);
  const sid5 = await conductor([turn('', ['Noted.'])]);
  await cc.tool(sid5, 'update_surface', { surface: 'components', title: 'Components', ...sent({ top: { kind: 'top-strip' }, ...Object.fromEntries(examples.map(([kind, data]) => [kind, { kind, title: componentOf(kind), data }])), bar: { kind: 'message-bar' } }) });
  // An AskUserQuestion that waits.
  const sid9 = await conductor([turn('START', [{ ask: QUESTIONS }]), turn('AGAIN', [{ ask: QUESTIONS }]), turn('AGAIN', [{ ask: QUESTIONS }]), turn('', ['Noted.'])]);
  await cc.tool(sid9, 'update_surface', { surface: 'asks', title: 'A question', ...asking });
  // One question, with words too long for the bar's warning, beside a `choice` without a title.
  const one = [{ question: 'May I delete the old import script and everything that only it still reads?', header: 'Cleanup', multiSelect: false, options: [{ label: 'Delete it' }, { label: 'Keep it' }] }];
  const sid10 = await conductor([turn('START', [{ ask: one }])]);
  await cc.tool(sid10, 'update_surface', { surface: 'one-ask', title: 'One question', ...sent({ question: { kind: 'ask', bind: '$ask' }, later: { kind: 'choice', data: { prompt: 'Which name should the new module have?', options: [{ id: 'a', label: 'reader' }, { id: 'b', label: 'import' }] } }, bar: { kind: 'message-bar' } }) });
  const link = `${cc.url}/#plugin/code-surface/?s=pick-a-store`;
  const { chromium } = shots ? await import('playwright') : {};
  if (!shots) console.log(`\nOpen ${link}\nSend START to get a plan to decide on, on the surface "asks" to be asked a question. Ctrl+C stops it.`);
  else {
    fs.mkdirSync(shots, { recursive: true });
    const browser = await chromium.launch();
    try {
      for (const { scheme, size, viewport } of looks) {
        const page = await (await browser.newContext({ viewport, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage();
        await page.goto(link);
        const frame = await frameOf(page, 'pick-a-store');
        await frame.locator('[data-dock] footer').waitFor();
        if (scheme === 'light' && size === 'desktop') {
          await frame.getByLabel('Message to the conductor').fill('START'); await frame.getByRole('button', { name: 'Send', exact: true }).click();
          await frame.getByRole('button', { name: 'Comment on Switch the reader' }).waitFor();
          await cc.tool(sid, 'update_surface', { order });
        }
        await frame.locator('.diagram svg').waitFor(); await frame.getByText('09:00').waitFor();
        await page.waitForTimeout(500);
        for (const [name, item] of [['top', 'now'], ['choice-and-plan', 'store'], ['diagram', 'flow'], ['table', 'risks']]) {
          await frame.locator(`.item[data-ref=${item}]`).evaluate((e) => e.scrollIntoView({ block: 'start' }));
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(shots, `${size}-${scheme}-${name}.png`) });
        }
        await frame.getByRole('button', { name: 'Enlarge' }).click(); await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-diagram-large.png`) });
        await page.goto('about:blank'); await page.goto(`${cc.url}/#plugin/code-surface/?s=ship-it`);
        const alone = await frameOf(page, 'ship-it');
        await alone.getByRole('button', { name: 'Yes' }).waitFor(); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${size}-${scheme}-own-canvas.png`) });
        await cc.tool(sid2, 'update_surface', { surface: 'ship-it', ...sent({ ask: null }) }); await alone.getByRole('button', { name: 'Yes' }).waitFor({ state: 'detached' });
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-empty.png`) });
        await cc.tool(sid2, 'update_surface', { surface: 'ship-it', ...sent({ ask: { kind: 'verdict', data: { question: 'Ship the new reader today?' } } }) });
        await page.goto('about:blank'); await page.goto(`${cc.url}/#plugin/code-surface/`); await page.waitForTimeout(1200);
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-list.png`) });
        await page.context().close();
      }
      // What cc says of the sessions: the line after a send, `session-status`, and `agent-cards` with a `session`.
      const slow = (on) => turn(on, Array.from({ length: 200 }, (_, i) => `Part ${i}.`), { delay_ms: 250 });
      // The fake CLI reads its scenario at each prompt: the turns of the session made last are everyone's.
      const quiet = await conductor([turn('', ['Noted.'])]); const boss = await conductor([turn('', ['Noted.'])]); const busy = await conductor([slow('DIG'), slow('START')]);
      await cc.tool(boss, 'update_surface', { surface: 'at-work', title: 'At work', ...atWork(busy, quiet) });
      await chat(cc, busy, 'DIG');
      for (const [i, { scheme, size, viewport }] of looks.entries()) {
        const page = await (await browser.newContext({ viewport: { width: viewport.width, height: 1100 }, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage();
        await page.goto(`${cc.url}/#plugin/code-surface/?s=at-work`); const f = await frameOf(page, 'at-work'); await f.locator('[data-dock] footer').waitFor();
        if (!i) { await f.getByLabel('Message to the conductor').fill('START'); await f.getByRole('button', { name: 'Send', exact: true }).click(); }
        await f.getByText(/^Sent .*Working/).waitFor(); await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-live-1-cards.png`) });
        await f.locator('.item[data-ref=live]').evaluate((e) => e.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-live-2-sessions.png`) });
        await page.context().close();
      }
      // What waits and what changed, as the user finds it after an update that came while the page was closed.
      const visit = async (l, name) => { await l.page.goto('about:blank'); await l.page.goto(`${cc.url}/#plugin/code-surface/?s=${name}`); const f = await frameOf(l.page, name); await f.locator('.item').first().waitFor({ state: 'attached' }); await l.page.waitForTimeout(500); return f; };
      const sid3 = await conductor([turn('START', [{ plan: release.planText }]), turn('', ['Noted.'])]);
      await cc.tool(sid3, 'update_surface', { surface: 'release', title: 'Release 4.2', ...sent(release.before), components: release.components, order: release.order.filter((n) => release.before[n]) });
      const sid4 = await conductor([turn('', ['Noted.'])]);
      await cc.tool(sid4, 'update_surface', { surface: 'deliveries', title: 'Release 4.2', ...sent(deliveries.before), components: deliveries.components });
      await Promise.all(looks.map(async (l) => { l.page = await (await browser.newContext({ viewport: l.viewport, colorScheme: l.scheme, reducedMotion: 'reduce', isMobile: l.size === 'phone', hasTouch: l.size === 'phone' })).newPage(); await visit(l, 'release'); await visit(l, 'deliveries'); }));
      const [starter] = looks; const start = await visit(starter, 'release'); await start.getByLabel('Message to the conductor').fill('START'); await start.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the plan', async () => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid3)?.awaitingUser === 'plan' && !(await start.getByLabel('Message to the conductor').inputValue())); await starter.page.goto('about:blank');
      await cc.tool(sid3, 'update_surface', { ...sent(release.after), order: release.order }); await cc.tool(sid4, 'update_surface', sent(deliveries.after));
      await Promise.all(looks.map(async (l) => {
        const take = (name) => l.page.screenshot({ path: path.join(shots, `${l.size}-${l.scheme}-marks-${name}.png`) });
        const f = await visit(l, 'release'); await take('1-top'); const waiting = f.getByRole('button', { name: /waiting on you/ });
        await waiting.click(); await l.page.waitForTimeout(100); await waiting.click(); await l.page.waitForTimeout(1700); await take('2-after-two-taps');
        await f.getByText('In the app', { exact: true }).click(); await l.page.waitForTimeout(150); await take('3-picked');
        await visit(l, 'deliveries'); await take('4-own-look'); await l.page.context().close();
      }));
      // The AskUserQuestion: open, answered in part, answered here, answered in chat, and closed without an answer. The viewport is high enough for all of it.
      const open9 = await Promise.all(looks.map(async (l) => ({ ...l, page: await (await browser.newContext({ viewport: { width: l.viewport.width, height: 1500 }, colorScheme: l.scheme, isMobile: l.size === 'phone', hasTouch: l.size === 'phone' })).newPage() })));
      const shootAsks = (name) => Promise.all(open9.map(async (l) => { await l.page.waitForTimeout(400); await l.page.screenshot({ path: path.join(shots, `${l.size}-${l.scheme}-ask-${name}.png`) }); }));
      const [first] = open9;
      const say = async (text) => { await first.frame.getByLabel('Message to the conductor').fill(text); await first.frame.getByRole('button', { name: 'Send', exact: true }).click(); };
      const asked = () => until('the question', async () => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid9)?.awaitingUser === 'question');
      const all = (fn) => Promise.all(open9.map(fn));
      const open = () => all((l) => l.frame.getByRole('button', { name: 'Send answer' }).waitFor());
      await all(async (l) => { l.frame = await visit(l, 'asks'); }); await say('START'); await asked(); await open(); await shootAsks('1-open');
      await all((l) => l.frame.getByRole('radio', { name: 'SQLite' }).click());
      await all((l) => l.frame.getByText('Sending also closes').waitFor()); await shootAsks('2-partly');
      await all(async (l) => { if (l !== first) { await l.frame.evaluate(() => localStorage.clear()); l.frame = await visit(l, 'asks'); } });
      await first.frame.getByRole('checkbox', { name: 'Import' }).click(); await first.frame.getByLabel('Your own words on What goes into the first release?').fill('but no export before May');
      await first.frame.getByRole('button', { name: 'Send answer' }).click(); await all((l) => l.frame.getByText('You answered').first().waitFor()); await shootAsks('3-answered');
      await say('AGAIN'); await asked(); await open();
      await chat(cc, sid9, `My answers:\n1. "${QUESTIONS[0].question}": (own answer) "Postgres, we run it already"\n2. "${QUESTIONS[1].question}": "Export", "Import" (note: "both, but Export first")`);
      await all((l) => l.frame.getByText('both, but Export first').waitFor()); await shootAsks('4-chat');
      await say('AGAIN'); await asked(); await open();
      await chat(cc, sid9, 'Never mind, we decide on Friday.'); await all((l) => l.frame.getByText('The conductor no longer waits for this').waitFor()); await shootAsks('5-closed');
      await all(async (l) => { l.frame = await visit(l, 'one-ask'); });
      await first.frame.getByLabel('Message to the conductor').fill('START'); await first.frame.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the one question', async () => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid10)?.awaitingUser === 'question');
      await all(async (l) => { await l.frame.getByRole('radio', { name: 'reader' }).click(); await l.frame.getByText('Sending also closes').waitFor(); }); await shootAsks('6-one-question');
      await all((l) => l.page.context().close());
      // What a tap names in Point mode: under the mouse, and on a phone after the tap.
      const sid6 = await conductor([turn('', ['Noted.'])]); await cc.tool(sid6, 'update_surface', { surface: 'guide', title: 'The guide', ...guide });
      for (const { scheme, size, viewport } of looks) {
        const l = { page: await (await browser.newContext({ viewport, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage() }; const f = await visit(l, 'guide'); const line = f.getByText('Shuffle the discards.');
        for (const [name, at] of [['line', line], ['paragraph', f.locator('.item[data-ref=words] strong')], ['option', f.locator('.item[data-ref=ask] pre')]]) {
          await f.getByRole('button', { name: 'Point', exact: true }).click(); await (size === 'phone' ? at.tap({ force: true }) : at.hover()); await l.page.waitForTimeout(200); await l.page.screenshot({ path: path.join(shots, `${size}-${scheme}-point-${name}.png`) });
          if (size === 'desktop') await at.click({ force: true }); await f.getByRole('button', { name: 'Cancel comment' }).click();
        }
        await l.page.context().close();
      }
      // A layout with the data beside it: while some of it is still to come, and after one card and the missing pieces were written.
      const measured = path.join(cc.root, 'measured.json'); const sid8 = await conductor([turn('', ['Noted.'])]);
      await cc.tool(sid8, 'update_surface', { surface: 'context', title: 'Layout and data', ...context({ path: measured }) });
      const open8 = await Promise.all(looks.map(async (l) => ({ ...l, page: await (await browser.newContext({ viewport: l.viewport, colorScheme: l.scheme, isMobile: l.size === 'phone', hasTouch: l.size === 'phone' })).newPage() })));
      const shootAll = (when) => Promise.all(open8.map(async (l) => { for (const n of ['work', 'review', 'measured']) { await l.frame.locator(`.item[data-ref=${n}]`).evaluate((e) => (e.getClientRects().length ? e : e.firstElementChild).scrollIntoView({ block: 'start' })); await l.page.waitForTimeout(150); await l.page.screenshot({ path: path.join(shots, `${l.size}-${l.scheme}-context-${when}-${n}.png`) }); } }));
      await Promise.all(open8.map(async (l) => { l.frame = await visit(l, 'context'); })); await shootAll('1-waiting');
      fs.writeFileSync(measured, JSON.stringify([{ id: 'a', name: 'First', ms: 210 }, { id: 'b', name: 'With an index', ms: 4 }]));
      await cc.tool(sid8, 'update_surface', { set: { 'board/cards/c12/lane': 'done', 'review/summary': { text: 'Two things to fix before the release.' }, notes: { text: 'The rest can wait.' } } });
      await Promise.all(open8.map(async (l) => { await l.frame.getByText('With an index').waitFor(); await l.frame.getByText('The rest can wait.').waitFor(); })); await shootAll('2-filled'); await Promise.all(open8.map((l) => l.page.context().close()));
      // The message bar in each of its states, and the comment box of Point above it.
      const sid7 = await conductor([turn('', ['Noted.'])]);
      await cc.tool(sid7, 'update_surface', { surface: 'bar', title: 'The message bar', ...sent({ top: { kind: 'top-strip' }, store: items.store, notes: { kind: 'text', title: 'Notes', data: { text: 'The old reader goes once the new one has run for a week.\n\nNobody has asked for an export so far.' } }, bar: { kind: 'message-bar' } }) });
      for (const scheme of ['light', 'dark']) for (const width of [320, 390, 1280]) {
        const touch = width < 700; const l = { page: await (await browser.newContext({ viewport: { width, height: touch ? 844 : 800 }, colorScheme: scheme, isMobile: touch, hasTouch: touch })).newPage() };
        const f = await visit(l, 'bar'); await f.locator('[data-dock] footer').waitFor();
        const take = async (name) => { await l.page.mouse.move(1, 1); await l.page.waitForTimeout(250); await l.page.screenshot({ path: path.join(shots, `bar-${width}-${scheme}-${name}.png`) }); };
        const button = (name) => f.getByRole('button', { name, exact: true }); const message = f.getByLabel('Message to the conductor'); const comment = f.getByLabel('Your comment', { exact: true }); const count = f.getByRole('button', { name: /to send$/ });
        const aim = async (words) => { await button('Point').click(); await f.getByText(words).click(); await comment.waitFor(); };
        const LONG = 'Keep the old reader for now.\nWe have no way back once the files are converted, and nobody has tried the export on a large project.\nAsk again on Friday.';
        await take('1-empty');
        await message.fill(LONG); await take('2-lines');
        await message.fill(''); await button('Point').click(); await take('3-pointing');
        await message.fill('About this one:'); await take('4-pointing-with-text');
        await button('Point').click(); await message.fill('');
        await aim('Nobody has asked'); await comment.fill('Somebody did, last week.'); await take('8-comment-new');
        await button('Add').click(); await take('5-count');
        await count.click(); await take('6-list'); await count.click();
        await aim('Nobody has asked'); await take('9-comment-existing');
        await message.fill(LONG); await take('10-comment-above-grown');
        await message.fill(''); await l.page.setViewportSize({ width, height: 440 }); await take('11-comment-440'); await l.page.setViewportSize({ width, height: touch ? 844 : 800 });
        await button('Cancel comment').click();
        let held; await l.page.route('**/api/submit*', (route) => { held = route; }); await button('Send').click(); await button('Sending…').waitFor(); await take('7-sending');
        await held.abort(); await l.page.unrouteAll(); await f.getByRole('alert').waitFor(); await take('12-refused');
        await f.evaluate(() => localStorage.clear()); await l.page.context().close();
      }
      // Each built-in template: put up by its name, filled with its own example, asked a question and answered. The pictures show the whole canvas.
      const templates = path.join(import.meta.dirname, '../library/templates');
      /** A picture of the surface from the top to the end of what it holds: the window is made as high as that for it. */
      const whole = async (l, f, name) => {
        const more = await f.locator('main').evaluate((m) => m.scrollHeight - m.clientHeight);
        await l.page.setViewportSize({ width: l.viewport.width, height: l.viewport.height + more }); await l.page.waitForTimeout(400);
        await l.page.screenshot({ path: path.join(shots, `${l.size}-${l.scheme}-${name}.png`) }); await l.page.setViewportSize(l.viewport);
      };
      const lookAt = () => Promise.all(looks.map(async (l) => ({ ...l, page: await (await browser.newContext({ viewport: l.viewport, colorScheme: l.scheme, reducedMotion: 'reduce', isMobile: l.size === 'phone', hasTouch: l.size === 'phone' })).newPage() })));
      const option = (label, description) => ({ label, description });
      const asks = {
        'compare-options': [{ header: 'Store', question: 'Which store should the app use?', multiSelect: false, options: [option('SQLite', 'One file, one package.'), option('JSON files', 'Nothing to set up.')] }],
        'review-a-plan': [{ header: 'Rollout', question: 'Keep the old reader for a week after the switch?', multiSelect: false, options: [option('Yes', 'The flag can turn it back.'), option('No', 'It is removed with the switch.')] }],
        'shape-an-idea': [{ header: 'Readers', question: 'Who is the digest for?', multiSelect: false, options: [option('People who skip the daily feed', 'They miss changes today.'), option('Everyone', 'Replaces the daily mails.')] },
          { header: 'Day', question: 'When may it be sent?', multiSelect: true, options: [option('Monday', 'The week ahead.'), option('Friday', 'The week that was.')] }],
      };
      for (const template of fs.readdirSync(templates)) {
        const by = await conductor([turn('START', [{ ask: asks[template] }]), turn('', ['Noted.'])]); const name = template;
        await cc.tool(by, 'update_surface', { surface: name, title: 'Where the app keeps its data', template });
        const open = await lookAt();
        await Promise.all(open.map(async (l) => { l.frame = await visit(l, name); await l.frame.getByText('Waiting for content.').first().waitFor(); await whole(l, l.frame, `template-${name}-1-waiting`); }));
        await cc.tool(by, 'update_surface', { set: JSON.parse(fs.readFileSync(path.join(templates, template, 'template.json'), 'utf8')).context });
        await Promise.all(open.map(async (l) => {
          await l.frame.getByText('Waiting for content.').first().waitFor({ state: 'detached' });
          if (template === 'review-a-plan') await l.frame.locator('.diagram svg').waitFor();
          await l.page.waitForTimeout(500); await whole(l, l.frame, `template-${name}-2-filled`);
        }));
        const [first] = open;
        await first.frame.getByLabel('Message to the conductor').fill('START'); await first.frame.getByRole('button', { name: 'Send', exact: true }).click();
        await Promise.all(open.map(async (l) => { await l.frame.getByRole('button', { name: 'Send answer' }).waitFor(); await l.page.waitForTimeout(500); await whole(l, l.frame, `template-${name}-3-asked`); }));
        for (const q of asks[template]) await first.frame.getByRole(q.multiSelect ? 'checkbox' : 'radio', { name: q.options[0].label }).click();
        await first.frame.getByRole('button', { name: 'Send answer' }).click();
        await Promise.all(open.map(async (l) => { await l.frame.getByText('You answered.').first().waitFor(); await l.page.waitForTimeout(500); await whole(l, l.frame, `template-${name}-4-answered`); await l.page.context().close(); }));
      }
      // The offer to save a template.
      const Note = 'export default function Note({ data }) { return <p className="rounded-xl border p-4 text-sm">{data.words}</p>; }';
      const sidOffer = await conductor([turn('', ['Noted.'])]);
      await cc.tool(sidOffer, 'update_surface', { surface: 'offer', title: 'A job that is done', ...sent({ top: { kind: 'top-strip' }, question: { kind: 'ask', bind: '$ask' }, board: { kind: 'board', title: 'The work', data: { lanes: [{ id: 'todo', label: 'To do' }], cards: [{ id: 'a', title: 'A card of this job', lane: 'todo' }] } }, note: { kind: 'note', data: { words: 'Words of this job.' } }, offers: { kind: 'save-offer' }, bar: { kind: 'message-bar' } }), components: { Note } });
      await cc.tool(sidOffer, 'propose_save', { type: 'template', name: 'triage', description: 'Sort a heap of work into what is next and what is not', guide: 'Ask which lanes count.\n\n- One card per piece of work.\n- Finished when every card is in a lane.', layout: { note: { kind: 'note', title: 'A word on it', bind: 'note' } },
        context: { board: { lanes: [{ id: 'now', label: 'Now' }, { id: 'later', label: 'Later' }], cards: [{ id: 'x', title: 'A made-up card', lane: 'now' }] }, note: { words: 'Made-up words.' } } });
      const offered = await lookAt();
      await Promise.all(offered.map(async (l) => { const f = await visit(l, 'offer'); await f.locator('.proposal').getByText('A made-up card').waitFor(); await whole(l, f, 'template-offer'); await l.page.context().close(); }));
      // Every component that comes with the plugin, one picture each.
      for (const { scheme, size, viewport } of looks) {
        const l = { page: await (await browser.newContext({ viewport, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage() }; const f = await visit(l, 'components');
        for (const [kind] of examples) { const item = f.locator(`.item[data-ref=${kind}] section`).first(); await item.waitFor(); await item.evaluate((e) => e.scrollIntoView({ block: 'start' })); await l.page.waitForTimeout(150); await l.page.screenshot({ path: path.join(shots, `${size}-${scheme}-component-${kind}.png`) }); }
        await l.page.context().close();
      }
      // What the user entered, after the conductor changed what it was about.
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); await page.goto(link);
      const frame = await frameOf(page, 'pick-a-store');
      const risks = frame.locator('.item[data-ref=risks]'); await frame.getByLabel('JSON files', { exact: true }).click(); await frame.getByLabel('Tick Data loss').click();
      await frame.getByRole('button', { name: 'Comment on Lock-in' }).click(); await frame.getByLabel('Your comment on Lock-in').fill('Is that so bad? We could always export to files again.');
      const shoot = async (name, item) => { await item.evaluate((e) => e.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.screenshot({ path: path.join(shots, `phone-light-${name}.png`) }); };
      await shoot('row-comment', risks);
      const next = structuredClone(items); next.risks.data.rows[0].days = 5; next.risks.data.rows[1].name = 'Losing a day'; next.store.data.options[1].label = 'One file per day';
      await cc.tool(sid, 'update_surface', sent({ risks: next.risks, store: next.store })); await frame.getByText('changed or was removed after you ticked it').waitFor();
      await shoot('changed-tick', risks); await shoot('changed-pick', frame.locator('.item[data-ref=store]'));
      await frame.getByRole('button', { name: 'Send', exact: true }).click(); await frame.getByRole('alert').waitFor(); await shoot('refused', frame.locator('.item[data-ref=store]'));
    } finally { await browser.close(); }
    console.log(`pictures in ${shots}`);
    await stop();
  }
} catch (e) { console.error(e); console.error(fs.readFileSync(cc.logFile, 'utf8').slice(-1500)); await stop(1); }
