// The page's side of the rules in shared/seen.js: stamps what the user enters with the version on screen, and tells what
// became of it since.
import { useContext } from 'react';
import { OnScreen } from '@/runtime/host';
import * as drafts from './drafts';
import type { Section } from './drafts';
import { onScreen, useStable, useSurface, type Drawn } from './page';
import { isWords, itemOf, judge, rowsNow, seenAt } from '../../../shared/seen.js';

type Draft = { [k: string]: any };
export type Became = 'same' | 'changed' | 'gone';
const nameOf = (d: Draft, key: string) => d.item ?? itemOf(d.ref ?? key);

const TEXT = 'textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=button], [type=submit], [type=hidden])';
const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/** Whether the user typed this: it is being set by a text field, or it stands in one of the item's. */
function isTyped(name: string, value: unknown) {
  const e = window.event; const from = e?.target instanceof Element ? e.target : null;
  if (from && /^(input|change)$/.test(e!.type)) return from.matches(TEXT);
  return !same(value, '') && [...document.querySelectorAll<HTMLInputElement>(`.item[data-ref="${CSS.escape(name)}"] :is(${TEXT})`)].some((f) => same(f.value ?? f.textContent, value));
}
const written = (section: Section, d: Draft) => (section === 'comments' ? d.text : section === 'fields' ? d.value : d.other);

/** The draft with the stamp of what is on screen. Words keep the stamp and name they were begun with, until the user says that they still apply. */
export function stamp(section: Section, key: string, v: Draft | null) {
  if (!v || section === 'ui' || section === 'text') return v;
  const name = nameOf(v, key); const drawn = onScreen.get(name);
  const d: Draft = { ...v, ref: v.ref ?? key, item: name, ...(section === 'fields' ? { typed: isTyped(name, v.value) } : {}) };
  delete d.seen;
  if (!drawn) return d;
  const old = drafts.get(section, key);
  if (old?.seen && isWords(section, d) && isWords(section, old) && written(section, old)) return { ...d, seen: old.seen, label: old.label, prompt: old.prompt };
  const seen = seenAt(section, d, drawn);
  return { ...d, seen: section === 'ticks' && typeof seen === 'object' ? { ...seen, ...v.seen } : seen };
}

/** What became of a draft, judged by the version that is drawn. */
export const becameOf = (section: Section, d: Draft, drawn: Drawn | null | undefined): Became => judge(section, d, drawn ?? null) as Became;
/** The draft as its element shows it: one that was tied to another version does not count, and is not shown as made. */
export const live = (section: Section, d: Draft | undefined, drawn: Drawn | null | undefined) => (d && drawn && !isWords(section, d) && section !== 'ui' && section !== 'text' && becameOf(section, d, drawn) !== 'same' ? undefined : d);

const find = (attr: string, ref: string) => [...document.querySelectorAll<HTMLInputElement>(`main [data-${attr}="${CSS.escape(ref)}"]`)];
/** What the elements on screen are called now; null when the draft's own is not there, or not as it was picked. */
function labelNow(section: Section, d: Draft): string | null {
  if (section === 'comments') { const [el] = find('ref', d.ref); return el && (!d.quote || el.textContent?.replace(/\s+/g, ' ').includes(d.quote)) ? el.dataset.label ?? null : null; }
  const el = find('input', d.ref).find((f) => section !== 'fields' || d.typed || f.type === 'checkbox' || (f.type === 'radio' ? f.value === d.value : f.tagName !== 'SELECT' || [...f.querySelectorAll('option')].some((o) => o.value === d.value)));
  return el?.dataset.label ?? null;
}

