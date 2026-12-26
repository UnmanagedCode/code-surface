// The names a surface uses, shared by the backend, the workshop and the page.
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** An id inside an item: part of an address, so one word. */
export const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/;
export const COMPONENT_RE = /^[A-Z][A-Za-z0-9]{0,63}$/;
export const BUILT_IN = ['Compare', 'Idea', 'Plan', 'Page', 'Text', 'Image', 'Diagram', 'Choice', 'Table', 'Comment', 'Html', 'SessionDialog', 'MessageBar', 'TopStrip', 'SaveOffer'];

/** The component that draws a kind: `price-chart` is `PriceChart`. */
export const componentOf = (kind) => String(kind).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
/** The kind a component draws: `PriceChart` is `price-chart`. */
export const kindOf = (name) => String(name).replace(/(?!^)([A-Z])/g, '-$1').toLowerCase();
export const isBuiltIn = (name) => BUILT_IN.includes(name);
/** The name a new component collides with: a built-in's, or one that differs only in case. */
export const taken = (name, others) => [...BUILT_IN, ...others].find((n) => n.toLowerCase() === name.toLowerCase() && (n !== name || isBuiltIn(n))) ?? null;

/** The item that an address such as `risks/lock` lies in, or a comment on words in it, `risks#lock`. */
export const itemOf = (ref) => String(ref).split(/[/#]/)[0];
/** The content key of the element at an address, or of the nearest one around it that has a key (`keysOf`, src/items.js). */
export function keyAt(keys, ref) {
  for (let at = String(ref); at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (Object.hasOwn(keys ?? {}, at)) return keys[at];
  return undefined;
}
/** Whether what was entered at an address, with the content key `seen`, was entered on what is there now. The key of anything around it does
 *  as well: while that is the same, so is all that lies in it. */
export function isAsSeen(keys, ref, seen) {
  if (seen === keyAt(keys, ref)) return true;
  const up = String(ref).lastIndexOf('/');
  return up > 0 && isAsSeen(keys, String(ref).slice(0, up), seen);
}
/** `[address, entry]` of each entry with an id in a list of the data, at any depth: its address is that of the entry around it, or `ref`, plus its id.
 *  Two lists may use the same id: then an address comes twice. The order of the keys in an object makes no difference. */
export function entriesOf(ref, data) {
  if (!data || typeof data !== 'object') return [];
  if (!Array.isArray(data)) return Object.keys(data).sort().flatMap((k) => entriesOf(ref, data[k]));
  return data.flatMap((e) => {
    if (typeof e?.id !== 'string' || !ID_RE.test(e.id)) return entriesOf(ref, e);
    return [[`${ref}/${e.id}`, e], ...entriesOf(`${ref}/${e.id}`, e)];
  });
}
