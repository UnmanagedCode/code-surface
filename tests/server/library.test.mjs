// Rule: only the user's Save on exactly the proposal that is shown writes to the library; a name is looked up in the
// project, then for all projects, then among the built-in ones; and a surface keeps working when a library entry goes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { choice, rig, sent, settle, text, until } from '../rig.mjs';
import { createLibrary } from '../../src/library.js';

const GAUGE = (word = 'at') => `import { Part } from '@surface/kit';
export const about = { description: 'One number on a scale.', example: { value: 3 } };
export const check = (d) => (typeof d.value === 'number' ? null : '"value" must be a number.');
export default function Gauge({ data }) { return <Part id="now"><b>${word} {data.value}</b></Part>; }`;
const DIAL = `import Gauge from '@surface/components/Gauge';\nexport const about = { description: 'Two gauges.', example: { a: 1, b: 2 } };\nexport default function Dial({ data }) { return <><Gauge data={{ value: data.a }} /><Gauge data={{ value: data.b }} /></>; }`;
const files = (r) => { const d = path.join(r.data, 'library'); return fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort() : []; };
const projects = (r) => { r.cc.hooks.http = (req) => (/^\/api\/projects\/(red|blue)\/location$/.test(req.url) ? { body: { system: 'local', path: r.dir } } : null); };
const offer = async (r, a) => { const v = await r.tool('propose_save', { type: 'component', name: 'Gauge', description: 'A number on a scale', ...a }); assert.ok(v.proposal, v.error); return r.view().proposals.find((p) => p.id === v.proposal); };
/** Items as what a template lays out, and its data. */
const example = (items) => { const { layout, set: context } = sent(items); return { layout, context }; };
const save = (r, p, hash = p.hash) => r.post('save', { id: p.id, hash });
/** A surface of another session on the same store. */
const elsewhere = async (r, args, n = 2) => {
  const sessionId = `sess${n}`;
  if (!r.cc.others.some((o) => o.sessionId === sessionId)) r.cc.others.push({ ...r.cc.row, id: `inst-${n}`, sessionId });
  return r.tool('update_surface', { surface: `other-${n}`, title: 'Other', ...args }, { sessionId });
};

test('a component is saved only by Save on the shown version, with what it uses, and is copied into the surface that uses it', async (t) => {
  const r = await rig(t);
  await r.put({ d: { kind: 'dial', data: { a: 5, b: 6 } } }, { components: { Gauge: GAUGE(), Dial: DIAL } });
  const p = await offer(r, { name: 'Dial', description: 'Two numbers next to each other' });
  assert.deepEqual(files(r), [], 'an offer writes nothing');
  assert.deepEqual([(await r.quiet()).library, r.cc.prompts()], [[], []]);
  assert.equal((await save(r, p, 'other')).code, 'STALE');
  const newer = await offer(r, { name: 'Dial', description: 'Better words' });
  assert.equal((await save(r, p)).code, 'STALE');
  assert.deepEqual([r.view().proposals.length, files(r)], [1, []], 'a newer offer of the same name takes its place');
  assert.equal((await save(r, newer)).status, 200);
  assert.deepEqual(files(r), ['all/components/Dial/1/Dial.tsx', 'all/components/Dial/1/Gauge.tsx', 'all/components/Dial/1/entry.json']);
  assert.match((await r.quiet()).library.join(), /user saved the component Dial for all projects/);
  assert.deepEqual([(await r.quiet()).library, r.cc.prompts(), r.view().proposals], [[], [], []], 'told once, and never as a message');
  assert.equal((await save(r, newer)).code, 'STALE');

  const v = await elsewhere(r, sent({ d: { kind: 'dial', data: { a: 1, b: 2 } } }));
  assert.deepEqual(v.problems, []);
  assert.deepEqual(Object.keys(r.app.store.meta('other-2').components).sort(), ['Dial', 'Gauge']);
  fs.rmSync(path.join(r.data, 'library'), { recursive: true });
  await r.stop(); await r.boot();
  assert.match((await r.tool('read_surface', { components: ['Dial'] }, { sessionId: 'sess2' })).full.components.Dial, /Two gauges/);
  assert.equal((await elsewhere(r, sent({ d: { kind: 'dial', data: { a: 3, b: 4 } } }))).error, undefined);
});

