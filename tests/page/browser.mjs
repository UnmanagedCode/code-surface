// One Chromium per test file, and a page on the test's surface.
import { after } from 'node:test';
import { chromium } from 'playwright';

let launched = null;
export const browser = () => (launched ??= chromium.launch());
after(async () => { if (launched) await (await launched).close(); });

export async function openPage(t, r, { width = 1100, height = 800, context, wait = true, init } = {}) {
  const ctx = context ?? await (await browser()).newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  if (!context) t.after(() => ctx.close());
  if (init) await init(page);
  await page.goto(`${r.url}?s=demo`);
  if (wait) await page.locator('.composer').waitFor();
  page.box = page.getByLabel('Message to the conductor');
  page.send = () => page.getByRole('button', { name: 'Send', exact: true }).click();
  return page;
}
