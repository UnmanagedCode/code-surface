// A template is a layout, example data for it and a guide. It is the bottom layer of an update. What that takes of one, and what saving a
// surface's layout as one takes, is worked out here, without the surface or the library.
import { isDeepStrictEqual } from 'node:util';
import { isEntry, NAME_RE } from '../shared/names.js';
import { NO_ASK } from './ask.js';
import { isObject } from './context.js';
import { eachPart, formProblems } from './items.js';
import { nodeProblems, resolve } from './layout.js';

/** The types a value can have, in the order in which a form names them, each with how the values of that type are written. */
const TYPES = [
  [(v) => typeof v === 'string', () => 'text'],
  [(v) => typeof v === 'number', () => 'number'],
  [(v) => typeof v === 'boolean', () => 'true|false'],
  [isObject, (all, lists, nested, keyed) => {
    let keys = [...new Set(all.flatMap(Object.keys))];
    // What a kind says of its entries goes before what the example looks like: a key that is an id of the list it names is one.
    const by = all.every((o) => keyed.has(o)) ? keyed.get(all[0]) : null;
    const entry = [];
    if (by) {
      const have = all.flatMap((o) => Object.entries(o).filter(([k]) => by.ids.has(k)).map(([, v]) => v));
      entry.push(`<id in ${by.list}>: ${formOf(have, lists, true, keyed) || 'text'}`);
      keys = keys.filter((k) => !by.ids.has(k));
    }
    // Under a key, an object whose keys are all ids of one list holds something for each of its entries: those keys are no names.
    const [list] = (nested && keys.length && lists.find(([, ids]) => keys.every((k) => ids.has(k)))) || [];
    if (list !== undefined && !by) return `{<id in ${list}>: ${formOf(all.flatMap(Object.values), lists, true, keyed)}}`;
    return `{${[...keys.map((k) => {
      const have = all.filter((o) => Object.hasOwn(o, k)); const values = have.map((o) => o[k]);
      // A kind is a word to choose: its form is the words themselves.
      const form = k === 'kind' && values.every((v) => typeof v === 'string') ? [...new Set(values)].map((v) => JSON.stringify(v)).join('|') : formOf(values, lists, true, keyed);
      return `${k}${have.length < all.length ? '?' : ''}${form === 'text' ? '' : `: ${form}`}`;
    }), ...entry].join(', ')}}`;
  }],
  [Array.isArray, (all, lists, nested, keyed) => `[${formOf(all.flat(1), lists, nested, keyed)}]`],
  [(v) => v === null, () => 'null'],
];
/** The form of a list of sample values, as one text: `[{id, label, done?: true|false}]`. A key alone is a text, `?` is not in every one.
 *  `lists`: those of the whole example, as `idLists` gives them; `nested`: the values stand under a key; `keyed`: as `keyedEntries` gives it. */
export function formOf(samples, lists = [], nested = false, keyed = new Map()) {
  return TYPES.map(([is, written]) => { const all = samples.filter(is); return all.length ? written(all, lists, nested, keyed) : null; }).filter(Boolean).join('|');
}
/**
 * The entries of an example whose keys are ids of another of its lists, as their kind says: entry → `{list, ids}`.
 * `keyedOf(kind)`: the `keyed` of a kind, key of its data → the key of the list whose ids its entries have as keys.
 * A list that stands in the layout, as in `settings`, is fixed: its ids stay keys like any other.
 */