// Rule: what a component uses is what it imports.
test('a field called "kind" in a component brings nothing from the library; an import does', async (t) => {
  const r = await rig(t);
  await r.put(undefined, { components: { Gauge: GAUGE() } }); await save(r, await offer(r));
  const bring = async (n, source) => { const v = await elsewhere(r, { ...sent({ l: { kind: 'local', data: {} } }), components: { Local: source } }, n); assert.equal(v.error, undefined); return Object.keys(r.app.store.meta(`other-${n}`).components).sort(); };
  assert.deepEqual(await bring(2, `// @surface/components/Gauge\nconst x = { kind: 'gauge' };\nexport default () => <p>{x.kind}</p>;`), ['Local']);
  assert.deepEqual(await bring(3, `import Gauge from '@surface/components/Gauge';\nexport default () => <Gauge data={{ value: 1 }} />;`), ['Gauge', 'Local']);
});

test('"Not now" saves nothing and is told', async (t) => {
  const r = await rig(t);
  await r.put(undefined, { components: { Gauge: GAUGE() } });
  const p = await offer(r); await r.post('dismiss', { id: p.id });
  assert.deepEqual([files(r), r.view().proposals], [[], []]);
  assert.match((await r.quiet()).library.join(), /did not want to save the component Gauge/);
});

test('saving again adds a version and keeps the old one', async (t) => {
  const r = await rig(t);
  for (const word of ['old', 'new']) { await r.put(undefined, { components: { Gauge: GAUGE(word) } }); await save(r, await offer(r)); }
  assert.ok(files(r).includes('all/components/Gauge/1/Gauge.tsx') && files(r).includes('all/components/Gauge/2/Gauge.tsx'));
  assert.match((await r.tool('search_library', { name: 'gauge', source: true })).matches[0].source, /<b>new/);
});

test('the project\'s own entry comes first, then the one for all projects, then the built-in one', async (t) => {
  const r = await rig(t); projects(r);
  const template = (word, project) => r.tool('propose_save', { type: 'template', name: 'review-a-plan', description: `${word} review`, guide: word, ...example({ a: text(word) }), ...(project ? { project } : {}) });
  const guide = async (project) => { const m = (await r.tool('search_library', { name: 'review-a-plan', ...(project ? { project } : {}) })).matches[0]; return [m.scope, m.guide]; };
  assert.equal((await guide('red'))[0], 'built-in');
  await template('mine'); await save(r, r.view().proposals[0]);
  await template('the red', 'red'); await save(r, r.view().proposals[0]);
  assert.deepEqual([await guide('red'), await guide('blue'), await guide()], [['project', 'the red'], ['all', 'mine'], ['all', 'mine']]);
  await r.put(undefined, { components: { Gauge: GAUGE('all') } }); await save(r, await offer(r));
  await r.put(undefined, { components: { Gauge: GAUGE('red') } }); await save(r, await offer(r, { project: 'red' }));
  const source = async (n, args) => { await elsewhere(r, { ...sent({ g: { kind: 'gauge', data: { value: 1 } } }), ...args }, n); return (await r.tool('read_surface', { components: ['Gauge'] }, { sessionId: `sess${n}` })).full.components.Gauge; };
  assert.match(await source(2, { project: 'red' }), /<b>red/);
  assert.match(await source(3, { project: 'blue' }), /<b>all/);
  for (const project of ['nope', '..', '../x']) assert.equal((await r.tool('propose_save', { type: 'component', name: 'Gauge', description: 'x', project })).code, 'INVALID');
});

