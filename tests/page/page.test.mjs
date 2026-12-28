// The page in a real browser: typed text, focus, scroll and drafts survive whatever arrives, and comments cover nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openPage, rig } from './browser.mjs';
import { block, choice, plan, sent, settle, sleep, text, until } from '../rig.mjs';

const table = { kind: 'table', title: 'Risks', data: { tick: true, columns: [{ id: 'name', label: 'Name' }, { id: 'cost', label: 'Cost' }], rows: [{ id: 'a', name: 'Alpha', cost: 10 }, { id: 'b', name: 'Beta', cost: 9 }] } };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('an update appears without a reload; typed text, focus and scroll stay', async (t) => {
  const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i}`).join('\n\n');
  const r = await rig(t, { items: { a: text('before'), m: text(long), z: { kind: 'comment', data: { prompt: 'Your view' } } } });
  const page = await openPage(t, r);
  await page.evaluate(() => { window.sameDocument = true; });
  await page.getByLabel('Your view').fill('half a tho');
  const top = await page.locator('main').evaluate((m) => m.scrollTop);
  assert.ok(top > 500, 'the page is scrolled down');
  const y = await page.getByLabel('Your view').evaluate((e) => e.getBoundingClientRect().top);
  await r.put({ a: text('after') });
  await r.put({ new: text('brand new') });
  await page.getByText('after', { exact: true }).waitFor({ state: 'attached' });
  await page.getByText('brand new').waitFor({ state: 'attached' });
  await page.keyboard.type('ught');
  assert.equal(await page.getByLabel('Your view').inputValue(), 'half a thought');
  assert.ok(Math.abs(await page.getByLabel('Your view').evaluate((e) => e.getBoundingClientRect().top) - y) < 120, 'what the user was looking at stayed in view');
  assert.equal(await page.evaluate(() => window.sameDocument), true);
  await page.reload();
  assert.equal(await page.getByLabel('Your view').inputValue(), 'half a thought', 'a draft survives a reload');
});

test('a draft inside the very item that changes survives', async (t) => {
  const r = await rig(t, { items: { p: plan('Old title') } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Comment on Step two' }).click();
  await page.getByLabel('Your comment on Step two').fill('keep me');
  await r.put({ p: plan('New title') });
  await page.getByText('New title').waitFor();
  assert.equal(await page.getByLabel('Your comment on Step two').inputValue(), 'keep me');
});

test('sorting, ticking, picking and typing send nothing; Send sends one message with all of it', async (t) => {
  const r = await rig(t, { items: { t: table, q: choice() } });
  const page = await openPage(t, r);
  const before = r.cc.frames.length;
  await page.getByRole('button', { name: 'Cost' }).click();
  assert.match(await page.locator('tbody tr').first().innerText(), /Beta/, 'numbers sort as numbers');
  await page.getByLabel('Tick Alpha').click();
  await page.getByText('Files').click();
  await page.getByRole('button', { name: 'Comment on Beta' }).click();
  await page.getByLabel('Your comment on Beta').fill('cheap?');
  await page.box.fill('Overall yes');
  await sleep(200);
  assert.equal(r.cc.frames.length, before);
  await page.send();
  await page.getByText('Waiting for the next update').waitFor();
  assert.equal(r.cc.prompts().length, 1);
  for (const s of ['Overall yes', '(q): Files', 'On "Beta" (t/b): cheap?', 'Ticked in "Risks" (t): Alpha']) assert.ok(r.cc.prompts()[0].includes(s), s);
  assert.equal(await page.box.inputValue(), '');
  assert.match(await page.locator('tbody tr').first().innerText(), /Beta/, 'the sort is not part of what was sent');
});

test('a failed or stale send keeps everything on screen and says why', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  const page = await openPage(t, r);
  await page.getByText('Files').click();
  await page.box.fill('my words');
  r.cc.hooks.prompt = () => 'refuse';
  await page.send();
  await page.getByRole('alert').getByText('Nothing was sent').waitFor();
  assert.equal(await page.box.inputValue(), 'my words');
  await r.put({ q: choice('Which store?', ['Files', 'Postgres']) });
  await page.getByText('This question changed after you picked “Files”').waitFor();
  r.cc.hooks.prompt = null;
  await page.send();
  await page.getByRole('alert').getByText(/Nothing was sent.*“Which store\?” changed/).waitFor();
  assert.equal(await page.box.inputValue(), 'my words');
  assert.equal(await page.getByRole('radio', { name: 'Files' }).isChecked(), false, 'a pick on another version is not shown as made');
  await page.getByText('Files', { exact: true }).click();
  await page.send();
  await page.getByText('Waiting for the next update').waitFor();
  assert.equal(r.cc.prompts().filter((p) => p.includes('my words')).length, 2, 'one refused by cc, none for the stale one, one delivered');
});

test('pressing Send again after a lost reply does not send twice', async (t) => {
  const r = await rig(t);
  const page = await openPage(t, r);
  await page.box.fill('only once');
  let lost = false;
  await page.route('**/api/submit', async (route) => { if (lost) return route.continue(); lost = true; await route.fetch(); return route.abort(); });
  await page.send();
  await page.getByRole('alert').waitFor();
  await page.send();
  await until('the box to clear', async () => (await page.box.inputValue()) === '');
  assert.equal(r.cc.prompts().length, 1);
});

test('a missing "verified" reads as unverified, the full plan is one click away, and approving works', async (t) => {
  const r = await rig(t);
  r.cc.row.mode = 'plan';
  await r.cc.turn(() => r.cc.plan(`The whole reasoning.${block(sent({ p: plan() }))}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('Not verified: 1 of 2.').waitFor();
  assert.match(await page.locator('.step.unverified').innerText(), /Step two\s+Unverified/);
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), false);
  await page.getByText('Full plan text').click();
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), true);
  await page.getByRole('button', { name: 'Comment on Step two' }).click();
  await page.getByLabel('Your comment on Step two').fill('careful');
  await page.getByRole('button', { name: 'Approve with 1 note' }).click();
  await page.getByText('You approved this plan.').waitFor();
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
  assert.equal(await page.getByRole('button', { name: 'Approve' }).isDisabled(), true);
});

