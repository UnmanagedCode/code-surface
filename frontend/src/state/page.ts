// The surface's state as the backend last streamed it, and the hook that reads a part of it.
import { useRef, useSyncExternalStore } from 'react';

export type Keys = Record<string, string>;
export type ItemState = {
  kind: string; title?: string; data: Record<string, any>;
  /** Address → content key, for the item, its parts and its tables' rows. */
  keys: Keys;
  components: Record<string, string>;
  /** A file it names is not there yet. */
  waiting?: string;
  /** Because there is no such file. */
  absent?: boolean;
  /** Files read from another machine. */
  sources?: { project: string; system: string; at: number; unreachable: boolean }[];
};
export type PlanState = { toolUseId: string; text: string; /** Submitted again with another text and the same items. */ onlyText: boolean; key: string; problem: string | null };
export type Proposal = { id: string; hash: string; type: 'component' | 'template'; name: string; description: string; /** A template's. */ guide?: string; scope: string; /** Its example, or null for a component file that only exports `parts`. */ drawn: ItemState | null; parts?: string[] };
export type PageState = {
  build: string; name: string; title: string; session: string | null; order: string[]; items: Record<string, ItemState>;
  /** The question's address → what the user answered here, and to which version of it. */
  answered: Record<string, { key: string; said: string }>;
  plans: Record<string, PlanState>; proposals: Proposal[];
  finished: boolean; problem: string | null; css: string | null;
  sent: { at: number } | null; notice: { message: string } | null;
};

const EMPTY: PageState = { build: '', name: '', title: '', session: null, order: [], items: {}, answered: {}, plans: {}, proposals: [], finished: false, problem: null, css: null, sent: null, notice: null };
let state = EMPTY;
const listeners = new Set<() => void>();
export const getState = () => state;
export function setState(next: PageState) { state = next; for (const fn of listeners) fn(); }

/** Reads a value from a store and draws again only when its content changes, not its identity. */
export function useStable<T>(subscribe: (fn: () => void) => () => void, read: () => T): T {
  const last = useRef<{ text: string; value: T } | null>(null);
  const snapshot = () => {
    const value = read(); const text = JSON.stringify(value) ?? '';
    if (last.current?.text !== text) last.current = { text, value };
    return last.current!.value;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useSurface = <T,>(read: (s: PageState) => T): T => useStable(subscribe, () => read(state));
