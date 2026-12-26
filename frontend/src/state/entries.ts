// What the user enters on an item: a draft that carries the content key of its element as it was on screen.
// A pick or tick counts only for that version. What was typed stays and always goes out, marked if its element has changed.
import { useContext } from 'react';
import { OnScreen } from '@/runtime/host';
import { isOutdated, itemOf, keyAt, namedBy } from '../../../shared/names.js';
import * as drafts from './drafts';
import type { Section } from './drafts';
import { getState, useStable, useSurface, type Keys } from './page';

/** What an element and its entries are keyed by, in one version of its item. */
export type Shown = { keys: Keys; entries: Keys };
const NONE: Shown = { keys: {}, entries: {} };
/** `seen`: the content key it was made on; `about`: for words, the entries that its address named, with their keys; `itemAt`: when the conductor had sent the item then. */
export type Draft = { ref: string; seen?: string; about?: Keys; itemAt?: number; [k: string]: any };
const isDecision = (section: Section) => section === 'answers' || section === 'ticks';
const isSame = (d: Draft, { keys }: Shown) => !d.seen || d.seen === keyAt(keys, d.ref);
/** Whether a decision no longer holds, or words are about something that has changed. */
export const isOld = (section: Section, d: Draft | undefined, shown: Shown) => !!d && (isDecision(section) ? !isSame(d, shown) : isOutdated(d, shown));
const shownNow = (d: Draft): Shown => getState().items[itemOf(d.ref)] ?? NONE;
/** Whether it answers what waits around it: it was made on what the conductor sent last. What a file changed since does not count, except for a pick or tick, which is on exact content. */
export const isForNow = (section: Section, d: Draft): boolean => {
  const { items, sentAt } = getState(); const name = itemOf(d.ref);
  return isSame(d, shownNow(d)) || (!isDecision(section) && !!items[name] && d.itemAt === sentAt[name]);
};
/** Whether it shows on the page: a decision while it holds, words as long as what they are about is there. */
export const isShown = (section: Section, d: Draft): boolean => {
  const now = shownNow(d);
  return isDecision(section) || !d.about ? !isOld(section, d, now) : Object.keys(d.about).every((at) => Object.hasOwn(now.entries, at));
};
/** What the page shows of a draft. A finished surface shows how things ended, so nothing that was not sent; the drafts are there again after Reopen. */
export const draftAt = (section: Section, id: string) => (getState().finished && section !== 'ui' ? undefined : drafts.get(section, id));
export const useFinished = () => useSurface((s) => s.finished);

/** The keys of the item being drawn, in the version that is drawn; outside of one, those of the item at `ref`. */
export function useShown(ref: string): Shown {
  const drawn = useContext(OnScreen);
  const open = useSurface((s) => { const i = drawn ? null : s.items[itemOf(ref)]; return i ? { keys: i.keys, entries: i.entries } : null; });
  return drawn ?? open ?? NONE;
}
export const useKeys = (ref: string): Keys => useShown(ref).keys;
/** Typed words belong to what they were begun on. */
export function enter(section: Section, id: string, v: any, shown: Shown) {
  if (getState().finished && section !== 'ui') return;
  if (!v || section === 'ui') return void drafts.set(section, id, v);
  const old = drafts.get(section, id); const ref = v.ref ?? id;
  const begun = !isDecision(section) && old?.seen && (old.text || old.value) ? { seen: old.seen, about: old.about, itemAt: old.itemAt, label: old.label }
    : { seen: keyAt(shown.keys, ref), ...(isDecision(section) ? {} : { about: namedBy(shown.entries, ref) }), itemAt: getState().sentAt[itemOf(ref)] };
  drafts.set(section, id, { ...v, ref, ...begun });
}
/** `{value, old, set}`: `old` holds a pick or tick on an earlier version, which does not count as made; for typed words it is the same as `value`. */
export function useEntry(section: Section, id: string) {
  const shown = useShown(id); useFinished();
  const d = useStable(drafts.subscribe, () => draftAt(section, id));
  const old = section !== 'ui' && isOld(section, d && { ...d, ref: d.ref ?? id }, shown) ? d : undefined;
  return { value: old && isDecision(section) ? undefined : d, old, set: (v: any) => enter(section, id, v, shown) };
}
/** Ticks on rows of this table that have changed or gone since. */
export function useOldTicks(table: string): (Draft & { key: string })[] {
  const shown = useShown(table);
  return useStable(drafts.subscribe, () => drafts.pending().ticks.filter((d) => d.ref.startsWith(`${table}/`) && isOld('ticks', d as any, shown))) as any;
}
/** What a Send would carry now. On a finished surface the message is not shown as being written. */
export const usePending = () => { const finished = useFinished(); return useStable(drafts.subscribe, () => (finished ? { ...drafts.pending(), text: '' } : drafts.pending())); };