test('an offer is refused when its example does not draw, or something it needs is missing', async (t) => {
  const r = await rig(t);
  await r.put(undefined, { components: { Gauge: GAUGE(), Bare: 'export default () => <i>x</i>;' } });
  const why = async (a) => (await r.tool('propose_save', { description: 'x', ...a })).error;
  assert.match(await why({ type: 'component', name: 'Gauge', example: { value: 'three' } }), /"value" must be a number/);
  assert.match(await why({ type: 'component', name: 'Bare' }), /Give example data/);
  assert.match(await why({ type: 'component', name: 'Nope' }), /no component "Nope"/);
  assert.match(await why({ type: 'component', name: 'Gauge', description: ' ' }), /what it is for/);
  assert.match(await why({ type: 'template', name: 'x', ...example({ a: text('a') }) }), /needs a guide/);
  assert.match(await why({ type: 'template', name: 'x', guide: 'g', ...example({ a: { kind: 'nonsense' } }) }), /"nonsense"/);
  assert.deepEqual([r.view().proposals, files(r)], [[], []]);
});

test('a template saved from a surface has its layout in order, without the offer and with the call\'s changes on top, and none of its data or files', async (t) => {
  const r = await rig(t);
  const rows = r.file('secret-rows.json', [{ id: 'a', n: 'SECRET row' }]);
  await r.put({ top: { kind: 'top-strip' }, offers: { kind: 'save-offer' }, what: { kind: 'text', title: 'About SECRET', data: { text: 'SECRET words' } }, gone: text('SECRET gone'), rows: { kind: 'table', data: { columns: [{ id: 'n', label: 'N' }], rows } } });
  const v = await r.tool('propose_save', { type: 'template', name: 'listed', description: 'A list', guide: 'Ask.', layout: { gone: null, what: { kind: 'text', title: 'What', bind: 'what' }, extra: { kind: 'text', bind: 'extra' } },
    context: { what: { text: 'made up' }, rows: { columns: [{ id: 'n', label: 'N' }], rows: [{ id: 'z', n: 'made up row' }] }, extra: { text: 'more' } } });
  assert.ok(v.proposal, v.error);
  await save(r, r.view().proposals[0]);
  const entry = fs.readFileSync(path.join(r.data, 'library/all/templates/listed/1/entry.json'), 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(entry).layout), ['top', 'what', 'rows', 'extra']);
  for (const s of ['SECRET', rows.file.path]) assert.ok(!entry.includes(s), s);
});

// Rule: a template is saved only with an example that has all that the layout shows, shows all of it, and draws.
test('an example of a template that lacks something, has something over or does not draw is refused', async (t) => {
  const r = await rig(t, { items: { a: text('the job') } });
  const why = async (a) => (await r.tool('propose_save', { type: 'template', name: 'x', description: 'x', guide: 'g', ...a })).error;
  assert.match(await why({}), /a: The example has nothing at "a"\. Give "context" some: what this surface holds is not saved\./);
  assert.match(await why({ context: { a: { text: 'x' }, zz: 'x' } }), /zz: Nothing in the layout shows this\./);
  assert.match(await why({ context: { a: { text: 5 } } }), /"text" must be/);
  assert.match(await why({ layout: { a: null } }), /there is no item to save/);
  assert.deepEqual([r.view().proposals, files(r)], [[], []]);
});

test('searching finds templates and kinds by what they are for, and in full by name', async (t) => {
  const r = await rig(t);
  const names = async (a) => (await r.tool('search_library', a)).matches.map((m) => `${m.type} ${m.name}`);
  assert.equal((await names({ query: 'a rough idea to work out' }))[0], 'template shape-an-idea');
  assert.equal((await names({ query: 'choose between alternatives' }))[0], 'template compare-options');
  assert.ok((await names({})).includes('component choice'));
  const [m] = (await r.tool('search_library', { name: 'table' })).matches;
  assert.ok(JSON.parse(m.format).rows.length && m.scope === 'built-in');
  assert.equal((await r.tool('search_library', { name: 'nope' })).code, 'INVALID');
});

test('a surface keeps the name of the template that it was started from, and an unknown name is refused', async (t) => {
  const r = await rig(t);
  await elsewhere(r, { template: 'shape-an-idea' });
  assert.equal((await r.tool('read_surface', {}, { sessionId: 'sess2' })).template, 'shape-an-idea');
  const v = await elsewhere(r, { template: 'nope' }, 3);
  assert.deepEqual([v.code, v.error], ['INVALID', 'There is no template "nope". search_library lists those there are.']);
  assert.equal(r.app.store.exists('other-3'), false);
});

