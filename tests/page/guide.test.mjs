// Rule: the skill, the kinds' own examples and the templates are all that a conductor reads, so every example in them
// works exactly as written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { componentOf } from '../../shared/names.js';
import { NO_ASK } from '../../src/ask.js';
import { resolve } from '../../src/layout.js';
import { rig, sent, settle, until } from '../rig.mjs';
import { openPage, rig as withBars } from './browser.mjs';

const root = new URL('../../', import.meta.url);
const guide = fs.readFileSync(new URL('conventions/use-a-surface.md', root), 'utf8');
const tsx = [...guide.matchAll(/^```tsx\n([\s\S]*?)^```/gm)].map((m) => m[1]);
const { abouts } = JSON.parse(fs.readFileSync(new URL('frontend/dist-node/about.json', root), 'utf8'));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** What comes with the plugin as source, and draws a kind. */
const shipped = fs.readdirSync(new URL('library/components/', root)).filter((n) => JSON.parse(fs.readFileSync(new URL(`library/components/${n}/component.json`, root), 'utf8')).example);
const BROKEN = "This part doesn't work";
/** Every text in an item, apart from ids, words with a fixed meaning and addresses. Markdown marks and HTML tags are left out. */
function textsOf(v, key = '') {
  if (Array.isArray(v)) return v.flatMap((x) => textsOf(x, key));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => textsOf(x, k));
  if (['id', 'kind', 'status', 'src', 'session'].includes(key) || typeof v === 'boolean') return [];
  if (key === 'mermaid') return [...new Set(v.replace(/^\s*(graph|flowchart)\s+\w+/, '').match(/[A-Za-z]+/g))];
  return String(v).replace(/<[^>]*>/g, '\n').split('\n').map((s) => s.replace(/[*`]/g, '').trim()).filter(Boolean);
}
/** The titles and labels in it. */
const namesOf = (v) => (Array.isArray(v) ? v.flatMap(namesOf) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (['title', 'label'].includes(k) ? textsOf(x, k) : namesOf(x))) : []);
/** Which of an item's texts its card does not show, in words or as the name of a control or picture. */
const absent = async (page, name, item, texts = textsOf) => {
  const shown = await page.locator(`.item[data-ref="${name}"]`).evaluate((e) => [e, ...[...e.querySelectorAll('*')].map((x) => x.shadowRoot).filter(Boolean)].flatMap((e) => [e.textContent, ...[...e.querySelectorAll('*')].flatMap((x) => [x.getAttribute('placeholder'), x.getAttribute('alt')])]).filter(Boolean).join('\n').replace(/\s+/g, ' '));
  return texts(item).filter((s) => !shown.includes(s.replace(/\s+/g, ' ')));
};
/** What a layout shows of its data, by item name. */
const itemsOf = (layout, context) => Object.fromEntries(Object.entries(layout).map(([n, node]) => [n, resolve(n, node, { context, sources: {} }).item]));
const allDrawn = (page, n) => until('every item to be drawn', async () => await page.locator('.item').count() === n && !(await page.getByText('Loading…').count()), 20000);

test('the example that search_library gives of every kind draws as it is', async (t) => {
  const r = await rig(t);
  const kinds = [];
  for (const { type, name } of (await r.tool('search_library', {})).matches) if (type === 'component' && (await r.tool('search_library', { name })).matches[0].format) kinds.push(name); // the others only give parts
  assert.equal(kinds.length, Object.keys(abouts).length + shipped.length);
  const items = {};
  for (const kind of kinds) {
    const [m] = (await r.tool('search_library', { name: kind })).matches;
    assert.ok(m.description, kind);
    items[kind] = { kind, data: JSON.parse(m.format) };
  }
  if (!/^(data|https?):/.test(items.image.data.src)) items.image.data.src = PNG;
  assert.deepEqual((await r.put(items)).problems, []);
  const page = await openPage(t, r);
  await allDrawn(page, kinds.length);
  assert.equal(await page.getByText(BROKEN).count(), 0);
  assert.equal(await page.locator('.item').count(), kinds.length);
  assert.deepEqual((await r.quiet()).problems, []);
  // One that comes as source may show a part of its data only on demand.
  for (const kind of kinds) assert.deepEqual(await absent(page, kind, items[kind], shipped.includes(componentOf(kind)) ? namesOf : textsOf), [], `${kind} shows its text`);
});

for (const name of fs.readdirSync(new URL('library/templates/', root))) test(`the template ${name} is put up by its name, waits, and draws its example once that is set`, async (t) => {
  const r = await rig(t);
  const { layout, context } = JSON.parse(fs.readFileSync(new URL(`library/templates/${name}/template.json`, root), 'utf8'));
  assert.ok((await r.put(undefined, { template: name })).guide.includes('Done when'));
  assert.deepEqual([r.view().order, Object.keys(r.app.store.meta('demo').components)], [Object.keys(layout), ['Ask']]);
  const page = await openPage(t, r);
  const bound = Object.entries(layout).filter(([, node]) => node.bind && node.kind !== 'ask');
  for (const [n, node] of bound) for (const s of [node.title, 'Waiting for content.']) await page.locator(`.item[data-ref="${n}"]`).getByText(s).first().waitFor();
  assert.deepEqual((await r.put(undefined, { set: context })).no_data, []);
  const items = itemsOf(layout, { ...context, ...NO_ASK });
  await allDrawn(page, Object.keys(layout).length);
  await until('nothing to be waiting', async () => !(await page.getByText('Waiting for content.').count()));
  assert.equal(await page.getByText(BROKEN).count(), 0);
  assert.equal(await page.locator('.item[data-ref=question]').innerText(), '', 'before the first question it shows nothing');
  for (const n of Object.keys(layout)) assert.deepEqual(await absent(page, n, items[n]), [], `${n} shows all its text`);
});

test('the skill\'s plan block can be approved', async (t) => {
  const r = await withBars(t);
  const block = /````markdown\n([\s\S]*?)````/.exec(guide)[1].replace(/^ {2}/gm, '');
  await r.cc.turn(() => r.cc.plan(`# Plan\n\n${block}`)); await settle();
  const page = await openPage(t, r);
  await page.getByText('Add the schema').first().waitFor();
  const { layout, set } = JSON.parse(/```surface\n([\s\S]*?)```/.exec(block)[1]);
  for (const [n, item] of Object.entries(itemsOf(layout, set))) assert.deepEqual(await absent(page, n, item), [], 'the plan shows all its text');
  await page.getByRole('button', { name: 'Approve' }).click();
  await until('the approval', () => r.cc.prompts().some((p) => p.startsWith('I approve')));
});

test('the skill\'s components work: one as a kind of its own, one that sends a press at once, one with a library from the web', async (t) => {
  assert.equal(tsx.length, 3);
  const r = await withBars(t);
  await r.put(undefined, { components: { Stops: tsx[0], Verdict: tsx[1], Load: tsx[2] } });
  const v = await r.put({ verdict: { kind: 'verdict', data: { question: 'Go on?' } }, stops: { kind: 'stops', title: 'Line 1', data: { stops: [{ id: 'a', name: 'Harbour', text: 'Two **minutes**.' }] } }, load: { kind: 'load', data: { points: [[1, 2], [3, 4]] } } });
  assert.deepEqual(v.problems, []);
  assert.ok((await r.tool('propose_save', { type: 'component', name: 'stops', description: 'Stops along a line' })).proposal, 'its own example is enough to offer it');
  await r.post('dismiss', { id: r.view().proposals[0].id });
  assert.match((await r.tool('update_surface', sent({ x: { kind: 'stops', data: {} } }))).error, /"stops" must be a list/);
  // The library is a stand-in with the calls the example makes; the web is not asked.
  const lib = 'export default class { constructor(o, data, box) { this.el = document.createElement("p"); this.el.textContent = "chart of " + data[1].join(); this.el.dataset.colors = JSON.stringify([o.axes[0].stroke, o.axes[1].grid.stroke, o.series[1].stroke]); box.append(this.el); } destroy() { this.el.remove(); } }';
  const page = await openPage(t, r, { init: (p) => p.route(/^https:/, (route) => route.fulfill({ body: route.request().url().endsWith('.css') ? '' : lib, contentType: route.request().url().endsWith('.css') ? 'text/css' : 'text/javascript', headers: { 'access-control-allow-origin': '*' } })) });
  await page.getByText('chart of 3,4').waitFor();
  // Its colours come from the theme, and change with it.
  const colors = () => page.getByText('chart of 3,4').getAttribute('data-colors'); const theme = () => page.evaluate(() => { const c = getComputedStyle(document.documentElement); return JSON.stringify(['--foreground', '--border', '--primary'].map((v) => c.getPropertyValue(v).trim())); });
  const light = await colors(); assert.equal(light, await theme());
  await page.evaluate(() => document.documentElement.classList.toggle('dark'));
  await until('the other colours', async () => await colors() !== light); assert.equal(await colors(), await theme());
  for (const [n, d] of Object.entries({ stops: { stops: [{ name: 'Harbour', text: 'Two **minutes**.' }] } })) assert.deepEqual(await absent(page, n, d), []);
  await page.getByRole('heading', { name: 'Line 1' }).waitFor(); await page.getByRole('button', { name: 'Comment on Line 1' }).waitFor();
  await page.getByLabel('Remark on Harbour').fill('windy');
  await page.getByRole('button', { name: 'Hide' }).click();
  assert.equal(await page.getByText('Harbour').count(), 0);
  await page.getByRole('button', { name: 'Show' }).click();
  assert.equal(await page.getByLabel('Remark on Harbour').inputValue(), 'windy');
  await page.getByRole('button', { name: 'Comment on Harbour' }).click();
  await page.getByLabel('Your comment on Harbour').fill('too far');
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await until('the answer', () => r.cc.prompts().length);
  assert.deepEqual(r.cc.prompts(), ['"Go on?" (verdict): Yes'], 'the press goes at once and alone');
  await until('its buttons to be off', () => page.getByRole('button', { name: 'No', exact: true }).isDisabled());
  await page.send();
  await until('the message', () => r.cc.prompts().length === 2);
  assert.match(r.cc.prompts()[1], /windy/); assert.match(r.cc.prompts()[1], /too far/); assert.doesNotMatch(r.cc.prompts()[1], /Go on/);
});

test('the guide of agent-timeline works as written: its files, its update with an event of the script, its types and one more agent later', async (t) => {
  const r = await rig(t); const { description } = (await r.tool('search_library', { name: 'agent-timeline' })).matches[0];
  const at = /`([^`]*guide\.md)`/.exec(description)[1]; const words = fs.readFileSync(at, 'utf8'); const feeds = path.join(r.dir, 'feeds'); fs.mkdirSync(feeds);
  const real = (s) => s.replaceAll('<directory>', feeds).replaceAll('<path of post.mjs>', path.join(path.dirname(at), 'post.mjs'));
  const run = (line) => execFileSync('sh', ['-c', real(line)]);
  run(/^ *node "<path of post\.mjs>".* conductor note .*$/m.exec(words)[0]);
  const update = JSON.parse(real(/```json\n(\{ "layout"[\s\S]*?)```/.exec(words)[1]));
  const v = await r.put(undefined, update); assert.deepEqual(v.problems, []); assert.equal(v.no_data.length, 1); assert.match(v.no_data[0], /reports\/docs/);
  const page = await openPage(t, r); assert.deepEqual(r.view().order, ['top', 'timeline', 'agents', 'bar']);
  for (const name of ['Send', 'Finish', 'All surfaces']) await page.getByRole('button', { name, exact: true }).waitFor(); // the user can comment, finish and go back
  const line = (name) => page.locator('.item[data-ref=timeline]').getByRole('group', { name }); const card = (id) => page.locator(`[data-ref="agents/${id}"]`);
  await line('conductor').getByRole('button', { name: /Two agents start on the docs/ }).waitFor(); await card('docs').getByText('Waiting', { exact: true }).waitFor();
  // What the brief tells an agent.
  const brief = /```markdown\n([\s\S]*?)```/.exec(words)[1]; const command = /^ *node .*$/m.exec(brief)[0];
  for (const type of [...brief.matchAll(/^- `(\w+)`:/gm)].map((m) => m[1])) run(command.replace('<type>', type).replace('<text>', `It says ${type}.`));
  fs.writeFileSync(path.join(feeds, 'docs.json'), /^ *(\{"status".*)$/m.exec(brief)[1]);
  assert.deepEqual(await until('all five', async () => { const all = await line('Docs agent').getByRole('button').evaluateAll((l) => l.map((b) => /, (\w+): /.exec(b.ariaLabel)[1])); return all.length === 5 && all; }), ['Started', 'Note', 'Finding', 'Problem', 'Done']);
  await card('docs').getByText('one sentence').waitFor();
  fs.appendFileSync(path.join(feeds, 'feed.jsonl'), /^\{"at".*$/m.exec(words)[0] + '\n'); await line('Docs agent').getByRole('button', { name: /The commands are checked/ }).waitFor();
  // One more agent.
  const more = await r.put(undefined, { set: { 'roster/code': { id: 'code', name: 'Code agent' } }, sources: { 'reports/code': { file: { path: path.join(feeds, 'code.json') } } } }); assert.deepEqual(more.problems, []);
  run(command.replace(' docs ', ' code ').replace('<type>', 'start').replace('<text>', 'Here too.')); await line('Code agent').getByRole('button', { name: /Here too/ }).waitFor(); await card('code').getByText('Working', { exact: true }).waitFor();
  await r.put(undefined, { set: { 'roster/docs/session': 'worker-7' } }); await card('docs').getByRole('button', { name: 'Open session' }).waitFor(); assert.deepEqual((await r.quiet()).problems, []);
});
