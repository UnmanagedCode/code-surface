// The fields that a built-in kind's data may have, and what is wrong with data that has others.
/**
 * Field name → what it holds. `text`: a string, number or boolean. `flag`: true or false. `[…]`: a list of such.
 * `{one: […]}`: one of these words. `any`: judged by the kind itself. An object: fields again.
 */
export type Fields = { [name: string]: unknown };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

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