// Rule: what a component can import is found in the library, with its source: one entry per file of `@surface/ui`, and the kit.
test('every file of @surface/ui is listed once, and found by its name and by the names it exports', async (t) => {
  const r = await rig(t);
  const files = fs.readdirSync(new URL('../../frontend/src/components/ui', import.meta.url)).map((f) => f.replace('.tsx', ''));
  const { matches } = await r.tool('search_library', {});
  assert.deepEqual(matches.filter((m) => m.type === 'ui').map((m) => m.name).sort(), files.sort());
  for (const name of ['select', 'Select', 'SelectItem']) {
    const found = (await r.tool('search_library', { name })).matches;
    assert.deepEqual(found.map((m) => `${m.type} ${m.name}`), ['ui select'], name);
    assert.match(found[0].source, /function SelectItem/);
  }
  assert.match((await r.tool('search_library', { name: 'select' }, { format: 'text' })).text, /^ui select \(built-in\): Select, .*\nImport from '@surface\/ui'\. Source:\nimport/);
  for (const name of ['kit', 'Part', 'useDraft']) assert.match((await r.tool('search_library', { name }, { format: 'text' })).text, /^kit kit \(built-in\): .*\nImport from '@surface\/kit'\. Source:\n[^]*export function useDraft/, name);
  assert.equal(matches.filter((m) => m.type === 'kit').length, 1);
});

// Rule: a kind is cheap to look up, since an agent does that before its first use; the source is there for one that changes it.
test('a kind is looked up without its source, and with it when asked; what draws no kind always gives it', async (t) => {
  const r = await rig(t); const find = async (name, source) => (await r.tool('search_library', { name, source })).matches[0];
  const [short, full] = [await find('board'), await find('board', true)];
  assert.ok(short.format && !short.source); assert.ok(full.format === short.format && full.source.includes('export default'));
  assert.doesNotMatch((await r.tool('search_library', { name: 'board' }, { format: 'text' })).text, /export default/);
  for (const name of ['dialog', 'kit', 'button']) assert.ok((await find(name)).source, name);
});

// Pins: the agent hears at once when the user cannot see what it offers.
test('a proposal that nothing on the surface shows says so', async (t) => {
  const r = await rig(t); await r.put(undefined, { components: { Gauge: GAUGE() } });
  const offer = { type: 'component', name: 'Gauge', description: 'A gauge' }; const unseen = async () => (await r.tool('propose_save', offer)).problems;
  assert.equal((await unseen()).length, 1);
  assert.match((await r.tool('propose_save', offer, { format: 'text' })).text, /does not see it: .*save-offer/);
  for (const offers of [{ kind: 'save-offer' }, { kind: 'page', data: { parts: [{ id: 'in', kind: 'save-offer' }] } }]) {
    await r.put({ offers }); assert.equal(await unseen(), undefined, offers.kind);
  }
  await r.put({ offers: { kind: 'own-offer' } }, { components: { OwnOffer: "import SaveOffer from '@surface/components/SaveOffer';\nexport default () => <SaveOffer />;" } }); assert.equal(await unseen(), undefined, 'in a component of its own');
});

