// What became of the element that an input was made on. This is the one place that decides it, for server and page alike;
// docs/architecture.md ("Input counts for what was on screen") states the rules.
import { componentOf } from './names.js';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isSpec = (v) => isObject(v) && typeof v.id === 'string' && typeof v.kind === 'string';
export const itemOf = (ref) => String(ref).split('/')[0];

/** cyrb53: short and the same in browser and Node. It tells versions apart; it is no protection against forgery. */
function digest(v) {
  const text = JSON.stringify(v);
  let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The innermost part of an item that holds the address, and its own address: `{part, at}`. */
export function partAt(spec, name, ref) {
  let part = spec; let at = name;
  for (;;) {
    const next = Array.isArray(part.data?.parts) && part.data.parts.find((p) => isSpec(p) && `${ref}/`.startsWith(`${at}/${p.id}/`));
    if (!next) return { part, at };
    at = `${at}/${next.id}`; part = next;
  }
}
/** What `rest`, the end of an address, names inside a part's data: entries of its lists by id, or a value by its key. */
function inside(data, rest) {
  let found = [data]; let at = '';
  while (rest) {
    const entries = found.flatMap((v) => (isObject(v) ? Object.values(v).filter(Array.isArray).flat() : [])).filter((e) => isObject(e) && typeof e.id === 'string' && `${rest}/`.startsWith(`${e.id}/`));
    const id = entries.reduce((long, e) => (e.id.length > long.length ? e.id : long), '');
    const next = id ? entries.filter((e) => e.id === id) : found.filter((v) => isObject(v) && Object.hasOwn(v, rest)).map((v) => v[rest]);
    if (!next.length) break;
    found = next; at += `/${id || rest}`; rest = id ? rest.slice(id.length + 1) : '';
  }
  return { found, at };
}
/** Whether an agent's own component draws any of this. */
const usesMade = (v, components) => (Array.isArray(v) ? v.some((e) => usesMade(e, components)) : isObject(v) && ((typeof v.kind === 'string' && !!components?.[componentOf(v.kind)]) || Object.values(v).some((e) => usesMade(e, components))));
const isMade = (item, part) => !!item.components?.[componentOf(part.kind)];

/** Whether a draft holds nothing but words that the user typed. Those are never refused; anything else is tied to its version. */
export const isWords = (section, d) => section === 'comments' || (section === 'fields' && !!d.typed) || (section === 'answers' && !d.picks?.length);

/**
 * The stamp of the element that a draft belongs to, in this version of its item (`{kind, title, data, components}`).
 * Words are about the element they stand at and all that is in it. Everything else counts for the whole part, since that is
 * what the user looked at; ticks in the built-in table count row by row: `{row id: stamp}`.
 */
export function seenAt(section, d, item) {
  const name = d.item ?? itemOf(d.ref); const ref = String(d.ref);
  const { part, at } = partAt(item, name, ref);
  if (section === 'ticks' && part.kind === 'table' && !isMade(item, part) && Array.isArray(d.ids)) {
    const { title = null, data = {} } = part; const rows = Array.isArray(data.rows) ? data.rows : [];
    return Object.fromEntries(d.ids.flatMap((id) => { const row = rows.find((r) => r?.id === id); return row ? [[id, digest([title, data.columns, row])]] : []; }));
  }
  const el = inside(part.data ?? {}, `${ref}/`.startsWith(`${at}/`) ? ref.slice(at.length + 1) : '');
  const whole = !isWords(section, d) || !el.at;
  const content = whole ? [part.kind, part.title ?? null, part.data ?? {}] : el.found;
  return `${at}${el.at}|${digest([content, usesMade(whole ? part : el.found, item.components) || (!whole && isMade(item, part)) ? item.components : null])}`;
}

const became = (was, now) => (was === now ? 'same' : was.lastIndexOf('|') > now.lastIndexOf('|') && was.startsWith(`${now.slice(0, now.lastIndexOf('|'))}/`) ? 'gone' : 'changed');
/** Of each ticked row in the built-in table, by the ids in `d`: `same`, `changed` or `gone`. Null for other ticks. */
export function rowsNow(d, item) {
  if (!isObject(d.seen)) return null;
  const now = item && !item.gap ? seenAt('ticks', d, item) : null;
  return (d.ids ?? []).map((id) => (item?.gap ? 'changed' : !isObject(now) || !now[id] ? 'gone' : now[id] === d.seen[id] ? 'same' : 'changed'));
}
/**
 * What became of the element since the draft was made: `same`, `changed` or `gone`. `item` is null when there is none of that
 * name; one with `gap` cannot be shown at the moment. Words without a stamp were written where nothing was drawn.
 */
export function judge(section, d, item) {
  if (!d.seen) return isWords(section, d) ? 'same' : item ? 'changed' : 'gone';
  if (!item) return 'gone';
  if (item.gap) return 'changed';
  const rows = section === 'ticks' ? rowsNow(d, item) : null;
  if (rows) return rows.includes('changed') ? 'changed' : rows.includes('gone') ? 'gone' : 'same';
  const now = seenAt(section, d, item);
  return typeof now === 'string' && typeof d.seen === 'string' ? became(d.seen, now) : 'changed';
}

const text = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** A draft in the form that sending needs, whatever a component put in it; null when nothing can be made of it. */
export function tidy(section, d, key) {
  if (!isObject(d)) return null;
  const out = { ...d, ref: text(d.ref ?? key) };
  if (!out.ref) return null;
  if (section === 'comments') out.text = text(d.text);
  if (section === 'fields') out.value = text(d.value);
  if (section === 'answers') Object.assign(out, { picks: Array.isArray(d.picks) ? d.picks.map(text) : [], other: text(d.other), note: text(d.note) });
  if (section === 'ticks') { const ids = Array.isArray(d.ids) ? d.ids : undefined; Object.assign(out, { ids, rows: (Array.isArray(d.rows) ? d.rows : ids ?? []).map(text) }); }
  return out;
}
