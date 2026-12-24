// What the user has entered and not sent: kept in localStorage per surface, so an update, a reload or a refused
// submit never loses it. Nothing here talks to the server.
const EMPTY = () => ({ text: '', comments: {}, answers: {}, ticks: {}, fields: {}, ui: {} });
let key = null;
let data = EMPTY();
const listeners = new Set();

export function load(surface) {
  key = `code-surface:${surface}`;
  try { data = { ...EMPTY(), ...JSON.parse(localStorage.getItem(key)) }; } catch { data = EMPTY(); }
}
export const get = () => data;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function changed() {
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* full or blocked: the page still holds it */ }
  for (const fn of listeners) fn();
}
export function setText(text) { data = { ...data, text }; changed(); }
/** Sets one entry of `section` ('comments', 'answers', 'ticks', 'fields', 'ui'); null removes it. */
export function set(section, id, value) {
  const next = { ...data[section] };
  if (value === null) delete next[id]; else next[id] = value;
  data = { ...data, [section]: next };
  changed();
}
export const isAnswered = (a) => !!(a.picks?.length || a.other?.trim());
/** Everything that a Send would carry. */
export function pending() {
  const list = (section, keep) => Object.entries(data[section]).filter(([, v]) => keep(v)).map(([id, v]) => ({ ...v, key: id }));
  return {
    text: data.text,
    comments: list('comments', (c) => c.text?.trim()),
    answers: list('answers', isAnswered),
    ticks: list('ticks', (t) => t.rows.length),
    fields: list('fields', (f) => f.value?.trim()),
  };
}
/** Clears what was sent, keeping anything edited since. */
export function clearSent(sent) {
  const next = { ...data };
  if (data.text === sent.text) next.text = '';
  for (const section of ['comments', 'answers', 'ticks', 'fields']) {
    next[section] = { ...data[section] };
    for (const { key: id, ...was } of sent[section]) if (JSON.stringify(next[section][id]) === JSON.stringify(was)) delete next[section][id];
  }
  data = next;
  changed();
}
