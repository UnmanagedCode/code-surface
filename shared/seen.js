// A fingerprint of the element that an answer, tick or field belongs to. The page takes it of the version it has drawn, the
// server of the version that is open, so an input made on one version never counts for another.
import { componentOf } from './names.js';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isSpec = (v) => isObject(v) && typeof v.id === 'string' && typeof v.kind === 'string';

/** cyrb53: short and the same in browser and Node. It tells versions apart; it is no protection against forgery. */
function digest(text) {
  let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * `item` is what a page draws: `{kind, version, title, data, components}`; `ref` an address in the item called `name`.
 * The innermost part that holds the address counts, without the parts inside it, so a change to a neighbour does not
 * matter. `ids`: the rows ticked in a table, of which only those count.
 */
export function seenAt(item, name, ref, ids) {
  let spec = item; let at = name;
  for (;;) {
    const next = Array.isArray(spec.data?.parts) && spec.data.parts.find((p) => isSpec(p) && `${ref}/`.startsWith(`${at}/${p.id}/`));
    if (!next) break;
    at = `${at}/${next.id}`; spec = next;
  }
  let data = spec.data ?? {};
  // An agent's own component may show its parts in any way, so there they count too.
  const made = !!item.components?.[componentOf(spec.kind)];
  if (!made && Array.isArray(data.parts)) { const { parts: _, ...rest } = data; data = rest; }
  if (!made && spec.kind === 'table' && Array.isArray(ids) && Array.isArray(data.rows)) data = { ...data, rows: data.rows.filter((r) => ids.includes(r?.id)) };
  return digest(JSON.stringify([spec.kind, spec.version ?? 1, spec.title ?? null, data, made ? item.components : null]));
}
