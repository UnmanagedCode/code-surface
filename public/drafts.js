// What the user has entered and not sent: kept in localStorage per surface, so an update, a reload or a refused
// submit never loses it. Nothing here talks to the server.
// Each draft has its own storage entry `{v, rev, at}`, so tabs on one surface never overwrite each other's, and all of
// them show the same drafts. `rev` names the last edit: the server uses it to send no draft twice. `at` keeps the order.
const SENT = ['comments', 'answers', 'ticks', 'fields'];
const EMPTY = () => ({ text: {}, comments: {}, answers: {}, ticks: {}, fields: {}, ui: {} });
let prefix = null;
let data = EMPTY();
const listeners = new Set();
const notify = () => { for (const fn of listeners) fn(); };
const keyOf = (section, id) => `${prefix}${section}:${id}`;

function reread(key) {
  const [section] = key.slice(prefix.length).split(':', 1);
  const id = key.slice(prefix.length + section.length + 1);
  if (!data[section]) return;
  let e = null;
  try { e = JSON.parse(localStorage.getItem(key)); } catch { /* not ours to read: treated as gone */ }
  data[section] = { ...data[section] };
  if (e?.rev) data[section][id] = e; else delete data[section][id];
}
export function load(surface) {
  prefix = `code-surface:${surface}:`;
  data = EMPTY();
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) reread(key); } catch { /* storage is blocked */ }
}
addEventListener('storage', (e) => { // another tab
  if (prefix === null || (e.key !== null && !e.key.startsWith(prefix))) return;
  if (e.key === null) data = EMPTY(); else reread(e.key);
  notify();
});

export const get = (section, id) => data[section][id]?.v;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** Sets one entry of `section` ('text', 'comments', 'answers', 'ticks', 'fields', 'ui'); null removes it. */
export function set(section, id, value) {
  const old = data[section][id];
  if (value === null ? !old : old && JSON.stringify(old.v) === JSON.stringify(value)) return;
  const next = value === null ? null : { v: value, rev: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, at: old?.at ?? Date.now() };
  data[section] = { ...data[section] };
  if (next) data[section][id] = next; else delete data[section][id];
  try { if (next) localStorage.setItem(keyOf(section, id), JSON.stringify(next)); else localStorage.removeItem(keyOf(section, id)); } catch { /* full or blocked: the page still holds it */ }
  notify();
}
export const setText = (text) => set('text', '', text || null);
export const isAnswered = (a) => !!(a.picks?.length || a.other?.trim());
/** Everything that a Send would carry. */
export function pending() {
  const list = (section, keep) => Object.entries(data[section]).filter(([, e]) => keep(e.v)).sort(([, a], [, b]) => a.at - b.at).map(([id, e]) => ({ ...e.v, key: id, rev: e.rev }));
  return {
    text: data.text['']?.v ?? '',
    textRev: data.text['']?.rev,
    comments: list('comments', (c) => c.text?.trim()),
    answers: list('answers', isAnswered),
    ticks: list('ticks', (t) => t.rows.length),
    fields: list('fields', (f) => f.value?.trim()),
  };
}
/** Clears what was sent, keeping anything edited since, in any tab. */
export function clearSent(sent) {
  for (const [section, id, rev] of [['text', '', sent.textRev], ...SENT.flatMap((s) => sent[s].map((e) => [s, e.key, e.rev]))]) {
    if (data[section][id]) try { if (localStorage.getItem(keyOf(section, id))) reread(keyOf(section, id)); } catch { /* storage is blocked */ }
    if (data[section][id]?.rev === rev) set(section, id, null);
  }
}