// Rule: an agent can start from the bar and the strip; the other kinds are shown without a source it could not use.
test('the source of message-bar and top-strip is shown and imports only what a component may; the templates hold both', async (t) => {
  const r = await rig(t); const find = async (name) => (await r.tool('search_library', { name, source: true })).matches[0];
  for (const name of ['message-bar', 'top-strip']) {
    const m = await find(name); assert.deepEqual([m.type, m.format], ['component', '{}']);
    assert.deepEqual([...new Set([...m.source.matchAll(/from '([^']+)'/g)].map((x) => x[1]))].filter((s) => !['react', '@surface/kit', '@surface/ui'].includes(s)), [], name);
    assert.match((await r.tool('search_library', { name, source: true }, { format: 'text' })).text, /Give it data like this, with \{"kind": "[\w-]+", "bind": "<path>"\}:\n[^]*\nSource:\nimport /);
  }
  for (const name of ['text', 'save-offer', 'choice']) assert.equal((await find(name)).source, '', name);
  for (const name of ['compare-options', 'review-a-plan', 'shape-an-idea']) {
    const nodes = (await find(name)).source.split('\n').map((l) => JSON.parse(l.slice(l.indexOf(': ') + 2)));
    assert.deepEqual([nodes[0], nodes.at(-1)], [{ kind: 'top-strip' }, { kind: 'message-bar' }], name);
  }
  assert.match((await r.tool('search_library', { name: 'compare-options' }, { format: 'text' })).text, /^template compare-options \(built-in\): .*\nIts layout:\ntop: \{"kind":"top-strip"\}\n[^]*\nTo "set":\n[^]*\noptions = [^\n]*\n\n- Ask first/);
  for (const name of ['send', 'useQueue', 'usePoint', 'openSession', 'finish', 'useSurface', 'Card', 'SendStatus']) assert.ok((await r.tool('search_library', { name })).matches.some((m) => m.name === 'kit'), name);
});

// Rule: a component that comes with the plugin is an entry like any other, after those the user saved; a surface gets its copy on first use.
test('a component that comes with the plugin is found with its source, after a saved one of that name, and copied on first use', async (t) => {
  const r = await rig(t); projects(r); const mine = (word) => GAUGE(word).replaceAll('Gauge', 'Timeline');
  const find = async (project) => { const [m] = (await r.tool('search_library', { name: 'timeline', source: true, ...(project ? { project } : {}) })).matches; return [m.scope, m.source]; };
  const shipped = fs.readFileSync(new URL('../../library/components/Timeline/Timeline.tsx', import.meta.url), 'utf8');
  assert.deepEqual(await find(), ['built-in', shipped]);
  assert.ok((await r.tool('search_library', { query: 'roadmap milestones' })).matches.some((m) => m.type === 'component' && m.name === 'timeline'));
  const events = { events: [{ id: 'a', title: 'A', at: '2026' }] };
  const copy = async (n, args) => { assert.equal((await elsewhere(r, args, n)).error, undefined); return (await r.tool('read_surface', { components: ['Timeline'] }, { sessionId: `sess${n}` })).full.components.Timeline; };
  assert.equal(await copy(2, { ...sent({ l: { kind: 'timeline', data: events } }) }), shipped);
  const user = `import Timeline from '@surface/components/Timeline';\nexport default ({ data }) => <Timeline data={data} />;`;
  assert.equal(await copy(3, { ...sent({ l: { kind: 'local', data: events } }), components: { Local: user } }), shipped, 'through an import');
  await r.put(undefined, { components: { Timeline: mine('all') } }); await save(r, await offer(r, { name: 'Timeline' }));
  await r.put(undefined, { components: { Timeline: mine('red') } }); await save(r, await offer(r, { name: 'Timeline', project: 'red' }));
  assert.deepEqual([await find('red'), await find('blue')], [['project', mine('red')], ['all', mine('all')]]);
  assert.equal(await copy(4, { ...sent({ l: { kind: 'timeline', data: { value: 1 } } }), project: 'red' }), mine('red'));
  assert.equal(await copy(5, { ...sent({ l: { kind: 'timeline', data: { value: 1 } } }) }), mine('all'));
  assert.equal(await copy(2, { ...sent({ l: { kind: 'timeline', data: events } }) }), shipped, 'the copy that a surface has stays');
});

test('a shipped file with an example of null is shown as parts to import, not as a kind', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-shipped-'));
  try {
    const at = path.join(dir, 'components', 'SidePanel'); fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'component.json'), JSON.stringify({ description: 'A panel at the edge.', example: null })); fs.writeFileSync(path.join(at, 'SidePanel.tsx'), 'export const SidePanel = () => null;');
    const library = createLibrary({ dataDir: dir, shippedDir: dir, srcDir: fileURLToPath(new URL('../../frontend/src', import.meta.url)), abouts: {} });
    assert.match(library.search({ name: 'side-panel' }).text, /^component side-panel \(built-in\): A panel at the edge\.\nImport from '@surface\/components\/SidePanel'\. Source:\nexport const SidePanel/);
    assert.ok(library.search({}).structured.matches.some((m) => m.name === 'side-panel'));
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('a kind that is not there but comes with the plugin is refused with the import line; importing it is enough', async (t) => {
  const r = await rig(t);
  const gate = (top = '') => `import { Draw } from '@surface/kit';\n${top}export default function Gate({ data }) { return <Draw kind={data.k} data={{ fields: [{ id: 'owner', label: 'Owner', type: 'text' }] }} />; }`;
  const why = async (kind, top) => (await r.tool('update_surface', { ...sent({ x: { kind: 'gate', data: { k: kind } } }), components: { Gate: gate(top) } })).error ?? '';
  assert.match(await why('form'), /There is no component called "form"\. If you Draw it with a computed kind, import it: import '@surface\/components\/Form';/);
  for (const other of ['nothing', 'Form']) assert.match(await why(other), new RegExp(`There is no component called "${other}"\\.(\\n|$)`), other);
  assert.equal(await why('form', "import '@surface/components/Form';\n"), '');
});

// Rule: a surface that has a component of its own never gets a later library entry of that name in its place.
test('an own component called as one that comes with the plugin goes on with its own data, after an update beside it, a change of its file and a restart', async (t) => {
  const r = await rig(t); const own = `export const check = (d) => (typeof d.events === 'string' ? null : '"events" must be the text of the feed.');\nexport default function AgentCards({ data }) { return <pre>{data.events}</pre>; }`;
  const feed = (n) => r.file('feed.jsonl', '{"agent":"a","text":"x"}\n'.repeat(n)); const drawn = () => { const { kind, data } = r.view().items.x; return [kind, data.events.split('\n').length - 1]; };
  assert.deepEqual((await r.put({ x: { kind: 'agent-cards', data: { events: feed(1) } } }, { components: { AgentCards: own } })).problems, []);
  const same = async (n) => { assert.deepEqual(drawn(), ['agent-cards', n]); assert.equal((await r.tool('read_surface', { components: ['AgentCards'] })).full.components.AgentCards, own); assert.deepEqual((await r.quiet()).problems, []); };
  await r.put({ y: text('beside') }); await same(1);
  await r.stop(); await r.boot(); await same(1);
  feed(2); await until('the file', () => drawn()[1] === 2); await same(2);
});

// Rule: any entry of the library can name a file in its own directory, a saved one like one that comes with the plugin.
test('{dir} in a description is the directory of that entry, for a shipped and a saved one, in a search and in full', async (t) => {
  const r = await rig(t); const both = async (name) => [(await r.tool('search_library', { name })).matches[0], (await r.tool('search_library', {})).matches.find((m) => m.type === 'component' && m.name === name)].map((m) => m.description);
  for (const words of await both('agent-timeline')) assert.ok(fs.existsSync(/`([^`]*guide\.md)`/.exec(words)[1]), words);
  await r.put(undefined, { components: { Gauge: GAUGE() } }); await save(r, await offer(r, { description: 'A gauge. Read {dir}/notes.md.' }));
  for (const words of await both('gauge')) assert.equal(words, `A gauge. Read ${path.join(r.data, 'library/all/components/Gauge/1')}/notes.md.`);
});

// Rule: an agent finds the live state of a session by what it is for, as a component or as what its own component can use.
test('search_library finds the live state of sessions by its purpose, and the kit names the hook and the label', async (t) => {
  const r = await rig(t);
  const names = async (query) => (await r.tool('search_library', { query })).matches.map((m) => m.name);
  assert.equal((await names('is the worker still working'))[0], 'session-status');
  const kit = (await r.tool('search_library', { name: 'useSession' })).matches[0];
  assert.deepEqual([kit.name, kit.source.includes('SessionState')], ['kit', true]);
});