// Rule: the user approves from the full text, so all of it is in view in its card.
test('the full plan text stays inside its card, on a phone too, and one unverified step is counted', async (t) => {
  const r = await rig(t); const long = `{ "surface": "demo", "set": { "p": { "summary": "${'a long line '.repeat(20)}" } } }`;
  await r.cc.turn(() => r.cc.plan(`See ${'x'.repeat(200)}${block(sent({ p: { kind: 'plan', data: { items: [{ id: 'one', title: 'Only step' }] } } }))}\n\`\`\`json\n${long}\n\`\`\``)); await settle();
  for (const width of [390, 1280]) {
    const page = await openPage(t, r, { width });
    await page.getByText('Not verified: 1 of 1.').waitFor();
    await page.getByText('Full plan text').click();
    const out = await page.locator('.item[data-ref=p]').evaluate((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll('details, details *')].filter((e) => e.getBoundingClientRect().right > edge + 1 || e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).map((e) => e.tagName);
    });
    assert.deepEqual(out, [], `at ${width} px`);
  }
});

test('a plan that was only sent as an item cannot be approved', async (t) => {
  const r = await rig(t, { items: { p: plan() } });
  const page = await openPage(t, r);
  await page.getByText('has not been submitted as a plan').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Approve' }).isDisabled(), true);
});

