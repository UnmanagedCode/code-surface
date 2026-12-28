// A template is a layout, example data for it and a guide. It is the bottom layer of an update. What that takes of one, and what saving a
// surface's layout as one takes, is worked out here, without the surface or the library.
import { isDeepStrictEqual } from 'node:util';
import { isEntry, NAME_RE } from '../shared/names.js';
import { NO_ASK } from './ask.js';
import { isObject } from './context.js';
import { formProblems } from './items.js';
import { nodeProblems, resolve } from './layout.js';

/** The types a value can have, in the order in which a form names them, each with how the values of that type are written. */
const TYPES = [
  [(v) => typeof v === 'string', () => 'text'],
  [(v) => typeof v === 'number', () => 'number'],
  [(v) => typeof v === 'boolean', () => 'true|false'],
  [isObject, (all, lists, nested) => {
    const keys = [...new Set(all.flatMap(Object.keys))];
    // Under a key, an object whose keys are all ids of one list holds something for each of its entries: those keys are no names.
    const [list] = (nested && keys.length && lists.find(([, ids]) => keys.every((k) => ids.has(k)))) || [];
    if (list !== undefined) return `{<id in ${list}>: ${formOf(all.flatMap(Object.values), lists, true)}}`;
    return `{${keys.map((k) => {
      const have = all.filter((o) => Object.hasOwn(o, k)); const values = have.map((o) => o[k]);
      // A kind is a word to choose: its form is the words themselves.
      const form = k === 'kind' && values.every((v) => typeof v === 'string') ? [...new Set(values)].map((v) => JSON.stringify(v)).join('|') : formOf(values, lists, true);
      return `${k}${have.length < all.length ? '?' : ''}${form === 'text' ? '' : `: ${form}`}`;
    }).join(', ')}}`;
  }],
  [Array.isArray, (all, lists, nested) => `[${formOf(all.flat(1), lists, nested)}]`],
  [(v) => v === null, () => 'null'],
];
/** The form of a list of sample values, as one text: `[{id, label, done?: true|false}]`. A key alone is a text, `?` is not in every one.
 *  `lists`: those of the whole example, as `idLists` gives them; `nested`: the values stand under a key. */
export function formOf(samples, lists = [], nested = false) {
  return TYPES.map(([is, written]) => { const all = samples.filter(is); return all.length ? written(all, lists, nested) : null; }).filter(Boolean).join('|');
}
/** Every list of entries with ids in an example: `[[name, ids]]`, `name` the key it stands under. */
export function idLists(v, name, out = []) {
  if (Array.isArray(v)) { if (name !== undefined && v.length && v.every(isEntry)) out.push([name, new Set(v.map((e) => e.id))]); v.forEach((x) => idLists(x, undefined, out)); }
  else if (isObject(v)) for (const [k, x] of Object.entries(v)) idLists(x, k, out);
  return out;
}

/** The kinds of which one on the surface, under whatever name, is as good as the template's: a surface needs no second one. */
const ONCE = ['top-strip', 'message-bar', 'ask'];

/**
 * What a template's layout and the `layout` of the same call (`own`) say together, for a surface whose layout is `here` (name → `{node}`):
 * `{nodes, problems, items, stands}`, `nodes` as the `layout` of an update. The call's lie on top. Of the template, what stands there as it is
 * is left out. `items`: the names under which the template's items go up, in its order; `stands`: name in the template → the name of the item,
 * of the surface or the call, that stands for it, as one of a kind in `ONCE` with the same node does.
 */
export function startFrom(template, own, here) {
  const nodes = []; const problems = []; const items = []; const stands = {};
  /** The surface as the call leaves it, without the template's names. */
  const others = Object.entries({ ...Object.fromEntries(Object.entries(here).map(([name, record]) => [name, record.node])), ...own }).filter(([name]) => !Object.hasOwn(template.layout, name));
  const goUp = (name, node, asNew) => { nodes.push([name, node]); if (asNew && node !== null) items.push(name); };
  for (const [name, node] of Object.entries(template.layout)) {
    if (Object.hasOwn(own, name)) goUp(name, own[name], !Object.hasOwn(here, name));
    else if (Object.hasOwn(here, name) && isDeepStrictEqual(node, here[name].node)) continue;
    else {
      const other = ONCE.includes(node.kind) ? others.find(([n, k]) => !Object.values(stands).includes(n) && isDeepStrictEqual(k, node)) : undefined;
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
