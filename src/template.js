// A template is a layout, example data for it and a guide. It is the bottom layer of an update; what that takes of one is worked out here,
// without the surface or the library.
import { isObject } from './context.js';

/** The types a value can have, in the order in which a form names them, each with how the values of that type are written. */
const TYPES = [
  [(v) => typeof v === 'string', () => 'text'],
  [(v) => typeof v === 'number', () => 'number'],
  [(v) => typeof v === 'boolean', () => 'true|false'],
  [isObject, (all) => `{${[...new Set(all.flatMap(Object.keys))].map((k) => {
    const have = all.filter((o) => Object.hasOwn(o, k)); const form = formOf(have.map((o) => o[k]));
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
 * `{nodes, problems}`, `nodes` as the `layout` of an update. The call's lie on top. Of the template, what stands there as it is is left out.
 */
export function startFrom(template, own, here) {
  const nodes = []; const problems = [];
  for (const [name, node] of Object.entries(template.layout)) {
    if (Object.hasOwn(own, name)) nodes.push([name, own[name]]);
    else if (!Object.hasOwn(here, name)) nodes.push([name, node]);
    else if (JSON.stringify(node) !== JSON.stringify(here[name].node)) problems.push({ at: name, message: `The surface has another item of this name than the template. Say in "layout" which is to stand there: null for neither, or the template's: "layout": {${JSON.stringify(name)}: ${JSON.stringify(node)}}.` });
  }
  return { nodes: Object.fromEntries([...nodes, ...Object.entries(own).filter(([name]) => !Object.hasOwn(template.layout, name))]), problems };
}
