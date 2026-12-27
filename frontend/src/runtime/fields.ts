// The fields that a kind's data may have, and what is wrong with data that has others.
/**
 * Field name → what it holds. `text`: a string, number or boolean. `flag`: true or false. `[…]`: a list of such.
 * `{one: […]}`: one of these words. `any`: judged by the kind itself. An object: fields again.
 */
export type Fields = { [name: string]: unknown };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

/** Whether it is in the form of `Fields`, or of one of its values. */
const isShape = (f: unknown, top = false): boolean => (Array.isArray(f) ? !top && f.length === 1 && isShape(f[0])
  : isObject(f) ? (!top && Array.isArray(f.one) && Object.keys(f).length === 1) || Object.values(f).every((v) => isShape(v)) : !top && ['text', 'flag', 'any'].includes(f as string));
/** What is wrong with the `fields` that a component exports, or null. */
export const badFields = (fields: unknown): string | null => (fields === undefined || isShape(fields, true) ? null
  : 'The export "fields" says which fields "data" may have, such as { title: \'text\', open: \'flag\', state: { one: [\'on\', \'off\'] }, rows: [{ id: \'text\' }], extra: \'any\' }. Write it so, or give what you have there another name.');

/** One sentence for each thing that is wrong. What is wrong with several entries of a list is said once, of the first. */
export function strayFields(data: unknown, fields: Fields): string[] {
  const all = new Map<string, Wrong & { more: number }>();
  for (const w of wrongIn(data, fields)) { const key = JSON.stringify([w.at.replace(/entry \d+ of/g, 'entry of'), w.no, w.says]); const had = all.get(key); if (had) had.more += 1; else all.set(key, { ...w, more: 0 }); }
  const said = new Map<string, Wrong & { more: number; names: string[] }>(); // the unknown fields of the same entries go together
  for (const w of all.values()) { const key = JSON.stringify([w.at, w.more, w.no ? w.says : [w.says]]); const had = said.get(key); if (had && w.no) had.names.push(w.no); else said.set(key, { ...w, names: w.no ? [w.no] : [] }); }
  return [...said.values()].map(({ at, more, names, says }) => { const who = `${at}${more ? ` and ${more} more` : ''}`; return names.length ? `${who} ${more ? 'have' : 'has'} no field ${quoted(names)}, so it would not be shown. ${says}` : `${who} ${says}`; });
}
/** `no`: a field that is not known; else `says` is all of what is wrong. */
type Wrong = { at: string; no?: string; says: string };
function wrongIn(value: unknown, field: unknown, at = ''): Wrong[] {
  const here = at || '"data"'; const bad = (says: string): Wrong[] => [{ at: here, says }];
  if (field === 'any' || value === undefined || value === null) return [];
  if (field === 'text') return typeof value === 'object' ? bad('must be text.') : [];
  if (field === 'flag') return typeof value === 'boolean' ? [] : bad('must be true or false.');
  if (Array.isArray(field)) return Array.isArray(value) ? value.flatMap((v, i) => wrongIn(v, field[0], `entry ${i + 1} of ${here}`)) : bad('must be a list.');
  const { one } = field as { one?: unknown };
  if (Array.isArray(one)) return one.includes(value) ? [] : bad(`must be one of ${quoted(one)}.`);
  if (!isObject(value)) return bad('must be an object.');
  const known = Object.keys(field as Fields); const stray = Object.keys(value).filter((k) => !known.includes(k));
  return [...stray.map((no) => ({ at: here, no, says: `It takes ${known.length ? quoted(known) : 'none'}.` })),
    ...known.flatMap((k) => wrongIn(value[k], (field as Fields)[k], at ? `"${k}" in ${at}` : `"${k}"`))];
}
