import { tidy } from '../../../shared/seen.js';
// What the user has entered and not sent: kept in localStorage per surface, so an update, a reload or a refused
// submit never loses it. Nothing here talks to the server.
// Each draft has its own storage entry `{v, rev, at}`, so tabs on one surface never overwrite each other's, and all of
// them show the same drafts. `rev` names the last edit: the server uses it to send no draft twice. `at` keeps the order.
type Entry = { v: any; rev: string; at: number };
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
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
/** Sets one entry of a section; null removes it. `ui` is never sent. */
export function set(section: Section, id: string, value: any) {
  const old = data[section][id];
  if (value === null ? !old : old && JSON.stringify(old.v) === JSON.stringify(value)) return;
  const next = value === null ? null : { v: value, rev: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, at: old?.at ?? Date.now() };
  data[section] = { ...data[section] };
  if (next) data[section][id] = next; else delete data[section][id];
  try { if (next) localStorage.setItem(keyOf(section, id), JSON.stringify(next)); else localStorage.removeItem(keyOf(section, id)); } catch { /* full or blocked: the page still holds it */ }
  notify();
}
export const setText = (text: string) => set('text', '', text || null);
export const isAnswered = (a: any) => !!(a.picks?.length || a.other?.trim());
/** Everything that a Send would carry. */
export function pending(): Pending {
  if (current) return current;
  const list = (section: Section, keep: (v: any) => boolean) => Object.entries(data[section]).map(([id, e]) => ({ v: tidy(section, e.v, id) as any, id, e })).filter(({ v }) => v && keep(v)).sort((a, b) => a.e.at - b.e.at).map(({ v, id, e }) => ({ ...v, key: id, rev: e.rev }));
  current = {
    text: data.text['']?.v ?? '',
    textRev: data.text['']?.rev,
    comments: list('comments', (c) => c.text.trim()),
    answers: list('answers', isAnswered),
    ticks: list('ticks', (t) => t.rows.length),
    fields: list('fields', (f) => f.value.trim() !== ''),
  };
  return current;
}
/** Clears what was sent, keeping anything edited since, in any tab. */
export function clearSent(sent: Pending) {
  for (const [section, id, rev] of [['text', '', sent.textRev], ...SENT.flatMap((s) => sent[s].map((e) => [s, e.key, e.rev]))] as [Section, string, string | undefined][]) {
    if (data[section][id]) try { if (localStorage.getItem(keyOf(section, id))) reread(keyOf(section, id)); } catch { /* storage is blocked */ }
    if (data[section][id]?.rev === rev) set(section, id, null);
  }
}
