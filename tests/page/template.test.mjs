// Rule: putting a template up on a surface that is in use takes nothing from what the user has entered and not sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choice, rig, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

test('a message, a comment, a pick and the focus survive a template that is added, and all of it goes out as written about the present', async (t) => {
  // Its strip and bar have the names and nodes of the template's.
  const r = await rig(t, { items: { top: { kind: 'top-strip' }, q: choice(), notes: { kind: 'text', title: 'Notes', data: { text: 'Some words.' } }, bar: { kind: 'message-bar' } } });
  const page = await openPage(t, r);
  await page.getByLabel('Files', { exact: true }).click();
  await page.getByRole('button', { name: 'Comment on Notes' }).click(); await page.getByLabel('Your comment on Notes').fill('too short');
  await page.box.fill('typed before');
  await r.put(undefined, { template: 'compare-options' });
  await page.getByText('Waiting for content.').first().waitFor();
  assert.deepEqual([await page.box.inputValue(), await page.box.evaluate((e) => e === document.activeElement), await page.getByLabel('Files', { exact: true }).isChecked()], ['typed before', true, true]);
  await page.send(); await until('the message', () => r.cc.prompts().length);
  const [sent] = r.cc.prompts();
  for (const s of ['typed before', 'too short', 'Which store?', 'Files']) assert.ok(sent.includes(s), s);
  assert.doesNotMatch(sent, /earlier version/);
});