export function keyedEntries(layout, example, keyedOf) {
  const out = new Map(); const names = new Map();
  const walk = (v, name) => {
    if (Array.isArray(v)) { names.set(v, name); v.forEach((x) => walk(x)); } else if (isObject(v)) for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(example);
  for (const [name, node] of Object.entries(layout)) {
    eachPart(name, resolve(name, node, { context: { ...example, ...NO_ASK }, sources: {} }).item, (_, { kind, data }) => {
      for (const [entries, by] of Object.entries((kind && keyedOf(kind)) || {})) {
        const list = names.get(data?.[by]);
        if (list === undefined || !Array.isArray(data[entries])) continue;
        const ids = new Set(data[by].map((e) => e?.id));
        for (const e of data[entries]) if (isObject(e)) out.set(e, { list, ids });
      }
    });
  }
  return out;
}
/** Every list of entries with ids in an example: `[[name, ids]]`, `name` the key it stands under. */
export function idLists(v, name, out = []) {
  if (Array.isArray(v)) { if (name !== undefined && v.length && v.every(isEntry)) out.push([name, new Set(v.map((e) => e.id))]); v.forEach((x) => idLists(x, undefined, out)); }
  else if (isObject(v)) for (const [k, x] of Object.entries(v)) idLists(x, k, out);
  return out;
}

/** The kinds of which one on the surface, under whatever name, is as good as the template's: a surface needs no second one. */
const ONCE = ['top-strip', 'message-bar', 'ask'];
/** Whether an item of the surface is as good as the template's: of a kind in `ONCE` by that kind, and what an `ask` shows by its binding. */
const sameAs = (node, other) => (ONCE.includes(node.kind) ? other.kind === node.kind && (node.kind !== 'ask' || isDeepStrictEqual(other.bind, node.bind)) : isDeepStrictEqual(node, other));

/**
 * What a template's layout and the `layout` of the same call (`own`) say together, for a surface whose layout is `here` (name → `{node}`):
 * `{nodes, problems, items, stands}`, `nodes` as the `layout` of an update. The call's lie on top. Of the template, what stands there as it is
 * is left out. `items`: the names under which the template's items go up, in its order; `stands`: name in the template → the name of the item,
 * of the surface or the call, that stands for it, as one of a kind in `ONCE` does.
 */
export function startFrom(template, own, here) {
  const nodes = []; const problems = []; const items = []; const stands = {};
  /** The surface as the call leaves it, without the template's names. */
  const others = Object.entries({ ...Object.fromEntries(Object.entries(here).map(([name, record]) => [name, record.node])), ...own }).filter(([name]) => !Object.hasOwn(template.layout, name));
  const goUp = (name, node, asNew) => { nodes.push([name, node]); if (asNew && node !== null) items.push(name); };
  for (const [name, node] of Object.entries(template.layout)) {
    if (Object.hasOwn(own, name)) goUp(name, own[name], !Object.hasOwn(here, name));
    else if (Object.hasOwn(here, name) && sameAs(node, here[name].node)) continue;
    else {
      const other = ONCE.includes(node.kind) ? others.find(([n, k]) => k && !Object.values(stands).includes(n) && sameAs(node, k)) : undefined;
      if (other) { stands[name] = other[0]; if (!Object.hasOwn(here, other[0])) goUp(...other, true); } // one that the call adds takes the template's place
      else if (!Object.hasOwn(here, name)) goUp(name, node, true);
      else problems.push({ at: name, message: `The surface has another item of this name than the template. Say in "layout" which is to stand there: yours again to keep it, null for neither, or the template's: "layout": {${JSON.stringify(name)}: ${JSON.stringify(node)}}.` });
    }
  }
  const up = new Set(nodes.map(([name]) => name));
  return { nodes: Object.fromEntries([...nodes, ...Object.entries(own).filter(([name]) => !up.has(name))]), problems, items, stands };
}

/** Whether a path is of a piece of the context that Code Surface writes itself. */
export const isOwn = (path) => path.startsWith('$');

/** The layout to save from a surface: its nodes (`layout`, name → `{node}`) in its `order`, without the items that show offers, with `changes`
 *  on top, meant as the `layout` of an update. */
export function toSave(layout, order, changes) {
  const nodes = new Map(order.map((name) => [name, layout[name].node]).filter(([, node]) => node.kind !== 'save-offer'));
  for (const [name, node] of Object.entries(changes)) if (node === null) nodes.delete(name); else nodes.set(name, node);
  return Object.fromEntries(nodes);
}

/** What keeps a layout and its example from being a template: `{made, problems}`, `made`: item name → what `resolve` made of the example.
 *  The example has all that the layout waits for, and nothing that it does not show. `$ask` and `$answer` are as on a new surface. */
export function exampleProblems(layout, context) {
  const made = new Map(); const problems = []; const bad = (at, message) => { problems.push({ at, message }); };
  for (const [name, node] of Object.entries(layout)) {
    const form = NAME_RE.test(name) ? nodeProblems(name, node) : [{ at: name, message: 'An item name is lower-case letters, digits and dashes.' }]; problems.push(...form);
    if (form.length) continue;
    const r = resolve(name, node, { context: { ...context, ...NO_ASK }, sources: {} }); made.set(name, r);
    problems.push(...(r.problems.length || r.waiting ? r.problems : formProblems(name, r.item)));
    for (const { at, paths } of r.waits) for (const path of paths.filter((x) => !isOwn(x))) bad(at, `The example has nothing at "${path}". Give "context" some: what this surface holds is not saved.`);
  }
  // Of a node that is wrong itself, what it shows is not known.
  if (made.size === Object.keys(layout).length) for (const name of Object.keys(context)) if (![...made.values()].some((r) => r.shows(name))) bad(name, 'Nothing in the layout shows this.');
  return { made, problems };
}

/** The words that a layout itself has, each once: its titles and the texts in `settings`, those of parts too, apart from ids and kinds. */
export function fixedTexts(layout) {
  const out = new Set();
  const texts = (v, key) => {
    if (Array.isArray(v)) v.forEach((x) => texts(x, key));
    else if (isObject(v)) for (const [k, x] of Object.entries(v)) texts(x, k);
    else if (typeof v === 'string' && v && key !== 'id' && key !== 'kind') out.add(v);
  };
  const walk = ({ title, settings, parts = [] }) => { if (typeof title === 'string') texts(title); texts(settings); parts.forEach(walk); };
  Object.values(layout).forEach(walk);
  return [...out];
}
