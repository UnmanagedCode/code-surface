// Rule: a template is the bottom layer of an ordinary update: it puts its layout up, never its example, never changes or removes
// an item that is there, and leaves no tie behind.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NO_ASK } from '../../src/ask.js';
import { fixedTexts, formOf, idLists, startFrom } from '../../src/template.js';
import { rig, sent, text, until } from '../rig.mjs';

const GAUGE = (word = 'at') => `export const about = { description: 'One number.', example: { value: 3 } };
export default function Gauge({ data }) { return <b>${word} {data.value}</b>; }`;
const builtIn = (name) => ({ ...JSON.parse(fs.readFileSync(new URL(`../../library/templates/${name}/template.json`, import.meta.url), 'utf8')), guide: fs.readFileSync(new URL(`../../library/templates/${name}/guide.md`, import.meta.url), 'utf8') });
/** A surface of another session on the same store. */
const elsewhere = async (r, args, n = 2) => {
  const sessionId = `sess${n}`;
  if (!r.cc.others.some((o) => o.sessionId === sessionId)) r.cc.others.push({ ...r.cc.row, id: `inst-${n}`, sessionId });
  return r.tool('update_surface', { surface: `other-${n}`, title: 'Other', ...args }, { sessionId });
};
/** Saves a template that was offered from the surface `demo`. */
const save = async (r, a) => {
  const v = await r.tool('propose_save', { type: 'template', description: 'x', guide: 'Ask.', ...a }); assert.ok(v.proposal, v.error);
  const p = r.view().proposals.find((x) => x.id === v.proposal); assert.equal((await r.post('save', { id: p.id, hash: p.hash })).status, 200);
};

test('the words a layout has itself are its titles and the texts of its settings, of parts too, each once, without ids and kinds', () => {
  assert.deepEqual(fixedTexts({ a: { kind: 'table', title: 'Risks', bind: 'x', settings: { tick: true, columns: [{ id: 'name', label: 'Risk' }] } }, b: { kind: 'page', title: { bind: 'h' }, parts: [{ id: 'c', kind: 'comment', title: 'Risks', settings: { prompt: 'What else?', kind: 'comment' } }] } }), ['Risks', 'Risk', 'What else?']);
});

test('the form of sample values: the keys of objects, those not in every one, lists, and types other than text', () => {
  assert.equal(formOf([[{ id: 'a', label: 'A' }, { id: 'b', label: 'B', recommended: true }]]), '[{id, label, recommended?: true|false}]');
  assert.equal(formOf([{ rows: [{ tags: ['x'] }, { tags: [] }], n: 1, on: false, none: null }]), '{rows: [{tags: [text]}], n: number, on: true|false, none: null}');
  assert.deepEqual([formOf(['x']), formOf([[]]), formOf([{}]), formOf([[], [1]])], ['text', '[]', '{}', '[number]']);
  assert.equal(formOf([['x', 2, null, { a: 'b' }, ['y']]]), '[text|number|{a}|[text]|null]');
});

test('under a key "kind" the form gives the words of the example, each once', () => {
  assert.equal(formOf([[{ kind: 'gauge', data: { value: 1 } }, { kind: 'text', data: { text: 'x' } }, { kind: 'gauge', data: { value: 2 } }]]), '[{kind: "gauge"|"text", data: {value?: number, text?}}]');
});

test('keys that are the ids of a list of the example are written as such, under a key only', () => {
  const example = { criteria: [{ id: 'setup' }, { id: 'speed' }], options: [{ id: 'a', values: { setup: 'x', speed: 'y' } }, { id: 'b', values: { speed: 'z' } }], other: { values: { setup: 'x', own: 'y' } }, speed: 'top' };
  const form = (n) => formOf([example[n]], idLists(example));
  assert.equal(form('options'), '[{id, values: {<id in criteria>: text}}]');
  assert.equal(form('other'), '{values: {setup, own}}');
  assert.equal(formOf([{ setup: 'x' }], idLists(example)), '{setup}');
});

test('only a strip, a bar and an item for the question stand for the template\'s, by the content of their nodes, not its order', () => {
  const note = { kind: 'comment', settings: { prompt: 'More?' } }; const ask = { kind: 'ask', bind: '$ask' };
  const template = { layout: { one: { kind: 'text', bind: 'a' }, 'c-one': note, question: ask, 'c-two': note } };
  const up = startFrom(template, {}, { old: { node: note }, q: { node: { bind: '$ask', kind: 'ask' } } });
  assert.deepEqual([Object.keys(up.nodes), up.items, up.stands], [['one', 'c-one', 'c-two'], ['one', 'c-one', 'c-two'], { question: 'q' }]);
  const added = startFrom(template, { myq: ask }, {});
  assert.deepEqual([Object.keys(added.nodes), added.items, added.stands], [['one', 'c-one', 'myq', 'c-two'], ['one', 'c-one', 'myq', 'c-two'], { question: 'myq' }]);
});