// Rule: free HTML is drawn apart: nothing in it runs, and nothing in it shows or acts outside of its card.
test('free HTML keeps only passive content, and its styles reach nothing but itself', async (t) => {
  const bad = `<style>body, footer, .item, p { display: none !important } :host, .free { position: fixed !important; inset: 0; z-index: 999; background: red }</style>
    <b id="own" style="position:fixed;inset:0;z-index:999">own words</b><script>window.ran = 1</script><img src="x" onerror="window.ran = 2"><svg onload="window.ran = 3"></svg><a href="javascript:window.ran = 4">link</a><a href="https://example.com/">out</a>
    <iframe srcdoc="<script>parent.ran = 5</script>"></iframe><form action="https://example.com/"><button>go</button></form>`;
  const r = await rig(t, { items: { a: text('neighbour'), h: { kind: 'html', data: { html: bad } } } }); const page = await openPage(t, r);
  await page.getByText('own words').waitFor({ state: 'attached' }); await page.getByText('neighbour').waitFor(); await page.getByText('link', { exact: true }).click({ force: true, position: { x: 1, y: 1 } }).catch(() => {}); await sleep(300);
  assert.equal(await page.evaluate(() => window.ran), undefined);
  const kept = await page.locator('.free').evaluate((e) => [e.querySelectorAll('script, iframe, [onerror], [onload], [href^=javascript]').length, e.querySelector('a[href^=https]').target]); assert.deepEqual(kept, [0, '_blank']);
  const card = await page.locator('.item[data-ref=h]').boundingBox(); assert.ok(card.y > 0);
  for (const at of ['[data-dock] header', '[data-dock] footer', '.item[data-ref=a]']) assert.ok(await page.locator(at).evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }), `${at} is not covered`);
});

test('free HTML, an agent-made component and a picture from a file work, and any element can be pointed at', async (t) => {
  const r = await rig(t);
  await r.put({ free: { kind: 'html', title: 'Sketch', data: { html: '<p id="p">plain</p><button>A box</button><label>Size <input data-field="size"></label>' } }, g: { kind: 'gauge', data: { value: 7 } }, i: { kind: 'image', data: { alt: 'A picture', src: r.file('pic.png', PNG) } } },
    { components: { Gauge: 'export default ({ data }) => <><meter max="10" value={data.value} /><b>Gauge {data.value}</b></>;' } });
  const page = await openPage(t, r);
  await page.getByText('Gauge 7').waitFor();
  assert.equal(await until('the image', () => page.getByAltText('A picture').evaluate((i) => i.naturalWidth)), 1);
  await page.locator('[data-field=size]').fill('XL');
  await page.getByRole('button', { name: /Point/ }).click();
  await page.getByRole('button', { name: 'A box' }).click();
  await page.getByLabel('Your comment', { exact: true }).fill('bigger');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await r.put({ free: { kind: 'html', title: 'Sketch', data: { html: '<label>Size <input data-field="size"></label><i>v2</i>' } } });
  await page.getByText('v2').waitFor();
  assert.equal(await page.locator('[data-field=size]').inputValue(), 'XL');
  await page.send();
  await until('the message', () => r.cc.prompts().length);
  assert.ok(r.cc.prompts()[0].includes('On "A box" in Sketch (free) [written about an earlier version of it]: bigger'), r.cc.prompts()[0]);
  assert.ok(r.cc.prompts()[0].includes('"Size" (free/size) [written about an earlier version of it]: XL'), r.cc.prompts()[0]);
});

test('the session dialog opens only when asked, and the page fits a phone', async (t) => {
  const r = await rig(t, { items: { a: { kind: 'compare', data: { options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } }, t: table, q: choice(), p: plan() } });
  const page = await openPage(t, r, { width: 390, height: 800 });
  assert.equal(await page.locator('iframe').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Session', exact: true }).click();
  assert.match(await page.locator('iframe').getAttribute('src'), /\?focus=sess1&in=surface$/);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await page.locator('iframe').count(), 0);
});

