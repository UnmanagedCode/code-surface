// The surface's state as the backend last streamed it, and the hook that reads a part of it.
import { useRef, useSyncExternalStore } from 'react';

export type Data = Record<string, any>;
export type Drawn = { key: string; kind: string; version?: number; title?: string; data: Data; components: Record<string, string> };
export type ItemState = Drawn & {
  /** Set while no page has shown that this version works: the id to ask permission with. */
  unconfirmed?: string;
  last?: Drawn;
  /** Nothing of it can be shown. */
  gap?: boolean;
  /** A file it names is not there yet. */
  waiting?: string;
  /** Files read from another machine. */
  sources?: { project: string; system: string; at: number; unreachable: boolean }[];
};
export type Question = { answered: boolean; said: string | null; problem: string | null };
export type PlanState = { toolUseId: string; text: string; problem: string | null; /** How it ended, on a finished surface. */ ended: string | null };
export type Proposal = { id: string; hash: string; type: 'component' | 'template'; name: string; description: string; scope: string; drawn: ItemState };
export type PageState = {
  build: string; name: string; title: string; session: string | null; order: string[]; items: Record<string, ItemState>;
  questions: Record<string, Question>; plans: Record<string, PlanState>; proposals: Proposal[];
  finished: boolean; problem: string | null; css: string | null;
  sent: { at: number } | null; notice: { message: string } | null;
};

const screen = new Map<string, Drawn>(); const watching = new Set<() => void>();
/** Item, or `proposal:<id>` → the version that is on screen now, as it was sent. */
export const onScreen = {
  get: (name: string) => screen.get(name),
  set(name: string, v: Drawn | null) { if (v) screen.set(name, v); else screen.delete(name); for (const fn of [...watching]) fn(); },
  subscribe(fn: () => void) { watching.add(fn); return () => { watching.delete(fn); }; },
  keys: () => Object.fromEntries([...screen].map(([n, v]) => [n, v.key])),
};

const EMPTY: PageState = { build: '', name: '', title: '', session: null, order: [], items: {}, questions: {}, plans: {}, proposals: [], finished: false, problem: null, css: null, sent: null, notice: null };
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
