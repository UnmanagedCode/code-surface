// The surface's state: what the backend last streamed, and what only this page knows. And the hook that reads a part of it.
import { useRef, useSyncExternalStore } from 'react';
import type { Entry } from './drafts';

export type Keys = Record<string, string>;
export type ItemState = {
  /** One that waits may have none yet. */
  kind: string; title?: string; data: Record<string, any>;
  /** Address → content key, for the item, its parts and its tables' rows. */
  keys: Keys;
  /** The same, and for every other entry with an id in its data; at `<address>/`, for the own content of one that holds others. */
  entries: Keys;
  components: Record<string, string>;
  /** Why it has nothing to show yet: a file is to be written, or the conductor is to send it. */
  waiting?: 'file' | 'content';
  /** Files read from another machine. */
  sources?: { project: string; system: string; at: number; unreachable: boolean }[];
  /** The files that are gone or cannot be used, of which this still shows what was read before. */
  older?: string[];
};
export type PlanState = { toolUseId: string; text: string; /** Submitted again with another text and the same items. */ onlyText: boolean; key: string; /** On this surface. */ decided: boolean; problem: string | null };
export type Proposal = { id: string; hash: string; type: 'component' | 'template'; name: string; description: string; /** A template's. */ guide?: string; /** The words that a template's layout itself has. */ fixed?: string[]; /** A template's layout has a place for the conductor's question. */ asks?: boolean; scope: string; /** Its example, or null for a component file that only exports `parts`. */ drawn: ItemState | null; parts?: string[] };
/** A question of the conductor's AskUserQuestion, as `$ask` holds it. */
export type AskQuestion = { id: string; header?: string; question: string; multiSelect: boolean; options: { id: string; label: string; description?: string; preview?: string }[] };
/** The latest AskUserQuestion. `waits`: cc waits on it; `said`: question id → the chosen option ids and own words of its answer; `at`: address that shows it → the question ids there. */
export type AskState = { id: string; questions: AskQuestion[]; waits: boolean; said: Record<string, { picks: string[]; words: string }>; at: Record<string, string[]> };
export type ServerState = {
  build: string; name: string; title: string; session: string | null; order: string[]; items: Record<string, ItemState>;
  /** The question's address → what the user answered here, in words and as option ids, and to which version of it. */
  answered: Record<string, { key: string; said: string; picks?: string[] }>;
  plans: Record<string, PlanState>; proposals: Proposal[];
  ask: AskState;
  finished: boolean; problem: string | null; css: string | null;
  sent: { at: number } | null; notice: { message: string } | null;
  /** When the conductor last sent anything. */
  at: number;
  /** Address → when the conductor last sent what is there, for the items and the entries in them; read with `keyAt`. */
  sentAt: Record<string, number>;
  /** Address of a mark of the conductor → when it asked. */
  askedAt: Record<string, number>;
  /** The addresses of what waits on the user. */
  needs: string[];
};
/** One entry of the queue: a section of the drafts and the key in it. */
export type At = { section: 'text' | 'comments' | 'answers' | 'ticks' | 'fields'; key: string; rev?: string };
/** `decide` answers a plan along with what is sent. */
export type Decision = { action: 'approve' | 'reject'; toolUseId: string; item: string; key: string };
/** What did not arrive, or may not have, and why. It is a mark on entries of the queue, each in the version that was sent: an entry
 *  that has been changed, removed or sent since is no longer marked, whatever else went on. */
export type Refusal = {
  id: number; message: string;
  at: At[];
  /** Those of `at` that were the reason. */
  held: At[];
  /** The decision that did not arrive either. */
  plan?: Decision;
  /** The decision was the reason: its plan could not be decided any more. */
  over?: boolean;
  /** All that was queued was sent, not a choice of it. */
  all?: boolean;
  /** It may have arrived. */
  unsure?: boolean;
  /** Something else was sent since, so that `message` is no longer the last word. */
  later?: boolean;
};
export type PageState = ServerState & {
  /** Whether the page is connected to the plugin. */
  online: boolean;
  /** Point mode is on: the next tap names an element to comment on. */
  point: boolean;
  /** The draft of the comment that a tap in Point mode opened. */
  pointed: string | null;
  /** The stored draft at `pointed` as it was when its box opened, for cancel; null if it had no words. A send leaves of it what it
   *  leaves of a draft. */
  before: Entry | null;
  /** The session whose page is open beside the surface. */
  dialog: string | null;
  refusals: Refusal[];
  /** How many `SendStatus` are on the page. Without one the page shows a refusal itself. */
  statuses: { id: string; docked: boolean }[];
};

export const EMPTY: PageState = { build: '', name: '', title: '', session: null, order: [], items: {}, answered: {}, ask: { id: '', questions: [], waits: false, said: {}, at: {} }, plans: {}, proposals: [], finished: false, problem: null, css: null, sent: null, notice: null, at: 0, sentAt: {}, askedAt: {}, needs: [],
  online: true, point: false, pointed: null, before: null, dialog: null, refusals: [], statuses: [] };
let state: PageState = EMPTY;
const listeners = new Set<() => void>();
export const getState = () => state;
export function setState(part: Partial<PageState>) { state = { ...state, ...part }; for (const fn of listeners) fn(); }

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
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useSurface = <T,>(read: (s: PageState) => T): T => useStable(subscribe, () => read(state));
