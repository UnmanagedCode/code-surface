// What the user has entered and not sent: kept in localStorage per surface, so an update, a reload or a refused
// submit never loses it. Nothing here talks to the server.
// Each draft has its own storage entry `{v, rev, at}`, so tabs on one surface never overwrite each other's, and all of
// them show the same drafts. `rev` names the last edit: the server uses it to send no draft twice. Its order counts too:
// `clearSent` tells by it what was entered after a send. `at` keeps the order of the list.
export type Entry = { v: any; rev: string; at: number };
export type Section = 'text' | 'comments' | 'answers' | 'ticks' | 'fields' | 'ui';
type Sent = { key: string; rev: string; [k: string]: any };
export type Pending = { text: string; textRev?: string; comments: Sent[]; answers: Sent[]; ticks: Sent[]; fields: Sent[] };
const SENT = ['comments', 'answers', 'ticks', 'fields'] as const;
const EMPTY = (): Record<Section, Record<string, Entry>> => ({ text: {}, comments: {}, answers: {}, ticks: {}, fields: {}, ui: {} });
let prefix: string | null = null;
let data = EMPTY();
let current: Pending | null = null; // `pending()` as of the last change
const listeners = new Set<() => void>();
const notify = () => { current = null; for (const fn of listeners) fn(); };
const keyOf = (section: Section, id: string) => `${prefix}${section}:${id}`;

function reread(key: string) {
  const [section] = key.slice(prefix!.length).split(':', 1) as [Section];
  const id = key.slice(prefix!.length + section.length + 1);
  if (!data[section]) return;
  let e: Entry | null = null;
  try { e = JSON.parse(localStorage.getItem(key)!); } catch { /* not ours to read: treated as gone */ }
  data[section] = { ...data[section] };
  if (e?.rev) data[section][id] = e; else delete data[section][id];
}
export function load(surface: string) {
  prefix = `code-surface:${surface}:`;
  data = EMPTY();
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) reread(key); } catch { /* storage is blocked */ }
  notify();
}
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { // another tab
  if (prefix === null || (e.key !== null && !e.key.startsWith(prefix))) return;
  if (e.key === null) data = EMPTY(); else reread(e.key);
  notify();
});

export const get = (section: Section, id: string) => data[section][id]?.v;
/** Every value of a section, by its id. */
export const all = (section: Section): Record<string, any> => Object.fromEntries(Object.entries(data[section]).map(([id, e]) => [id, e.v]));
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
/** Sets one entry of a section; null removes it. `ui` is never sent. */
export function set(section: Section, id: string, value: any) {
  const old = data[section][id];
  if (value === null ? !old : old && JSON.stringify(old.v) === JSON.stringify(value)) return;
  write(section, id, value === null ? null : entry(value, old));
}
const entry = (v: any, old?: Entry): Entry => ({ v, rev: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, at: old?.at ?? Date.now() });
const isNewer = (rev: string, than: string) => parseInt(rev, 36) > parseInt(than, 36); // by the time that a `rev` begins with
export const stored = (section: Section, id: string): Entry | undefined => data[section][id];
/** Puts an entry back as it was stored, `rev` and all: it is no new edit. */
export function restore(section: Section, id: string, was: Entry) { if (data[section][id]?.rev !== was.rev) write(section, id, was); }
/** Says of an answer in the version `rev` that it went out and may have arrived, or with false that it did not. It is no new edit. */
export function tried(id: string, rev: string, is: boolean) {
  const e = data.answers[id];
  if (e?.rev !== rev || !!e.v.tried === is) return;
  const { tried: _, ...v } = e.v;
  write('answers', id, { ...e, v: is ? { ...v, tried: true } : v });
}
function write(section: Section, id: string, next: Entry | null) {
  data[section] = { ...data[section] };
  if (next) data[section][id] = next; else delete data[section][id];
  try { if (next) localStorage.setItem(keyOf(section, id), JSON.stringify(next)); else localStorage.removeItem(keyOf(section, id)); } catch { /* full or blocked: the page still holds it */ }
  notify();
}
export const setText = (text: string) => set('text', '', text || null);
/** A draft without words is not sent, so an emptied field goes out in these. */
export const EMPTIED = '(empty)';
/** Whether there is something to send in it. */
export const filled = (v: unknown) => String(v ?? '').trim() !== '';
/** Everything that was entered. What of it a Send would carry: `pending`, entries.ts. */
export function pending(): Pending {
  if (current) return current;
  const list = (section: Section, keep: (v: any) => boolean) => Object.entries(data[section]).filter(([, e]) => keep(e.v)).sort(([, a], [, b]) => a.at - b.at).map(([id, e]) => ({ ref: id, ...e.v, key: id, rev: e.rev }));
  current = {
    text: data.text['']?.v ?? '',
    textRev: data.text['']?.rev,
    comments: list('comments', (c) => filled(c.text)),
    answers: list('answers', (a) => a.picks?.length > 0 || filled(a.words)),
    ticks: list('ticks', () => true),
    fields: list('fields', (f) => filled(f.value)),
  };
  return current;
}
/** What was typed on after `was` had been sent; null when the text was edited in another way, or in the middle of a word. */
const typedOn = (now: unknown, was: string) => { const more = String(now ?? '').startsWith(was) ? String(now).slice(was.length) : ''; return /^\s/.test(more) || (more && /\s$/.test(was)) ? more.trimStart() : null; };
/** What is left of a stored entry once `was` has gone out as `sent`: nothing if it is not newer, the words typed on since, or all of it,
 *  if it was edited otherwise or is a value that `useValues` keeps. Words that are cut out of an entry have a `rev` that follows from
 *  its own, so two copies of one entry stay the same. */
export function leftOf(section: Section, e: Entry, sent: string, was?: string): Entry | null {
  if (!isNewer(e.rev, sent)) return null;
  const part = section === 'comments' ? 'text' : 'value';
  const more = typeof was === 'string' && e.v.start === undefined ? typedOn(section === 'text' ? e.v : e.v[part], was) : null;
  return more === null ? e : !more ? null : { ...e, v: section === 'text' ? more : { ...e.v, [part]: more }, rev: `${e.rev}+` };
}
/** Clears, in any tab, what was sent: of each entry stays what `leftOf` says. */
export function clearSent(sent: Pending) {
  for (const [section, id, rev, was] of [['text', '', sent.textRev, sent.text], ...SENT.flatMap((s) => sent[s].map((e) => [s, e.key, e.rev, e.text ?? e.value]))] as [Section, string, string | undefined, string | undefined][]) {
    if (!rev) continue; // it was not sent
    if (data[section][id]) try { if (localStorage.getItem(keyOf(section, id))) reread(keyOf(section, id)); } catch { /* storage is blocked */ }
    const now = data[section][id];
    if (!now) continue;
    const left = leftOf(section, now, rev, was);
    if (left !== now) write(section, id, left);
  }
}
