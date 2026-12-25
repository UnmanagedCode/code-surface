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

/** One sentence for each thing that is wrong. */
export function strayFields(value: unknown, field: unknown, at = ''): string[] {
  const here = at || '"data"';
  if (field === 'any' || value === undefined || value === null) return [];
  if (field === 'text') return typeof value === 'object' ? [`${here} must be text.`] : [];
  if (field === 'flag') return typeof value === 'boolean' ? [] : [`${here} must be true or false.`];
  if (Array.isArray(field)) return Array.isArray(value) ? value.flatMap((v, i) => strayFields(v, field[0], `entry ${i + 1} of ${here}`)) : [`${here} must be a list.`];
  const { one } = field as { one?: unknown };
  if (Array.isArray(one)) return one.includes(value) ? [] : [`${here} must be one of ${quoted(one)}.`];
  if (!isObject(value)) return [`${here} must be an object.`];
  const known = Object.keys(field as Fields); const stray = Object.keys(value).filter((k) => !known.includes(k));
  return [...(stray.length ? [`${here} has no field ${quoted(stray)}, so it would not be shown. It takes ${known.length ? quoted(known) : 'none'}.`] : []),
    ...known.flatMap((k) => strayFields(value[k], (field as Fields)[k], at ? `"${k}" in ${at}` : `"${k}"`))];
}
