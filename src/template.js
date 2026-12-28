// A template is a layout, example data for it and a guide. It is the bottom layer of an update. What that takes of one, and what saving a
// surface's layout as one takes, is worked out here, without the surface or the library.
import { NAME_RE } from '../shared/names.js';
import { NO_ASK } from './ask.js';
import { isObject } from './context.js';
import { formProblems } from './items.js';
import { nodeProblems, resolve } from './layout.js';

/** The types a value can have, in the order in which a form names them, each with how the values of that type are written. */
const TYPES = [
  [(v) => typeof v === 'string', () => 'text'],
  [(v) => typeof v === 'number', () => 'number'],
  [(v) => typeof v === 'boolean', () => 'true|false'],
  [isObject, (all) => `{${[...new Set(all.flatMap(Object.keys))].map((k) => {
    const have = all.filter((o) => Object.hasOwn(o, k)); const values = have.map((o) => o[k]);
    // A kind is a word to choose: its form is the words themselves.
    const form = k === 'kind' && values.every((v) => typeof v === 'string') ? [...new Set(values)].map((v) => JSON.stringify(v)).join('|') : formOf(values);
    return `${k}${have.length < all.length ? '?' : ''}${form === 'text' ? '' : `: ${form}`}`;
  }).join(', ')}}`],
  [Array.isArray, (all) => `[${formOf(all.flat(1))}]`],
  [(v) => v === null, () => 'null'],
];
/** The form of a list of sample values, as one text: `[{id, label, done?: true|false}]`. A key alone is a text, `?` is not in every one. */
export function formOf(samples) {
  return TYPES.map(([is, written]) => { const all = samples.filter(is); return all.length ? written(all) : null; }).filter(Boolean).join('|');
}

/**
 * What a template's layout and the `layout` of the same call (`own`) say together, for a surface whose layout is `here` (name → `{node}`):
 * `{nodes, problems}`, `nodes` as the `layout` of an update. The call's lie on top. Of the template, what stands there as it is is left out: under
 * its name, and under any name when it takes no data of the conductor (`isFixture`).
 */
export function startFrom(template, own, here) {
  const nodes = []; const problems = []; const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** Every node of the surface as the call leaves it, without the template's. */
  const kept = Object.values({ ...Object.fromEntries(Object.entries(here).map(([name, record]) => [name, record.node])), ...own });
  const stands = (node) => kept.some((k) => same(k, node));
  for (const [name, node] of Object.entries(template.layout)) {
    if (Object.hasOwn(own, name)) nodes.push([name, own[name]]);
    else if (isFixture(node) && stands(node)) continue;
    else if (!Object.hasOwn(here, name)) nodes.push([name, node]);
    else if (!same(node, here[name].node)) problems.push({ at: name, message: `The surface has another item of this name than the template. Say in "layout" which is to stand there: null for neither, or the template's: "layout": {${JSON.stringify(name)}: ${JSON.stringify(node)}}.` });
  }
  return { nodes: Object.fromEntries([...nodes, ...Object.entries(own).filter(([name]) => !Object.hasOwn(template.layout, name))]), problems };
}

/** Whether a node takes no data of the conductor, such as a bar, or the item that shows its AskUserQuestion. */
const isFixture = ({ bind, parts }) => parts === undefined && (bind === undefined || (typeof bind === 'string' && isOwn(bind)));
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
