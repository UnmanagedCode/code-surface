// What the user enters on an item: a draft that carries the content key of its element as it was on screen.
// A pick or tick counts only for that version. What was typed stays and always goes out, marked if its element has changed.
import { useContext } from 'react';
import { OnScreen } from '@/runtime/host';
import { isAsSeen, itemOf, keyAt } from '../../../shared/names.js';
import * as drafts from './drafts';
import type { Section } from './drafts';
import { getState, useStable, useSurface, type Keys } from './page';

/** `seen`: the content key it was made on; `itemAt`: when the conductor had sent the item then. */
export type Draft = { ref: string; seen?: string; itemAt?: number; [k: string]: any };
const isDecision = (section: Section) => section === 'answers' || section === 'ticks';
/** Whether the element is no longer as it was when this was entered. */
export const isOld = (d: Draft | undefined, keys: Keys) => !!d?.seen && !isAsSeen(keys, d.ref, d.seen);
/** Whether it was made on what the conductor sent last. What a file changed since does not count, except for a pick or tick, which is on exact content. */
export const isForNow = (section: Section, d: Draft): boolean => {
  const { items, sentAt } = getState(); const name = itemOf(d.ref);
  return !isOld(d, items[name]?.keys ?? {}) || (!isDecision(section) && !!items[name] && d.itemAt === sentAt[name]);
};
export const useFinished = () => useSurface((s) => s.finished);

/** The keys of the item being drawn, in the version that is drawn; outside of one, those of the item at `ref`. */
export function useKeys(ref: string): Keys {
  const drawn = useContext(OnScreen);
  const open = useSurface((s) => (drawn ? null : s.items[itemOf(ref)]?.keys ?? null));
  return drawn?.keys ?? open ?? {};
}
/** Typed words belong to what they were begun on. */
export function enter(section: Section, id: string, v: any, keys: Keys) {
  if (getState().finished && section !== 'ui') return;
  if (!v || section === 'ui') return void drafts.set(section, id, v);
  const old = drafts.get(section, id); const ref = v.ref ?? id;
  const begun = !isDecision(section) && old?.seen && (old.text || old.value) ? { seen: old.seen, itemAt: old.itemAt, label: old.label } : { seen: keyAt(keys, ref), itemAt: getState().sentAt[itemOf(ref)] };
  drafts.set(section, id, { ...v, ref, ...begun });
}
/** `{value, old, set}`: `old` holds a pick or tick on an earlier version, which does not count as made; for typed words it is the same as `value`. */
export function useEntry(section: Section, id: string) {
  const keys = useKeys(id);
  const d = useStable(drafts.subscribe, () => drafts.get(section, id));
  const old = section !== 'ui' && isOld(d && { ...d, ref: d.ref ?? id }, keys) ? d : undefined;
  return { value: old && isDecision(section) ? undefined : d, old, set: (v: any) => enter(section, id, v, keys) };
}
/** Ticks on rows of this table that have changed or gone since. */
export function useOldTicks(table: string): (Draft & { key: string })[] {
  const keys = useKeys(table);
  return useStable(drafts.subscribe, () => drafts.pending().ticks.filter((d) => d.ref.startsWith(`${table}/`) && isOld(d as any, keys))) as any;
}
/** What a Send would carry now. */
export const usePending = () => useStable(drafts.subscribe, drafts.pending);
