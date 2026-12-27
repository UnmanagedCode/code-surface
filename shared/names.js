// The names a surface uses, shared by the backend, the workshop and the page.
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** An id inside an item: part of an address, so one word. */
export const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/;
export const COMPONENT_RE = /^[A-Z][A-Za-z0-9]{0,63}$/;
export const BUILT_IN = ['Compare', 'Idea', 'Plan', 'Page', 'Text', 'Image', 'Diagram', 'Choice', 'Table', 'Comment', 'Html', 'SessionDialog', 'MessageBar', 'TopStrip', 'SaveOffer', 'Waiting'];

/** The component that draws a kind: `price-chart` is `PriceChart`. */
export const componentOf = (kind) => String(kind).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
/** The kind a component draws: `PriceChart` is `price-chart`. */
export const kindOf = (name) => String(name).replace(/(?!^)([A-Z])/g, '-$1').toLowerCase();
/** The component that a kind asks for, or undefined when no component has a kind written so. */
export const askedBy = (kind) => (typeof kind === 'string' && kindOf(componentOf(kind)) === kind.replace(/-(?=\d)/g, '') ? componentOf(kind) : undefined);
export const noComponent = (kind) => `There is no component called "${kind}".`;
export const isBuiltIn = (name) => BUILT_IN.includes(name);
/** The name a new component collides with: a built-in's, or one that differs only in case. */
export const taken = (name, others) => [...BUILT_IN, ...others].find((n) => n.toLowerCase() === name.toLowerCase() && (n !== name || isBuiltIn(n))) ?? null;

/** The item that an address such as `risks/lock` lies in, or a comment on words in it, `risks#lock`. */
export const itemOf = (ref) => String(ref).split(/[/#]/)[0];
const around = (ref) => ref.slice(0, Math.max(0, ref.lastIndexOf('/')));
/** An address, or the nearest one around it, that has a key; '' for none. */
const nearest = (keys, ref) => { let at = String(ref); while (at && !Object.hasOwn(keys ?? {}, at)) at = around(at); return at; };
/** The content key of the element at an address, or of the nearest one around it that has a key (`keysOf`, src/items.js). */
export const keyAt = (keys, ref) => { const at = nearest(keys, ref); return at ? keys[at] : undefined; };
/** The entries that an address names, with their keys in `entries`: the nearest one at or around it first; those it lies in, by their own content
 *  (`<address>/`), so that a change beside it does not count; and for each id beyond it the entry of this id beside it or further out. So
 *  `board/group/card` names the card and the group, and `scores/sqlite/speed` the option `scores/sqlite` and the criterion `scores/speed`. */
export function namedBy(entries, ref) {
  const at = nearest(entries, ref); const out = at ? { [at]: entries[at] } : {};
  for (let outer = around(at); outer; outer = around(outer)) if (Object.hasOwn(entries, `${outer}/`)) out[`${outer}/`] = entries[`${outer}/`];
  for (const id of at ? String(ref).slice(at.length + 1).split('/') : []) {
    for (let from = around(at); id && from; from = around(from)) if (Object.hasOwn(entries, `${from}/${id}`)) { out[`${from}/${id}`] = entries[`${from}/${id}`]; break; }
  }
  return out;
}
/** Where a comment goes that was written at a position, such as the number of a line, which another thing can take. `place` says where that thing
 *  stands now, `{ref, label, key}`: it counts for the version with that content key. Else the comment goes to the element around it. */
export function placed(d, keys) {
  if (d.place === undefined) return d;
  return d.place && d.place.key === keyAt(keys, d.ref) ? { ...d, ref: d.place.ref, label: d.place.label } : { ...d, ref: nearest(keys, d.ref) || itemOf(d.ref) };
}
/** Whether what stands at an address waits for its data, by itself or with what is around it: `items` as they are shown. Then nothing that was entered or sent
 *  there can be judged, which is not the same as gone: it stays as it is. Where a whole list of parts waits (`list`), any part that is not there may be one of them. */
export function waitsAt(items, ref) {
  const name = itemOf(ref); let item = items[name];
  if (!item || item.waiting) return !!item;
  for (const id of String(ref).split('#')[0].split('/').slice(1)) {
    const parts = item.data?.parts;
    if (!Array.isArray(parts)) return false;
    item = parts.find((p) => p?.id === id);
    if (!item) return parts.some((p) => p?.kind === 'waiting' && p.data?.list);
    if (item.kind === 'waiting') return true;
  }
  return false;
}
/** Whether this draft is judged by the data at its address, so it is kept back while that waits: all but words that say something by themselves. */
export const isJudged = (section, d) => section === 'answers' || section === 'ticks' || (section === 'fields' && !!(d.option || d.answer || d.given || d.start !== undefined));
/** Whether a value picked from a list still holds, by the entries that it is about, `{address: key}`: 'same', 'changed', or 'gone' when one of them is not there. */
export function pickIs(given, entries) {
  const all = Object.entries(given ?? {});
  if (!all.length || all.some(([at]) => !Object.hasOwn(entries, at))) return 'gone';
  return all.every(([at, key]) => entries[at] === key) ? 'same' : 'changed';
}
/** Whether words were written about something that has changed or gone since: an entry that their address named (`about`), or in a draft without that, the element. */
export const isOutdated = (d, { keys, entries }) => (d.about ? Object.entries(d.about).some(([at, key]) => entries[at] !== key) : !!d.seen && d.seen !== keyAt(keys, d.ref));
/** Whether a value in a list is an entry: it has an id that can be part of an address. */
export const isEntry = (e) => typeof e?.id === 'string' && ID_RE.test(e.id);
/** `[address, entry]` of each entry with an id in a list of the data, at any depth: its address is that of the entry around it, or `ref`, plus its id.
 *  Two lists may use the same id: then an address comes twice. The order of the keys in an object makes no difference. */
export function entriesOf(ref, data) {
  if (!data || typeof data !== 'object') return [];
  if (!Array.isArray(data)) return Object.keys(data).sort().flatMap((k) => entriesOf(ref, data[k]));
  return data.flatMap((e) => {
    if (!isEntry(e)) return entriesOf(ref, e);
    return [[`${ref}/${e.id}`, e], ...entriesOf(`${ref}/${e.id}`, e)];
  });
}
