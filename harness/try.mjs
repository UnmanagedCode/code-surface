// Boots a scratch code-conductor with a filled surface to look at. Ctrl+C stops it and removes everything.
// usage: npm run try -- <code-conductor checkout> [screenshot directory]; with a directory it takes pictures and ends.
import fs from 'node:fs';
import path from 'node:path';
import { turn } from './fake.mjs';
import { components, deliveries, items, order, PLAN_TEXT, release, VERDICT } from './samples.mjs';
import { bootScratch, until } from './scratch.mjs';
import { componentOf, kindOf } from '../shared/names.js';

const [ccSrc, shots] = process.argv.slice(2);
const cc = await bootScratch({ ccSrc, log: console.log });
let stopping = false;
const stop = async (code = 0) => { if (stopping) return; stopping = true; await cc.close(); process.exit(code); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop());
try {
  const row = await cc.conductor([turn('START', [{ plan: PLAN_TEXT }]), ...['I approve', "I'd like to revise", ''].map((t) => turn(t, ['Noted.']))]);
  const sid = row.sessionId ?? await until('the session', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === row.id)?.sessionId);
  await cc.tool(sid, 'update_surface', { surface: 'pick-a-store', title: 'Pick a store', items, components });
  // Another session's, with nothing but one component of its own: no strip and no bar.
  const second = await cc.conductor([turn('', ['Noted.'])]); const sid2 = second.sessionId ?? await until('the second session', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === second.id)?.sessionId);
  await cc.tool(sid2, 'update_surface', { surface: 'ship-it', title: 'Ship it', items: { ask: { kind: 'verdict', data: { question: 'Ship the new reader today?' } } }, components: { Verdict: VERDICT } });
  await cc.tool(sid, 'update_surface', { order: order.filter((n) => n !== 'plan') });
  // Every component that comes with the plugin, with its own example.
  const shipped = path.join(import.meta.dirname, '../library/components');
  const examples = fs.readdirSync(shipped).map((n) => [kindOf(n), JSON.parse(fs.readFileSync(path.join(shipped, n, 'component.json'), 'utf8')).example]).filter(([, example]) => example);
  const fifth = await cc.conductor([turn('', ['Noted.'])]); const sid5 = fifth.sessionId ?? await until('the fifth session', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === fifth.id)?.sessionId);
  await cc.tool(sid5, 'update_surface', { surface: 'components', title: 'Components', items: { top: { kind: 'top-strip' }, ...Object.fromEntries(examples.map(([kind, data]) => [kind, { kind, title: componentOf(kind), data }])), bar: { kind: 'message-bar' } } });
  const link = `${cc.url}/#plugin/code-surface/?s=pick-a-store`;
  const { chromium } = shots ? await import('playwright') : {};
  if (!shots) console.log(`\nOpen ${link}\nSend START to get a plan to decide on. Ctrl+C stops it.`);
  else {
    fs.mkdirSync(shots, { recursive: true });
    const browser = await chromium.launch();
    try {
      for (const scheme of ['light', 'dark']) for (const [size, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
        const page = await (await browser.newContext({ viewport, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage();
        await page.goto(link);
        const frame = await until('the surface', () => page.frames().find((f) => f.url().includes('?s=pick-a-store') && f !== page.mainFrame()));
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
        const alone = await until('the second surface', () => page.frames().find((f) => f.url().includes('?s=ship-it') && f !== page.mainFrame()));
        await alone.getByRole('button', { name: 'Yes' }).waitFor(); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${size}-${scheme}-own-canvas.png`) });
        await cc.tool(sid2, 'update_surface', { surface: 'ship-it', items: { ask: null } }); await alone.getByRole('button', { name: 'Yes' }).waitFor({ state: 'detached' });
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-empty.png`) });
        await cc.tool(sid2, 'update_surface', { surface: 'ship-it', items: { ask: { kind: 'verdict', data: { question: 'Ship the new reader today?' } } } });
        await page.goto('about:blank'); await page.goto(`${cc.url}/#plugin/code-surface/`); await page.waitForTimeout(1200);
        await page.screenshot({ path: path.join(shots, `${size}-${scheme}-list.png`) });
        await page.context().close();
      }
      // What waits and what changed, as the user finds it after an update that came while the page was closed.
      const looks = ['light', 'dark'].flatMap((scheme) => [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]].map(([size, viewport]) => ({ scheme, size, viewport })));
      const visit = async (l, name) => { await l.page.goto('about:blank'); await l.page.goto(`${cc.url}/#plugin/code-surface/?s=${name}`); const f = await until(name, () => l.page.frames().find((x) => x.url().includes(`?s=${name}`) && x !== l.page.mainFrame())); await f.locator('.item').first().waitFor({ state: 'attached' }); await l.page.waitForTimeout(500); return f; };
      const third = await cc.conductor([turn('START', [{ plan: release.planText }]), turn('', ['Noted.'])]); const sid3 = third.sessionId ?? await until('the third session', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === third.id)?.sessionId);
      await cc.tool(sid3, 'update_surface', { surface: 'release', title: 'Release 4.2', items: release.before, order: release.order.filter((n) => release.before[n]) });
      const fourth = await cc.conductor([turn('', ['Noted.'])]); const sid4 = fourth.sessionId ?? await until('the fourth session', async () => (await cc.api('GET', '/api/instances')).find((r) => r.id === fourth.id)?.sessionId);
      await cc.tool(sid4, 'update_surface', { surface: 'deliveries', title: 'Release 4.2', items: deliveries.before, components: deliveries.components });
      await Promise.all(looks.map(async (l) => { l.page = await (await browser.newContext({ viewport: l.viewport, colorScheme: l.scheme, reducedMotion: 'reduce', isMobile: l.size === 'phone', hasTouch: l.size === 'phone' })).newPage(); await visit(l, 'release'); await visit(l, 'deliveries'); }));
      const [starter] = looks; const start = await visit(starter, 'release'); await start.getByLabel('Message to the conductor').fill('START'); await start.getByRole('button', { name: 'Send', exact: true }).click();
      await until('the plan', async () => (await cc.api('GET', '/api/instances')).find((r) => r.sessionId === sid3)?.awaitingUser === 'plan' && !(await start.getByLabel('Message to the conductor').inputValue())); await starter.page.goto('about:blank');
      await cc.tool(sid3, 'update_surface', { items: release.after, order: release.order }); await cc.tool(sid4, 'update_surface', { items: deliveries.after });
      await Promise.all(looks.map(async (l) => {
        const take = (name) => l.page.screenshot({ path: path.join(shots, `${l.size}-${l.scheme}-marks-${name}.png`) });
        const f = await visit(l, 'release'); await take('1-top'); const waiting = f.getByRole('button', { name: /waiting on you/ });
        await waiting.click(); await l.page.waitForTimeout(100); await waiting.click(); await l.page.waitForTimeout(1700); await take('2-after-two-taps');
        await f.getByText('In the app', { exact: true }).click(); await l.page.waitForTimeout(150); await take('3-picked');
        await visit(l, 'deliveries'); await take('4-own-look'); await l.page.context().close();
      }));
      // Every component that comes with the plugin, one picture each.
      for (const { scheme, size, viewport } of looks) {
        const l = { page: await (await browser.newContext({ viewport, colorScheme: scheme, isMobile: size === 'phone', hasTouch: size === 'phone' })).newPage() }; const f = await visit(l, 'components');
        for (const [kind] of examples) { const item = f.locator(`.item[data-ref=${kind}] section`).first(); await item.waitFor(); await item.evaluate((e) => e.scrollIntoView({ block: 'start' })); await l.page.waitForTimeout(150); await l.page.screenshot({ path: path.join(shots, `${size}-${scheme}-component-${kind}.png`) }); }
        await l.page.context().close();
      }
      // What the user entered, after the conductor changed what it was about.
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); await page.goto(link);
      const frame = await until('the surface', () => page.frames().find((f) => f.url().includes('?s=pick-a-store') && f !== page.mainFrame()));
      const risks = frame.locator('.item[data-ref=risks]'); await frame.getByLabel('JSON files', { exact: true }).click(); await frame.getByLabel('Tick Data loss').click();
      await frame.getByRole('button', { name: 'Comment on Lock-in' }).click(); await frame.getByLabel('Your comment on Lock-in').fill('Is that so bad? We could always export to files again.');
      const shoot = async (name, item) => { await item.evaluate((e) => e.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.screenshot({ path: path.join(shots, `phone-light-${name}.png`) }); };
      await shoot('row-comment', risks);
      const next = structuredClone(items); next.risks.data.rows[0].days = 5; next.risks.data.rows[1].name = 'Losing a day'; next.store.data.options[1].label = 'One file per day';
      await cc.tool(sid, 'update_surface', { items: { risks: next.risks, store: next.store } }); await frame.getByText('changed or was removed after you ticked it').waitFor();
      await shoot('changed-tick', risks); await shoot('changed-pick', frame.locator('.item[data-ref=store]'));
      await frame.getByRole('button', { name: 'Send', exact: true }).click(); await frame.getByRole('alert').waitFor(); await shoot('refused', frame.locator('.item[data-ref=store]'));
    } finally { await browser.close(); }
    console.log(`pictures in ${shots}`);
    await stop();
  }
} catch (e) { console.error(e); console.error(fs.readFileSync(cc.logFile, 'utf8').slice(-1500)); await stop(1); }
