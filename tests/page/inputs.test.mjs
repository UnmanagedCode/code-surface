// Rule: for every way to enter something and every way that its element can change, what goes out is what the user saw.
// Ordinary sends are never refused; a pick, tick or decision for what is no longer there is refused, and the refusal offers
// to send the rest; typed words always go out, marked when what they are about has changed or gone.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { block, choice, plan, rig, settle, sleep, text, until } from '../rig.mjs';
import { openPage } from './browser.mjs';

const rows = (name, days = 1) => ({ kind: 'table', title: 'Cleanup', data: { tick: true, columns: [{ id: 'name', label: 'Action' }, { id: 'days', label: 'Days' }], rows: [{ id: 'a', name, days }, { id: 'b', name: 'Other', days: 2 }] } });
const without = (item) => { const v = structuredClone(item); v.data.rows.shift(); return v; };
const REMARK = `import { Part, useAddress, useDraft } from '@surface/kit';
const Remark = ({ label }) => { const ref = useAddress(); const [d, set] = useDraft('fields', ref); return <input aria-label={'Remark on ' + label} value={d?.value ?? ''} onChange={(e) => set(e.target.value ? { ref, label, value: e.target.value } : null)} />; };
export default ({ data }) => data.stops.map((s) => <Part key={s.id} id={s.id} label={s.name}>{s.name} {s.text}<Remark label={s.name} /></Part>);`;
const stops = (...list) => ({ kind: 'stops', data: { stops: list.map(([id, name, words]) => ({ id, name, text: words })) } });
const MARKED = '[written about an earlier version of it]'; const GONE = '[about something that was removed since]';

// input → how it is made, what it sends, and the item in each state. `tied`: it counts for the version it was made on only.
const INPUTS = {
  choice: { tied: true, sends: 'My answer to "Which store?" (x): Files', make: (p) => p.getByLabel('Files').click(),
    is: choice(), reworded: { ...choice(), data: { ...choice().data, detail: 'For good.' } }, renamed: { kind: 'choice', data: { ...choice().data, options: [{ id: 'sqlite', label: 'SQLite' }, { id: 'files', label: 'Delete all' }] } } },
  tick: { tied: true, sends: 'Ticked in "Cleanup" (x): Archive the logs', make: (p) => p.getByLabel('Tick Archive the logs').click(),
    is: rows('Archive the logs'), reworded: rows('Archive the logs', 9), renamed: rows('Delete the logs'), removed: without(rows('')) },
  'box in HTML': { tied: true, sends: '"Agreed" (x/ok): yes', make: (p) => p.locator('[data-field=ok]').click(),
    ...Object.fromEntries([['is', 'keep it', 'Agreed'], ['reworded', 'delete it', 'Agreed'], ['renamed', 'keep it', 'Delete it']].map(([k, words, label]) => [k, { kind: 'html', data: { html: `<label><input type="checkbox" data-field="ok" data-label="${label}"> ${words}</label>` } }])) },
  'typed answer': { sends: 'My answer to "Which store?" (x)*: (own answer) Redis', make: (p) => p.getByLabel(/^Your own answer/).fill('Redis'),
    is: choice(), reworded: choice('Which store?', ['Paper', 'Stone']), renamed: choice('Which cache?') },
  typed: { sends: '"What worries you?" (x)*: speed', make: (p) => p.getByRole('textbox', { name: 'What worries you?', exact: true }).fill('speed'),
    is: { kind: 'comment', data: { prompt: 'What worries you?' } }, reworded: { kind: 'comment', data: { prompt: 'What worries you?', placeholder: 'About the delete' } }, renamed: { kind: 'comment', data: { prompt: 'What else?' } } },
  "typed in an agent's component": { sends: '"Harbour" (x/a)*: wide', make: (p) => p.getByLabel('Remark on Harbour').fill('wide'), components: { Stops: REMARK },
    is: stops(['a', 'Harbour', 'old'], ['b', 'Hill', '']), reworded: stops(['a', 'Harbour', 'new'], ['b', 'Hill', '']), renamed: stops(['a', 'Airport', 'old'], ['b', 'Hill', '']), removed: stops(['b', 'Hill', '']) },
  comment: { sends: 'On "Archive the logs" (x/a)*: yes', make: async (p) => { await p.getByRole('button', { name: 'Comment on Archive the logs' }).click(); await p.getByLabel('Your comment on Archive the logs').fill('yes'); },
    is: rows('Archive the logs'), reworded: rows('Archive the logs', 9), renamed: rows('Delete the logs'), removed: without(rows('')) },
};
/** Each change: updates to send one after the other, and what then becomes of the element. */
const CHANGES = {
  none: () => [[], 'same'], reworded: (i) => [[{ x: i.reworded }], 'changed'], renamed: (i) => [[{ x: i.renamed }], 'changed'], 'removed with its item': () => [[{ x: null }], 'gone'],
  removed: (i) => (i.removed ? [[{ x: i.removed }], 'gone'] : null), 'replaced and put back': (i) => [[{ x: i.renamed }, { x: i.is }], 'same'], 'sent again as it was': (i) => [[{ x: i.is }], 'same'], 'beside another item that changed': () => [[{ y: text('changed') }], 'same'],
};
const newest = (page, r) => until('the page to be up to date', async () => { const { items } = r.view(); return !Object.values(items).some((i) => i.unconfirmed) && await page.evaluate((v) => document.querySelectorAll('.item:not(.proposal)').length === v, Object.keys(items).length); }).then(() => sleep(250));