test('what a template and a call say together: the call lies on top, what stands there as it is is left out, another item of a name is a problem', () => {
  const template = { layout: { top: { kind: 'top-strip' }, a: { kind: 'text', bind: 'a' }, b: { kind: 'text', bind: 'b' }, c: { kind: 'text', bind: 'c' } } };
  const own = { z: { kind: 'text', bind: 'z' }, a: { kind: 'page', bind: 'a' }, b: null };
  const { nodes, problems } = startFrom(template, own, { top: { node: { kind: 'top-strip' } } });
  assert.deepEqual([Object.entries(nodes), problems], [[['a', own.a], ['b', null], ['c', template.layout.c], ['z', own.z]], []]);
  const clash = startFrom(template, {}, { c: { node: { kind: 'table' } } });
  assert.deepEqual([Object.keys(clash.nodes), clash.problems.map((p) => p.at)], [['top', 'a', 'b'], ['c']]);
  assert.ok(clash.problems[0].message.includes('"layout": {"c": {"kind":"text","bind":"c"}}'), 'it holds the node to send');
});

for (const name of ['compare-options', 'review-a-plan', 'shape-an-idea']) test(`${name}: one call puts it up, without its example, and says once what to set and in which form`, async (t) => {
  const r = await rig(t); const { layout, context, guide } = builtIn(name);
  const v = await r.put(undefined, { template: name });
  assert.deepEqual([v.problems, v.guide, r.view().order, r.app.store.meta('demo').context], [[], guide, Object.keys(layout), NO_ASK]);
  assert.ok(!v.no_data.join('\n').includes('$'), 'the question is no data to set');
  const told = (lines, n) => lines.join('\n').split(`"${n}": `).length - 1;
  for (const [n, value] of Object.entries(context)) {
    assert.equal(told(v.no_data, n), 1, `${n} is told once`);
    assert.ok(v.no_data.some((l) => l.includes(`"${n}": ${formOf([value], idLists(context))}`)), `${n} has its form`);
  }
  const later = await r.tool('update_surface', { no_change: true });
  assert.deepEqual([later.guide, later.no_data.length > 0, later.no_data.filter((l) => l.includes(' takes '))], [undefined, true, []]);
  const all = await r.put(undefined, { set: context });
  assert.deepEqual([all.problems, all.no_data], [[], []]);
});

test('what the same call sets is not listed; the guide ends the text', async (t) => {
  const r = await rig(t);
  const v = await r.put(undefined, { template: 'compare-options', set: { criteria: [{ id: 'x', label: 'X' }] } });
  assert.ok(v.no_data.join().includes('"options": ') && !v.no_data.join().includes('"criteria": '));
  await r.put(undefined, { layout: { deciding: null, options: null, question: null, top: null, bar: null } });
  const t2 = await r.tool('update_surface', { template: 'compare-options' }, { format: 'text' });
  assert.match(t2.text, /\nWithout data yet: deciding \(text\) takes "set": \{"deciding": text\}\n/);
  assert.ok(t2.text.endsWith(builtIn('compare-options').guide));
});

test('a name that no waiting line has is told at what shows it, and one that nothing shows is not told', async (t) => {
  const r = await rig(t);
  await save(r, { name: 'headed', layout: { a: { kind: 'text', title: { bind: 'heading' }, bind: { text: 'body' } }, b: { kind: 'text', bind: { text: 'extra' } } }, context: { heading: 'H', body: 'B', extra: 'E' } });
  assert.deepEqual((await r.put(undefined, { template: 'headed', layout: { b: null } })).no_data, ['a (text) takes "set": {"body": text}', 'a (text) takes "set": {"heading": text}']);
});