/** `rows`: which of the ticks this is about. `now`: what would go out if the user confirms it; null when that cannot be told. */
export type Unsure = { section: Section; key: string; became: Became; words: boolean; d: Draft; rows?: string[]; now: string | null; /** The element says it itself, where the user entered it. */ there?: boolean };
/** The drafts that are about something which is not as it was. */
function unsure(which: (name: string) => boolean): Unsure[] {
  const p = drafts.pending();
  return (['answers', 'ticks', 'fields', 'comments'] as const).flatMap((section) => p[section].filter((d) => which(nameOf(d, d.key))).flatMap((d): Unsure[] => {
    const drawn = onScreen.get(nameOf(d, d.key)); const became = becameOf(section, d, drawn);
    if (became === 'same') return [];
    const there = became === 'changed' && (section === 'comments' ? d.key === d.ref && find('box', d.ref).length > 0 : section === 'answers' && find('input', d.ref).length > 0);
    const all = { section, key: d.key, d, words: isWords(section, d), now: labelNow(section, d), there };
    const rows = section === 'ticks' ? rowsNow(d, drawn ?? null) : null;
    if (!rows) return [{ ...all, became, ...(section === 'ticks' ? { now: null } : {}) }];
    return (['changed', 'gone'] as const).filter((b) => rows.includes(b)).map((b) => {
      const ids = d.ids.filter((_: string, i: number) => rows[i] === b);
      const names = ids.map((id: string) => labelNow('ticks', { ref: `${d.ref}/${id}` }));
      return { ...all, became: b, rows: ids, now: b === 'changed' && names.every((n: string | null) => n !== null) ? names.join(', ') : null };
    });
  }));
}
const subscribe = (fn: () => void) => { const a = drafts.subscribe(fn); const b = onScreen.subscribe(fn); return () => { a(); b(); }; };
export const useUnsure = (which: (name: string) => boolean) => useStable(subscribe, () => unsure(which));

/** The user looked at it as it is now, and it still holds: from here on it is about, and called by, what is on screen. */
export function confirm({ section, key, d, rows }: Unsure) {
  const drawn = onScreen.get(nameOf(d, key)); const now = drafts.get(section, key); const label = labelNow(section, d);
  if (!drawn || !now || label === null) return;
  if (!rows) { drafts.set(section, key, { ...now, ...(section === 'answers' ? { prompt: label } : { label }), seen: seenAt(section, now, drawn) }); return; }
  const seen = seenAt('ticks', { ...now, ids: rows }, drawn) as object;
  drafts.set(section, key, { ...now, label, seen: { ...now.seen, ...seen }, rows: now.rows.map((r: string, i: number) => (rows.includes(now.ids[i]) ? labelNow('ticks', { ref: `${now.ref}/${now.ids[i]}` }) ?? r : r)) });
}
export function discard({ section, key, rows }: Unsure) {
  const now = drafts.get(section, key);
  const stays = rows && now ? now.ids.map((id: string) => !rows.includes(id)) : [];
  if (!stays.some(Boolean)) { drafts.set(section, key, null); return; }
  drafts.set(section, key, { ...now, ids: now.ids.filter((_: string, i: number) => stays[i]), rows: now.rows.filter((_: string, i: number) => stays[i]) });
}
/** Every draft with the stamp that its element has on the screen now, for the server to compare. */
export function asSeen(p: drafts.Pending): drafts.Pending {
  const mark = (section: 'answers' | 'ticks' | 'fields') => p[section].map((d) => { const drawn = onScreen.get(nameOf(d, d.key)); return drawn ? { ...d, drawn: seenAt(section, d, drawn) } : d; });
  return { ...p, answers: mark('answers'), ticks: mark('ticks'), fields: mark('fields') };
}
/** The item being drawn, in the version that is drawn. */
export const useDrawn = () => (useContext(OnScreen)?.drawn ?? null) as Drawn | null;
/** Nothing can be entered on a finished surface. */
export const useFinished = () => useSurface((s) => s.finished);
/** What became of one draft, for the element it stands at. */
export function useOne(section: Section, key: string): Unsure | null {
  return useStable(subscribe, () => {
    const d = drafts.get(section, key);
    if (!d || !(String(written(section, d) ?? '').trim() || d.picks?.length)) return null;
    const became = becameOf(section, d, onScreen.get(nameOf(d, key)));
    return became === 'same' ? null : { section, key, d, became, words: isWords(section, d), now: labelNow(section, d) };
  });
}
