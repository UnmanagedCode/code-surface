/** Any value in words: a list with commas, an object as `key: value`. */
export function words(v: unknown, nested = false): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v !== 'object') return String(v);
  const all = Array.isArray(v) ? v.map((e) => words(e, true)).join(', ') : Object.entries(v).map(([k, e]) => `${k}: ${words(e, true)}`).join(', ');
  return nested && all ? `(${all})` : all;
}