test('on a surface with items, those keep node, time and place, the new ones come last, and a clash changes nothing', async (t) => {
  const r = await rig(t, { items: { top: { kind: 'top-strip' }, mine: text('x') } });
  const before = r.app.store.meta('demo').layout; const sentAt = r.view().sentAt;
  await r.put(undefined, { template: 'compare-options' });
  const after = r.app.store.meta('demo').layout;
  assert.deepEqual([r.view().order, after.top, after.mine], [['top', 'mine', 'question', 'deciding', 'options', 'bar'], before.top, before.mine]);
  assert.deepEqual([r.view().sentAt.top, r.view().sentAt.mine], [sentAt.top, sentAt.mine]);
  await r.put({ deciding: text('other') });
  const was = JSON.stringify(r.app.store.meta('demo'));
  const v = await r.tool('update_surface', { template: 'compare-options', title: 'New', set: { criteria: [] } });
  assert.deepEqual([v.code, v.details.problems.map((p) => p.at)], ['INVALID', ['deciding']]);
  assert.equal(JSON.stringify(r.app.store.meta('demo')), was);
  assert.match(v.error, /"layout": \{"deciding": \{"kind":"text",/);
  await r.put(undefined, { template: 'compare-options', layout: { deciding: null } });
  assert.deepEqual(r.view().order, ['top', 'mine', 'question', 'options', 'bar']);
});

for (const [name, order] of Object.entries({ 'compare-options': ['top', 'question', 'deciding', 'options', 'bar'], 'review-a-plan': ['top', 'changed', 'plan', 'question', 'flow', 'risks', 'bar'], 'shape-an-idea': ['top', 'question', 'now', 'idea', 'bar'] })) test(`${name}: an AskUserQuestion is shown, and waits on the user, without anything added`, async (t) => {
  const r = await rig(t);
  await r.put(undefined, { template: name });
  assert.deepEqual([r.view().order, r.view().needs], [order, []]);
  r.cc.ask([{ question: 'Which one?', options: [{ label: 'A' }] }]);
  await until('the question', () => r.view().needs.includes('question'));
  assert.deepEqual(Object.keys(r.view().ask.at), ['question']);
});

test('an item for the question that the surface has, or that the same call adds, stands for the template\'s', async (t) => {
  const ask = { kind: 'ask', bind: '$ask' };
  const r = await rig(t);
  await r.put(undefined, { layout: { mine: ask } });
  await r.put(undefined, { template: 'compare-options' });
  assert.deepEqual(r.view().order, ['mine', 'top', 'deciding', 'options', 'bar']);
  await elsewhere(r, { template: 'compare-options', layout: { asked: ask, foot: { kind: 'message-bar' } } });
  assert.deepEqual(r.app.store.read('other-2').order, ['top', 'asked', 'deciding', 'options', 'foot']);
});

test('the answer names what the template put up, what stands for one of its items, and why a name of its own is not there', async (t) => {
  const r = await rig(t, { items: { q: { kind: 'ask', bind: '$ask' } } });
  for (const [field, value] of [['order', ['question']], ['needs_you', { question: true }]]) {
    const v = await r.tool('update_surface', { template: 'compare-options', [field]: value });
    assert.match(v.error, /There is no item "question": "q" stands for the template's\. Name that\./, field);
  }
  const v = await r.put(undefined, { template: 'compare-options' });
  assert.equal(v.template_items, 'top, deciding, options, bar; "q" stands for its "question"');
  assert.ok((await r.tool('update_surface', { template: 'compare-options' }, { format: 'text' })).text.includes('\nThe template\'s items, in order: none; "q" stands for its "question"\n'));
  assert.equal((await r.put(undefined, { no_change: true })).template_items, undefined);
});

test('an item with a built-in kind that the naming call adds is told with what it takes', async (t) => {
  const r = await rig(t);
  const v = await r.put(undefined, { template: 'compare-options', layout: { notes: { kind: 'text', bind: 'notes' }, more: { kind: 'text', bind: { text: 'aside' } } } });
  for (const line of ['notes (text) takes "set": {"notes": {text}}', 'more (text) takes "set": {"aside": text}']) assert.ok(v.no_data.includes(line), v.no_data.join('\n'));
});

test('a name that both have is kept as the surface\'s when the call repeats it', async (t) => {
  const mine = { kind: 'text', bind: 'mine' };
  const r = await rig(t); await r.put(undefined, { layout: { deciding: mine } });
  assert.match((await r.tool('update_surface', { template: 'compare-options' })).error, /yours again to keep it, null for neither/);
  await r.put(undefined, { template: 'compare-options', layout: { deciding: mine } });
  assert.deepEqual(r.app.store.meta('demo').layout.deciding.node, mine);
});

test('what waits for `$ask` or `$answer` alone is not told as data to set', async (t) => {
  const r = await rig(t);
  const v = await r.put(undefined, { layout: { said: { kind: 'text', bind: { text: '$answer/said/none/words' } }, other: { kind: 'text', bind: { text: 'body' } } } });
  assert.deepEqual(v.no_data, ['other (text)']);
});

test('a template saved from a surface with a question needs no example for it, holds none of its words, and takes none', async (t) => {
  const r = await rig(t, { items: { question: { kind: 'ask', bind: '$ask' }, said: { kind: 'text', bind: { text: '$answer/said/none/words' } }, what: text('the job') } });
  r.cc.ask([{ header: 'Zanzibar', question: 'Which quokka?', multiSelect: false, options: [{ label: 'Wombat', description: 'Numbat', preview: 'Bilby' }] }]);
  await until('the question', () => r.view().ask.waits);
  r.cc.echo('Answer to "Which quokka?": (own answer) "Echidna"');
  await until('the answer', () => Object.keys(r.view().ask.said).length);
  const context = { what: { text: 'x' } };
  for (const own of ['$ask', '$answer']) {
    const v = await r.tool('propose_save', { type: 'template', name: 'kept', description: 'x', guide: 'Ask.', context: { ...context, [own]: {} } });
    assert.match(v.error, new RegExp(`\\${own}: Names that start with "\\$" are written by Code Surface`));
  }
  const v = await r.tool('propose_save', { type: 'template', name: 'kept', description: 'x', guide: 'Ask.', context }); assert.ok(v.proposal, v.error);
  const [p] = r.view().proposals;
  assert.deepEqual(p.drawn.data.parts.map((x) => x.id), ['said', 'what'], 'the offer has no place for the empty question');
  assert.equal(p.asks, true, 'but says that there is one');
  assert.equal((await r.post('save', { id: p.id, hash: p.hash })).status, 200);
  const saved = fs.readdirSync(path.join(r.data, 'library'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
  assert.ok(saved.includes('$ask'));
  for (const word of ['Zanzibar', 'quokka', 'Wombat', 'Numbat', 'Bilby', 'Echidna']) assert.ok(!saved.includes(word) && !JSON.stringify(p).includes(word), word);
});

test('a template saved from a filled surface is put up by one call on another and filled with set alone', async (t) => {
  const r = await rig(t, { items: { top: { kind: 'top-strip' }, what: text('the job'), q: { kind: 'choice', data: { prompt: 'Now?', options: [{ id: 'y', label: 'Yes' }] } } } });
  const context = { what: { text: 'x' }, q: { prompt: 'Then?', options: [{ id: 'n', label: 'No' }] } };
  await save(r, { name: 'ask', context });
  const up = await elsewhere(r, { template: 'ask' });
  assert.deepEqual([up.error, up.no_data], [undefined, ['what (text) takes "set": {"what": {text}}', 'q (choice) takes "set": {"q": {prompt, options: [{id, label}]}}']]);
  const v = await elsewhere(r, { set: context });
  assert.deepEqual([v.problems, v.no_data, r.app.store.read('other-2').order], [[], [], ['top', 'what', 'q']]);
});

test('a strip and a bar of the surface under other names stand for the template\'s; an item with a binding does not', async (t) => {
  const deciding = builtIn('compare-options').layout.deciding;
  const r = await rig(t, { items: { 'the-top': { kind: 'top-strip' }, 'the-bar': { kind: 'message-bar' } } });
  await r.put(undefined, { layout: { same: deciding } });
  await r.put(undefined, { template: 'compare-options' });
  assert.deepEqual(r.view().order, ['the-top', 'the-bar', 'same', 'question', 'deciding', 'options']);
});

test('the template\'s strip comes when the call names it, or takes the surface\'s away', async (t) => {
  const r = await rig(t, { items: { 'the-top': { kind: 'top-strip' }, 'the-bar': { kind: 'message-bar' } } });
  await r.put(undefined, { template: 'compare-options', layout: { top: { kind: 'top-strip' }, 'the-bar': null } });
  assert.deepEqual(r.view().order, ['the-top', 'top', 'question', 'deciding', 'options', 'bar']);
});

test('what a file fills as a whole is told without a form, since it cannot be set', async (t) => {
  const r = await rig(t); const file = path.join(r.dir, 'notyet.txt');
  const v = await r.put(undefined, { template: 'compare-options', sources: { deciding: { file: { path: file } } } });
  assert.ok(v.no_data.includes(`deciding (text), from ${file}`), v.no_data.join('\n'));
  assert.ok(!v.no_data.join('\n').includes('"deciding": '));
  for (const name of ['criteria', 'options']) assert.ok(v.no_data.join('\n').includes(`"${name}": `), name);
});

test('the components of a template come along, all of them; one sent in the call wins; the library entry has no tie to the surface', async (t) => {
  const r = await rig(t);
  await r.put(undefined, { components: { Gauge: GAUGE() } });
  await save(r, { name: 'measure', layout: { g: { bind: 'g' } }, context: { g: { kind: 'gauge', data: { value: 1 } } } });
  const source = async (n) => (await r.tool('read_surface', { components: ['Gauge'] }, { sessionId: `sess${n}` })).full.components.Gauge;
  await elsewhere(r, { template: 'measure' });
  assert.equal(await source(2), GAUGE(), 'it comes although no item names it yet');
  await elsewhere(r, { template: 'measure', components: { Gauge: GAUGE('own') } }, 3);
  assert.equal(await source(3), GAUGE('own'));
  await r.put(undefined, { components: { Gauge: GAUGE('new') } }); await save(r, { name: 'measure', layout: { g: { bind: 'g' } }, context: { g: { kind: 'gauge', data: { value: 1 } } } });
  await elsewhere(r, { set: { g: { kind: 'gauge', data: { value: 2 } } } });
  assert.equal(await source(2), GAUGE(), 'a newer entry changes nothing on a surface');
  fs.rmSync(path.join(r.data, 'library'), { recursive: true });
  await r.stop(); await r.boot();
  assert.equal(await source(2), GAUGE());
  assert.equal((await elsewhere(r, { ...sent({ h: { kind: 'gauge', data: { value: 3 } } }) })).error, undefined);
});

test('the rows of a table whose columns come from the data are written with the ids of those columns, and fixed keys as they are', async (t) => {
  const people = [{ id: 'ann', name: 'Ann', one: 'early' }];
  const layout = { top: { kind: 'table', bind: { rows: 'people', columns: 'shifts' } }, fixed: { kind: 'table', bind: { rows: 'risks' }, settings: { columns: [{ id: 'name', label: 'Risk' }] } }, whole: { kind: 'table', bind: 'rota' } };
  const context = { shifts: [{ id: 'name', label: 'Name' }, { id: 'one', label: 'Monday' }], people, risks: [{ id: 'a', name: 'Loss' }], rota: { columns: [{ id: 'mon', label: 'Monday' }], rows: [{ id: 'bo', who: 'Bo', mon: 2 }] } };
  const r = await rig(t);
  const format = async () => {
    await r.put(undefined, { layout, set: context }); await r.tool('propose_save', { type: 'template', name: 'rota', description: 'Who works when.', guide: 'For a rota.', context });
    const [p] = r.app.store.proposals('demo'); await r.post('save', { id: p.id, hash: p.hash });
    return (await r.tool('search_library', { name: 'rota' })).matches.find((m) => m.type === 'template').format;
  };
  const lines = (await format()).split('\n');
  assert.ok(lines.includes('people = [{id, <id in shifts>: text}]'), lines.join('\n'));
  assert.ok(lines.includes('risks = [{id, name}]'), lines.join('\n'));
  assert.ok(lines.includes('rota = {columns: [{id, label}], rows: [{id, who, <id in columns>: number}]}'), lines.join('\n'));
  await r.put(undefined, { finished: true });
  const v = await r.tool('update_surface', { surface: 'next', title: 'Next', template: 'rota' });
  assert.ok(v.no_data.some((l) => l.includes('"people": [{id, <id in shifts>: text}]')), v.no_data.join('\n'));
});

test('a strip, a bar and an item for the question stand for the template\'s whatever else their nodes say, under its name too', () => {
  const template = { layout: { top: { kind: 'top-strip' }, question: { kind: 'ask', bind: '$ask' }, bar: { kind: 'message-bar' } } };
  const here = { top: { node: { kind: 'top-strip', title: 'Here' } }, mine: { node: { kind: 'ask', bind: '$ask', title: 'Your call' } }, talk: { node: { kind: 'message-bar', settings: { prompt: 'Say' } } } };
  const up = startFrom(template, {}, here);
  assert.deepEqual([up.nodes, up.problems, up.stands], [{}, [], { question: 'mine', bar: 'talk' }]);
  const other = startFrom(template, {}, { mine: { node: { kind: 'ask', bind: 'other' } } });
  assert.deepEqual([Object.keys(other.nodes), other.stands], [['top', 'question', 'bar'], {}]);
});

test('two tables that one call adds are each told by their own binding', async (t) => {
  const r = await rig(t);
  const v = await r.put(undefined, { template: 'compare-options', layout: { one: { kind: 'table', bind: { rows: 'a', columns: 'columns' } }, two: { kind: 'table', bind: { rows: 'b', columns: 'cols' } } } });
  const all = v.no_data.join('\n');
  assert.match(all, /"a": \[\{id, <id in columns>: [^\]]*\]/); assert.match(all, /"b": \[\{id, <id in cols>: [^\]]*\]/);
});
