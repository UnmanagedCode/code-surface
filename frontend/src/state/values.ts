// Values that a component shows and the user changes, such as a slider or the column of a card. A draft ends with its send, but
// the page must go on showing what was sent until the conductor answers it: that is kept as a `ui` draft, `sent:<address>`.
import { useContext, useEffect } from 'react';
import { Address } from '@/runtime/host';
import { itemOf } from '../../../shared/names.js';
import * as drafts from './drafts';
import { enter as enterDraft, useKeys } from './entries';
import { getState, useStable, useSurface } from './page';

/** `start`: what the data said when it went out, which it took the place of. `at`: when the item had been sent. Another of either is the conductor's answer. */
type Sent = { value: string; start: string; at?: number };
const PREFIX = 'sent:';
/** A draft without words is not sent, so an emptied field goes out in these. */
const EMPTIED = '(empty)';
const shown = (words: string) => (words === EMPTIED ? '' : words);
/** What counts as nothing is what a send leaves out. */
const text = (v: unknown) => (drafts.filled(v) ? String(v) : '');
const sentAt = (id: string) => getState().sentAt[itemOf(id)];
const holds = (s: Sent, id: string, start: string) => s.at === sentAt(id) && s.start === start;
/** What shows at an address when nothing is queued for it. */
const without = (id: string, start: string) => { const s: Sent | undefined = drafts.get('ui', PREFIX + id); return s && holds(s, id, start) ? shown(s.value) : start; };

/** Address → its `start` as last drawn: a file may have changed it since the draft was made. */
const starts = new Map<string, string>();
const here = (id: string) => `${getState().name}:${id}`;

/** For these fields of a send; the result is called once they have gone out. Whatever the user chose in the meantime is their last word. */
export function sentValues(fields: { key: string; rev: string; [k: string]: any }[]): () => void {
  const all = fields.filter((f) => f.start !== undefined).map(({ key: id, rev: _, ...draft }) => {
    const start = starts.get(here(id)) ?? draft.start;
    return { id, draft, was: without(id, start), sent: { value: draft.value, start, at: sentAt(id) } as Sent };
  });
  return () => {
    for (const { id, draft, was, sent } of all) {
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
  const own = useContext(Address); const keys = useKeys(own); const over = new Map<string, Sent>();
  useStable(drafts.subscribe, () => { const mine = (section: 'fields' | 'ui') => Object.entries(drafts.all(section)).filter(([id]) => itemOf(id.replace(PREFIX, '')) === itemOf(own)); return [mine('fields'), mine('ui')]; });
  const { online } = useSurface((s) => ({ online: s.online, at: s.sentAt[itemOf(own)] }));
  // What was answered ends for good: data that is put back later does not bring it back. A page that is behind cannot tell.
  useEffect(() => { for (const [id, s] of over) if (drafts.get('ui', PREFIX + id) === s) drafts.set('ui', PREFIX + id, null); });
  return {
    valueOf: (id: string, start?: unknown): string => {
      const from = text(start); const d = drafts.get('fields', id); const s: Sent | undefined = drafts.get('ui', PREFIX + id);
      starts.set(here(id), from);
      if (online && s && !holds(s, id, from)) over.set(id, s);
      return d && drafts.filled(d.value) ? shown(String(d.value)) : without(id, from);
    },
    enter: (id: string, label: string, value: unknown, start?: unknown) => {
      const words = text(value); const from = text(start);
      enterDraft('fields', id, words === without(id, from) ? null : { label, value: words || EMPTIED, start: from }, keys);
    },
  };
}
