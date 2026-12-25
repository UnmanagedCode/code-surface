// Boots a scratch code-conductor with a filled surface to look at. Ctrl+C stops it and removes everything.
// usage: npm run try -- <code-conductor checkout> [screenshot directory]; with a directory it takes pictures and ends.
import fs from 'node:fs';
import path from 'node:path';
import { turn } from './fake.mjs';
import { components, items, order, PLAN_TEXT, VERDICT } from './samples.mjs';
import { bootScratch, until } from './scratch.mjs';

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