test('a value set by an agent-made component goes out with the next message, as the guide describes', async (t) => {
  const r = await rig(t);
  await r.put({ size: { kind: 'size' } }, { components: { Size: `import { useAddress, useDraft } from '@surface/kit';
export default function Size() { const ref = useAddress(); const [f, set] = useDraft('fields', ref);
  return <><button onClick={() => set({ ref, label: 'Size', value: '3' })}>Three</button><i>{f?.value ?? 'unset'}</i></>; }` } });
  const page = await openPage(t, r);
  await page.getByRole('button', { name: 'Three' }).click();
  await page.getByText('3', { exact: true }).waitFor();
  assert.equal(r.cc.prompts().length, 0, 'setting it sends nothing');
  await page.send();
  await until('the message', () => r.cc.prompts().length === 1);
  assert.match(r.cc.prompts()[0], /Size.*3/s);
});

test('the comment button never covers the content of a named element', async (t) => {
  const r = await rig(t);
  await r.put({ bar: { kind: 'bar' } }, { components: { Bar: `import { Part } from '@surface/kit';
export default () => <Part id="a" label="Hosted"><div className="flex justify-end"><span>12 min</span></div></Part>;` } });
  const page = await openPage(t, r, { width: 390 });
  const content = await page.getByText('12 min').boundingBox();
  const button = await page.getByRole('button', { name: 'Comment on Hosted' }).boundingBox();
  assert.ok(content.x + content.width <= button.x, `content ends at ${content.x + content.width}, button starts at ${button.x}`);
  await r.put(undefined, { components: { Bar: 'export default () => <b>redrawn</b>;' } });
  await page.getByText('redrawn').waitFor(); // a changed component is drawn at once
});

test('with two tabs open no draft is lost and none goes out twice', async (t) => {
  const r = await rig(t, { items: { q: choice(), h: { kind: 'html', data: { html: '<input data-field="size">' } }, p: plan() } });
  const a = await openPage(t, r);
  const b = await a.context().newPage(); b.setDefaultTimeout(5000);
  await b.goto(`${r.url}?s=demo`); await b.locator('[data-dock] footer').waitFor();
  const box = (p) => p.getByLabel('Message to the conductor');
  await box(a).fill('from A');
  await b.getByText('Files').click();
  await a.getByRole('button', { name: 'Comment on Step two' }).click();
  await a.getByLabel('Your comment on Step two').fill('why');
  await b.locator('[data-field=size]').fill('XL');
  for (const p of [a, b]) {
    await until('the drafts of both', async () => (await box(p).inputValue()) === 'from A' && (await p.locator('[data-field=size]').inputValue()) === 'XL'
      && (await p.getByLabel('Your comment on Step two').inputValue().catch(() => '')) === 'why' && (await p.getByLabel('Files').isChecked()));
  }
  await a.reload(); await a.locator('[data-dock] footer').waitFor();
  assert.equal(await box(a).inputValue(), 'from A');
  // Both tabs send while the first message is still on its way.
  let release; const held = new Promise((done) => { release = done; });
  r.cc.hooks.prompt = () => held;
  const send = (p) => p.getByRole('button', { name: 'Send', exact: true }).click();
  await Promise.all([send(a), send(b)]);
  await until('the first to reach cc', () => r.cc.prompts().length); await sleep(150);
  await box(b).fill('typed meanwhile');
  release();
  await until('what was sent to clear', async () => !(await a.getByText('to send').count()) && !(await b.getByText('to send').count()));
  await sleep(100);
  assert.equal(r.cc.prompts().length, 1);
  for (const s of ['from A', 'Files', 'why', 'XL']) assert.ok(r.cc.prompts()[0].includes(s), s);
  for (const p of [a, b]) assert.equal(await box(p).inputValue(), 'typed meanwhile', 'an edit made during the send is kept');
});

