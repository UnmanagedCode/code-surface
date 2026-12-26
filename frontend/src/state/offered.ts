// What a component last said about the version that it drew, for the drafts that are judged by it: which options a field has, and what
// stands at an address that only tells a position, such as the number of a line. It says nothing of another version, so each carries a content key.
import { EMPTIED } from './drafts';
import { getState } from './page';

/** `holds`: what makes it this thing and no other, wherever it stands: the same text in two versions is the same thing. Left out for one that
 *  cannot be told apart from another. */
export type Position = { ref: string; label: string; holds?: string };
export type Positions = { key?: string; at: Map<string, Position>; of: Map<string, Position> };
/** `list` is null for a field that takes any value. */
type Options = { key?: string; list: readonly string[] | null };

const positions = new Map<string, Positions>(); // by the element that they are in
const options = new Map<string, Options>(); // by the field
const listeners = new Set<() => void>();
export const watchOffered = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const here = (id: string) => `${getState().name}:${id}`;
const around = (ref: string) => ref.slice(0, Math.max(0, ref.lastIndexOf('/')));

export const positionsOf = (key: string | undefined, all: Position[]): Positions => ({ key, at: new Map(all.map((p) => [p.ref, p])), of: new Map(all.flatMap((p) => (p.holds === undefined ? [] : [[p.holds, p]]))) });
export function tellPositions(element: string, p: Positions) {
  if (positions.get(here(element)) === p) return;
  positions.set(here(element), p); for (const fn of listeners) fn();
}
export function tellOptions(fields: Map<string, Options>) {
  const isNew = ([id, o]: [string, Options]) => { const was = options.get(here(id)); return was?.key !== o.key || JSON.stringify(was?.list) !== JSON.stringify(o.list); };
  const changed = [...fields].filter(isNew);
  for (const [id, o] of changed) options.set(here(id), o);
  if (changed.length) for (const fn of listeners) fn();
}
/** What was said of the version with this content key; undefined when nothing was. */
export const positionsAt = (ref: string, key: string | undefined) => { const p = positions.get(here(around(ref))); return key !== undefined && p?.key === key ? p : undefined; };
export const optionsAt = (id: string, key: string | undefined) => { const o = options.get(here(id)); return key !== undefined && o?.key === key ? o.list : undefined; };
/** Whether a value can stand with these options: an emptied one can with any. */
export const isAmong = (list: readonly string[] | null | undefined, value: unknown) => !list || value === EMPTIED || list.includes(String(value));
