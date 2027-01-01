// One Chromium per test file, and a page on the test's surface.
import { after } from 'node:test';
import { chromium } from 'playwright';
import { rig as plain } from '../rig.mjs';

/** A rig whose surface also has the strip and the message bar, and with `offers` a place for what is offered to save. */
export const rig = (t, { items = {}, offers = false, ...more } = {}) => plain(t, { ...more, items: { 'the-top': { kind: 'top-strip' }, ...(offers ? { 'the-offers': { kind: 'save-offer' } } : {}), ...items, 'the-bar': { kind: 'message-bar' } } });

let launched = null;
export const browser = () => (launched ??= chromium.launch());
after(async () => { if (launched) await (await launched).close(); });

/** The line that says what became of a send that is on its way. */
export const sentLine = (scope) => scope.getByText(/^Sent /);

export async function openPage(t, r, { width = 1100, height = 800, context, wait = true, init } = {}) {
  const ctx = context ?? await (await browser()).newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  if (!context) t.after(() => ctx.close());
  if (init) await init(page);
  await page.goto(`${r.url}?s=demo`);
  if (wait) await page.locator('[data-dock] footer').waitFor();
  page.box = page.getByLabel('Message to the conductor');
  page.send = () => page.getByRole('button', { name: 'Send', exact: true }).click();
  return page;
}