describe('what is entered, against what happens to its element', { concurrency: 6 }, () => {
  for (const [name, i] of Object.entries(INPUTS)) for (const [change, how] of Object.entries(CHANGES)) {
    if (!how(i)) continue;
    const [updates, became] = how(i); const goes = !i.tied || became === 'same';
    test(`${name}, ${change}: ${became === 'same' ? 'goes out as it is' : goes ? 'goes out marked' : 'is refused, and the rest can be sent'}`, async (t) => {
      const r = await rig(t); await r.put({ x: i.is, y: text('beside') }, { components: i.components ?? {} });
      const page = await openPage(t, r); await newest(page, r); await i.make(page); await page.box.fill('and this');
      for (const u of updates) { await r.put(u); await newest(page, r); }
      assert.equal(await page.getByRole('button', { name: /^(Discard|discard your answer)$/ }).count() + await page.getByText(/written about an earlier version/).count() > 0, became !== 'same', 'the user is told exactly when there is something to tell');
      if (became === 'gone') await page.getByText('about something that was removed').waitFor();
      await page.send();
      if (goes) {
        await until('the message', () => r.cc.prompts().length);
        assert.equal(r.cc.prompts()[0], `and this\n\n${i.sends.replace('*', { same: '', changed: ` ${MARKED}`, gone: ` ${GONE}` }[became])}`);
        return;
      }
      await page.getByRole('alert').getByText('Nothing was sent').waitFor(); assert.deepEqual(r.cc.prompts(), []);
      assert.equal(await page.locator('main :checked').count(), 0, 'nothing is shown as picked that the user did not pick');
      await page.getByRole('button', { name: 'Send without this' }).click();
      await until('the rest', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['and this']);
      await page.getByRole('button', { name: '1 to send' }).waitFor();
      await page.getByRole('button', { name: /^(Discard|discard your answer)$/ }).click();
      await page.getByRole('button', { name: '1 to send' }).waitFor({ state: 'detached' });
    });
  }
});

/** Presses the button, lets `change` happen before it is let go, and waits until that has arrived. */
async function pressAcross(page, button, change) {
  const b = await button.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  await change(); await sleep(400); await page.mouse.up();
}
describe('what is decided, against what happens to it while the user presses', { concurrency: 6 }, () => {
  const steps = (title, detail = '') => ({ ...plan(title), data: { ...plan(title).data, summary: detail } });
  for (const [change, updates, approves] of [['none', [], true], ['reworded', [{ p: steps('One', 'For good.') }], false], ['renamed', [{ p: steps('DROP it') }], false], ['removed', [{ p: null }], false],
    ['replaced and put back', [{ p: steps('DROP it') }, { p: steps('One') }], null], ['beside another item that changed', [{ y: text('changed') }], true]]) test(`a plan, ${change}`, async (t) => {
    const r = await rig(t, { items: { y: text('beside') } }); await r.cc.turn(() => r.cc.plan(block({ items: { p: steps('One') } }))); await settle();
    const page = await openPage(t, r); const approve = page.getByRole('button', { name: /^Approve/ }); await page.box.fill('careful');
    await pressAcross(page, approve, async () => { for (const u of updates) await r.put(u); });
    if (!approves) { await page.getByRole('alert').getByText('Nothing was sent').waitFor(); assert.deepEqual(r.cc.acts(), []); assert.equal(await page.box.inputValue(), 'careful'); }
    if (approves === null) await approve.click(); // the same plan, drawn anew: it is now on screen
    if (approves === false) { await page.send(); await until('the words alone', () => r.cc.prompts().length); assert.deepEqual(r.cc.prompts(), ['careful']); return; }
    await until('the approval', () => r.cc.prompts().length); assert.match(r.cc.prompts()[0], /^I approve the plan. Additional notes: careful/);
  });
  const offer = (r, description, value = 1) => r.tool('propose_save', { type: 'component', name: 'Note', description, example: { value } });
  for (const [change, act, saves] of [['none', async () => {}, true], ['reworded', (r) => offer(r, 'Other words'), false], ['its example changed', (r) => offer(r, 'A note', 2), false], ['removed', async (r) => r.post('dismiss', { id: r.view().proposals[0].id }), false],
    ['replaced and put back', async (r) => { await offer(r, 'Other words'); await offer(r, 'A note'); }, true], ['beside an item that changed', (r) => r.put({ y: text('changed') }), true]]) test(`an offer to save, ${change}`, async (t) => {
    const r = await rig(t, { items: { y: text('beside') } }); await r.put(undefined, { components: { Note: 'export default ({ data }) => <p>note {data.value}</p>;' } }); await offer(r, 'A note');
    const page = await openPage(t, r); await page.getByText('note 1').waitFor(); await until('the try', () => !r.view().proposals[0].drawn.unconfirmed); await sleep(200);
    const saved = () => r.tool('search_library', { name: 'Note' }).then((v) => v.matches?.length ?? 0);
    await pressAcross(page, page.getByRole('button', { name: 'Save', exact: true }), () => act(r));
    if (saves) { await until('the save', saved); return; }
    await page.getByRole('alert').getByText('Nothing was saved').waitFor(); assert.equal(await saved(), 0);
  });
});