test('a plan inside another layout has the full text and the decision, and can be approved', async (t) => {
  const r = await rig(t);
  r.cc.row.mode = 'plan';
  await r.cc.turn(() => r.cc.plan(`The whole reasoning.${block(sent({ p: { kind: 'page', data: { parts: [{ id: 'steps', kind: 'plan', data: plan().data }] } } }))}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('Full plan text').click();
  assert.equal(await page.getByText('The whole reasoning.').isVisible(), true);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByText('You approved this plan.').waitFor();
  assert.deepEqual(r.cc.acts(), ['mode:bypassPermissions', 'prompt']);
});

test('a card says that a file of its content is gone', async (t) => {
  let clock = 1000; const r = await rig(t, { options: { now: () => clock, pollMs: 1e6 } }); const report = r.file('report.json', text('the report')); await r.put({ a: report });
  const page = await openPage(t, r); await page.getByText('the report').waitFor();
  fs.rmSync(report.file.path); await r.app.follower.tick(); clock += 1100; await r.app.follower.tick();
  await page.locator('.item[data-ref=a]').getByText('report.json is gone or cannot be used').waitFor();
  assert.equal(await page.getByText('the report').isVisible(), true);
});

test('a picture whose file is not there yet appears as soon as it is written', async (t) => {
  const r = await rig(t); const late = r.file('late.png', PNG); const { path: file } = late.file;
  fs.rmSync(file);
  const answer = await r.put({ i: { kind: 'image', data: { alt: 'Late', src: late } } });
  assert.match(answer.no_data.join(), /^i \(image\), from .*late\.png$/);
  const page = await openPage(t, r);
  await page.getByText('Waiting for a file to be written.').waitFor();
  fs.writeFileSync(file, PNG);
  assert.equal(await until('the image', () => page.getByAltText('Late').evaluate((i) => i.naturalWidth)), 1);
  assert.deepEqual(page.errors.filter((e) => !e.includes('404')), [], 'it was never drawn without its content'); await settle(); assert.deepEqual((await r.quiet()).problems, []);
});

test('a finished surface shows the last content of a file that has gone, also after a restart', async (t) => {
  const r = await rig(t, { open: false }); const report = r.file('report.json', text('the report')); await r.put({ a: report }, { finished: true });
  fs.rmSync(report.file.path); await r.stop(); await r.boot();
  const page = await openPage(t, r, { wait: false }); await page.getByText('the report').waitFor();
});

// Rule: typed words go out once, also those typed while a send is under way.
test('of what is typed on during a send only the new words stay; a text that was edited stays whole', async (t) => {
  const r = await rig(t, { items: { w: { kind: 'comment', data: { prompt: 'Why?' } }, p: plan(), h: { kind: 'html', data: { html: '<select data-field="n"><option>0</option><option>1</option><option>12</option></select>' } } } }); const page = await openPage(t, r);
  const why = page.getByRole('textbox', { name: 'Why?', exact: true }); const note = page.getByLabel('Your comment on Step two'); const size = page.locator('[data-field=n]');
  await page.box.fill('one'); await why.fill('because'); await size.selectOption('1');
  await page.getByRole('button', { name: 'Comment on Step two' }).click(); await note.fill('risky');
  let release; r.cc.hooks.prompt = () => new Promise((done) => { release = done; });
  await page.send(); await until('it to reach cc', () => release);
  await page.box.pressSequentially(' two'); await why.pressSequentially(' of speed'); await note.fill('not risky'); await size.selectOption('12'); release();
  await until('the sent words to go', async () => (await page.box.inputValue()) === 'two');
  assert.deepEqual([await why.inputValue(), await note.inputValue(), await size.inputValue()], ['of speed', 'not risky', '12']);
  r.cc.hooks.prompt = null; await page.send(); await until('the second', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /^two\n/); assert.match(r.cc.prompts()[1], /: of speed/); assert.doesNotMatch(r.cc.prompts()[1], /one|because/);
});

test('a free-HTML field goes back to what its HTML says once sent, and a refused send leaves it alone', async (t) => {
  const r = await rig(t, { items: { h: { kind: 'html', data: { html: '<input data-field="size" value="M"><input type="checkbox" data-field="ok"><select data-field="c"><option value="r">red</option><option value="b">dark  blue</option></select>' } } } });
  const page = await openPage(t, r);
  const size = page.locator('[data-field=size]');
  await size.fill('XL'); await page.locator('[data-field=ok]').click(); await page.locator('select').selectOption('b');
  r.cc.hooks.prompt = () => 'refuse';
  await page.send(); await page.getByRole('alert').waitFor();
  assert.equal(await size.inputValue(), 'XL');
  r.cc.hooks.prompt = null;
  await page.send(); await page.getByText('Waiting for the next update').waitFor();
  assert.match(r.cc.prompts().at(-1), /"c" \(h\/c\): dark blue/, 'by what the page shows, not by its value');
  await until('the field to reset', async () => (await size.inputValue()) === 'M');
  assert.equal(await page.locator('[data-field=ok]').isChecked(), false);
  assert.equal(await page.locator('select').inputValue(), 'r');
});

// Invariant: a comment button covers no text, no control and no other button, in any layout.
test('no comment button covers anything, in every layout, at both widths, for short and long content', async (t) => {
  const r = await rig(t);
  const words = 'interoperability and reasonably long words that fill the line up to its right edge '.repeat(5);
  const names = []; const all = {};
  for (const [size, w] of [['short', 'Hi'], ['long', words]]) for (const title of [undefined, w]) {
    const t1 = title && { title };
    const md = { text: w }; const ask = { prompt: w, options: [{ id: 'a', label: w }, { id: 'b', label: 'B' }] };
    const rows = { tick: true, columns: [{ id: 'name', label: w.slice(0, 40) }, { id: 'days', label: 'Days' }], rows: [{ id: 'x', name: w, days: 3 }] };
    const options = [{ id: 'a', title: w, summary: w, recommended: true, pros: [w] }, { id: 'b', title: w }];
    const steps = [{ id: 'a', title: w, text: w, verified: true, basis: w }, { id: 'b', title: w }];
    const leaves = [['text', md], ['choice', ask], ['table', rows], ['comment', { prompt: w }], ['html', { html: `<p>${w}</p>` }], ['session-dialog', { label: 'Open' }],
      ['html', { html: `<div style="position:relative;background:#eee;padding:8px">${w}</div>` }, 'relative'], ['html', { html: `<header style="position:sticky;top:0;z-index:10;background:#fde">${w}</header>` }, 'sticky'], ['image', { src: `data:image/png;base64,${PNG.toString('base64')}`, caption: w }], ['diagram', { mermaid: 'graph LR; A-->B', caption: w }]];
    const parts = leaves.map(([kind, data, also = '']) => ({ id: `p-${kind}${also}`, kind, ...t1, data }));
    const layouts = [['idea', { pitch: w, sections: [{ id: 's', title: w, text: w, status: 'open' }], parts }], ['compare', { options, parts }], ['plan', { summary: w, items: steps, parts }], ['page', { parts }]];
    const nested = ['page', { parts: layouts.map(([kind, data]) => ({ id: `n-${kind}`, kind, ...t1, data })) }];
    for (const [kind, data, also = ''] of [...leaves, ...layouts, nested]) {
      const name = `${size}-${title ? 'titled' : 'untitled'}-${kind}${also}${data === nested[1] ? '-nested' : ''}`;
      names.push(name); all[name] = { kind, ...t1, data };
    }
  }
  await r.put(all);
  for (const width of [1280, 390]) {
    const page = await openPage(t, r, { width });
    await until('everything to be drawn', async () => await page.locator('.diagram svg').count() === 4 * 9 && !(await page.getByText('Loading…').count()), 15000);
    const { bad, buttons } = await page.evaluate(() => {
      // What a scrolling box or the item cuts off is not on screen.
      const seen = (el, q) => { let { left, right, top, bottom } = q; for (let p = el; p && p.tagName !== 'MAIN'; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { const c = p.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); } return { left, right, top, bottom }; };
      const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      const bad = []; let buttons = 0;
      for (const item of document.querySelectorAll('.item')) {
        const bs = [...item.querySelectorAll('.comment-btn')]; const rects = bs.map((b) => b.getBoundingClientRect());
        buttons += bs.length;
        const report = (what, el, q) => rects.forEach((b, i) => { if (bs[i] !== el && hit(b, q)) bad.push(`${item.dataset.ref}: ${bs[i].parentElement.dataset.ref ?? 'row'} covers ${what}`); });
        const roots = [item, ...[...item.querySelectorAll('*')].map((e) => e.shadowRoot).filter(Boolean)];
        for (const root of roots) for (const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); walk.nextNode();) {
          const n = walk.currentNode; const el = n.parentElement;
          if (!n.data.trim() || el.closest('.comment-btn, style')) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          for (const q of range.getClientRects()) report(`text "${n.data.slice(0, 15)}"`, null, seen(el, q));
        }
        for (const c of item.querySelectorAll('button, input, textarea, img')) report(c.className || c.tagName, c, seen(c.parentElement, c.getBoundingClientRect()));
        const box = item.getBoundingClientRect();
        rects.forEach((b, i) => { if (!bs[i].closest('.overflow-x-auto') && (b.right > box.right || b.left < box.left || b.top < box.top || b.bottom > box.bottom)) bad.push(`${item.dataset.ref}: a button is outside its item`); if (b.width < 30 || b.height < 35) bad.push(`${item.dataset.ref}: a button is small`); });
      }
      return { bad: [...new Set(bad)], buttons };
    });
    assert.ok(buttons > names.length, 'the buttons are there');
    assert.deepEqual(bad, [], `${width} px: ${bad.length}`);
  }
});

// Invariant: a tap on a comment button reaches it, whatever a part holds, and the page's own layers stay above it.
test('positioned free HTML takes no tap from a comment button, and the page\'s own layers cover the buttons', async (t) => {
  const free = (style) => ({ kind: 'html', data: { html: `<div style="${style};background:#eee;padding:8px">A banner</div>` } });
  const r = await rig(t, { items: { a: free('position:relative'), b: free('position:sticky;top:0;z-index:10'), c: { kind: 'page', data: { parts: [{ id: 'x', ...free('position:relative;z-index:99') }] } }, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`t${i}`, text('Filler')])) } });
  for (const width of [1280, 390]) {
    const page = await openPage(t, r, { width });
    await page.getByText('A banner').nth(2).waitFor();
    const missed = await page.evaluate(() => [...document.querySelectorAll('.comment-btn')].flatMap((b) => {
      b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect();
      return [[0.5, 0.5], [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]].filter(([x, y]) => document.elementFromPoint(q.left + q.width * x, q.top + q.height * y) !== b).map(() => b.parentElement.dataset.ref);
    }));
    assert.deepEqual(missed, [], `${width} px`);
    // The box that point mode opens and the session panel, laid over the buttons.
    await page.getByRole('button', { name: 'Point' }).click();
    await page.getByText('Filler').last().click();
    await page.getByRole('button', { name: 'Session', exact: true }).click();
    for (const layer of ['.pointed', '.dialog']) {
      const over = await page.evaluate((sel) => {
        const box = document.querySelector(sel); box.style.cssText = 'inset: 0; width: 100%; height: 100%; transform: none;';
        const wrong = [...document.querySelectorAll('.comment-btn')].filter((b) => { const q = b.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return e && b.contains(e); }).length;
        return wrong;
      }, layer);
      assert.equal(over, 0, `${layer} at ${width} px`);
    }
    const bars = await page.evaluate(() => { document.querySelectorAll('.pointed, .dialog').forEach((e) => { e.style.display = 'none'; }); const m = document.querySelector('main'); let wrong = 0; for (let y = 0; y <= m.scrollHeight; y += 7) { m.scrollTop = y; for (const b of document.querySelectorAll('.comment-btn')) { const q = b.getBoundingClientRect(); for (const s of ['[data-dock] header', '[data-dock] footer']) { const c = document.querySelector(s).getBoundingClientRect(); const py = Math.max(q.top, c.top) + 2; if (py < Math.min(q.bottom, c.bottom) - 2 && b.contains(document.elementFromPoint(q.left + q.width / 2, py))) wrong++; } } } return wrong; });
    assert.equal(bars, 0, `the bars at ${width} px`);
  }
});

test('the comment button of a question stands above its options and the box for another answer, and covers neither', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  for (const width of [1100, 390]) {
    const item = (await openPage(t, r, { width })).locator('.part[data-ref="q"]'); const place = (l) => l.evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return { top, bottom }; });
    const button = await place(item.locator('.comment-btn'));
    for (const control of [...await item.locator('.option').all(), item.getByPlaceholder('Something else…')]) assert.ok((await place(control)).top >= button.bottom);
  }
});

test('the list of what is to be sent names a question and what was picked, at both widths', async (t) => {
  const r = await rig(t, { items: { q: choice() } });
  for (const width of [1100, 390]) {
    const page = await openPage(t, r, { width });
    await page.locator('.part[data-ref="q"]').getByText('Files').click();
    await page.getByRole('button', { name: '1 to send' }).click();
    await page.getByText('Which store?: Files').waitFor();
  }
});

test('small things: the title of the list, a confirmation of Save, focus in a comment that was opened, a word with a dash, a long refusal on a phone, and a plan whose text alone changed', async (t) => {
  const long = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, name: `USB-C ${i} ${'and a rather long name '.repeat(6)}`, note: 'USB-C' })); const table = (rows) => ({ kind: 'table', data: { tick: true, columns: [{ id: 'name', label: 'Name' }, { id: 'note', label: 'Note' }], rows } });
  const r = await rig(t, { offers: true, items: { t: table(long) } }); const present = (words) => r.cc.turn(() => r.cc.plan(`${words}${block(sent({ p: plan() }))}`));
  await present('First.'); await settle(); await present('Second.'); await settle(); await r.put(undefined, { components: { Note: 'export default () => <p>a note</p>;' } }); await r.tool('propose_save', { type: 'component', name: 'Note', description: 'A note', example: {} });
  const page = await openPage(t, r, { width: 390 });
  await page.getByText('its full text changed').waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').getByText('Saved “Note” for all projects.').waitFor();
  assert.equal(await page.locator('td', { hasText: /^USB-C$/ }).first().evaluate((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getClientRects().length; }), 1);
  await page.getByRole('button', { name: /^Comment on USB-C 0/ }).click(); await page.keyboard.type('here'); assert.equal(await page.getByLabel(/^Your comment on USB-C 0/).inputValue(), 'here');
  for (const b of await page.getByRole('checkbox').all()) await b.click();
  await r.put({ t: table([]) }); await page.locator('tbody tr').first().waitFor({ state: 'detached' }); await page.send(); const alert = page.getByRole('alert'); await alert.waitFor(); assert.ok((await alert.boundingBox()).height <= 800 * 0.31);
  await page.getByRole('button', { name: 'All surfaces' }).click(); await page.getByRole('heading', { name: 'Code Surface' }).waitFor(); assert.equal(await page.title(), 'Code Surface');
});

test('a choice without a title is headed "Question" and keeps its name for comments; one with a title is headed by it', async (t) => {
  const r = await rig(t, { items: { bare: choice(), named: { ...choice(), title: 'Storage' } } });
  const page = await openPage(t, r);
  await page.locator('.item[data-ref=bare]').getByRole('heading', { name: 'Question' }).waitFor();
  await page.locator('.item[data-ref=named]').getByRole('heading', { name: 'Storage' }).waitFor();
  await page.getByRole('button', { name: 'Comment on bare', exact: true }).waitFor();
});
