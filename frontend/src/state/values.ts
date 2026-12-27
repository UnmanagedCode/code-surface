// Values that a component shows and the user changes, such as a slider or the column of a card. A draft ends with its send, but
// the page must go on showing what was sent until the conductor answers it: that is kept as a `ui` draft, `sent:<address>`.
import { useContext, useLayoutEffect } from 'react';
import { Address } from '@/runtime/host';
import { itemOf, keyAt } from '../../../shared/names.js';
import * as drafts from './drafts';
import { draftAt, enter as enterDraft, useDrawnFields, useFinished, useShown } from './entries';
import { isAmong, optionsAt, tellOptions } from './offered';
import { getState, useStable, useSurface } from './page';

/** `start`: what the data said when it went out, which it took the place of. `at`: when the conductor had last sent what is there. Another of either is the conductor's answer.
 *  Then it is ignored, but no reader deletes it: a tab that is behind cannot tell an answered one from one that is newer than what it draws. */
type Sent = { value: string; start: string; at?: number };
const PREFIX = 'sent:';
const { EMPTIED } = drafts;
const shown = (words: string) => (words === EMPTIED ? '' : words);
/** What counts as nothing is what a send leaves out. */
const text = (v: unknown) => (drafts.filled(v) ? String(v) : '');
const sentAt = (id: string): number | undefined => keyAt(getState().sentAt, id);
const holds = (s: Sent, id: string, start: string) => s.at === sentAt(id) && s.start === start;
/** What shows at an address when nothing is queued for it. */
const without = (id: string, start: string) => { const s: Sent | undefined = drafts.get('ui', PREFIX + id); return s && holds(s, id, start) ? shown(s.value) : start; };

/** Address → its `start` as last drawn: a file may have changed it since the draft was made. */
const starts = new Map<string, string>();
const here = (id: string) => `${getState().name}:${id}`;

/** For these fields of a send; the result is called once they have gone out, with those that the server left out. Whatever the user chose in the meantime is their last word. */
export function sentValues(fields: { key: string; rev: string; [k: string]: any }[]): (left: Set<string>) => void {
  const all = fields.filter((f) => f.start !== undefined).map(({ key: id, rev: _, given: __, ...draft }) => {
    const start = starts.get(here(id)) ?? draft.start;
    return { id, draft, was: without(id, start), sent: { value: draft.value, start, at: sentAt(id) } as Sent };
  });
  return (left) => {
    for (const { id, draft, was, sent } of all) {
      if (left.has(id)) continue;
      const now = drafts.get('fields', id);
      // Put back to what it was: that was no draft then, but it is one now that the other value has gone out. Unless another tab sent the same.
      if (!now && drafts.get('ui', PREFIX + id)?.value !== sent.value) drafts.set('fields', id, { ...draft, value: was || EMPTIED });
      if (now?.value === sent.value) drafts.set('fields', id, null);
      drafts.set('ui', PREFIX + id, sent);
    }
  };
}

/** For components: see `@surface/kit`. */
export function useValues() {
  const own = useContext(Address); const on = useShown(own); const draw = useDrawnFields(); useFinished();
  useStable(drafts.subscribe, () => { const mine = (section: 'fields' | 'ui') => Object.entries(drafts.all(section)).filter(([id]) => itemOf(id.replace(PREFIX, '')) === itemOf(own)); return [mine('fields'), mine('ui')]; });
  useSurface((s) => s.sentAt[itemOf(own)]);
  const told: Parameters<typeof tellOptions>[0] = new Map(); useLayoutEffect(() => tellOptions(told));
  const draftOf = (id: string) => { const d = draftAt('fields', id); return d && drafts.filled(d.value) ? d : undefined; };
  /** Only what was picked needs its option: words typed before there was a list go out as they are. */
  const isGone = (d: any, options?: readonly string[]) => !!d?.option && !isAmong(options, d.value);
  return {
    valueOf: (id: string, ...given: [start?: unknown, options?: readonly string[]]): string => {
      const from = text(given[0]); const d = draftOf(id); draw(id);
      if (given.length) { starts.set(here(id), from); told.set(id, { key: keyAt(on.keys, id), list: given[1] ?? null }); } // a read without it says nothing about the data
      return d === undefined ? without(id, from) : isGone(d, given[1]) ? '' : shown(String(d.value));
    },
    goneOf: (id: string, options: readonly string[]): string => { const d = draftOf(id); return isGone(d, options) ? String(d.value) : ''; },
    enter: (id: string, label: string, value: unknown, start?: unknown, option?: string) => {
      const words = text(value); const from = text(start);
      enterDraft('fields', id, words === without(id, from) ? null : { label, value: words || EMPTIED, start: from, ...(optionsAt(id, keyAt(on.keys, id)) ? { option: true, from: option } : {}) }, on);
    },
  };
}
