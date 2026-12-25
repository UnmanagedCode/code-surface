// Values that a component shows and the user changes, such as a slider or the column of a card. A draft ends with its send, but
// the page must go on showing what was sent until the conductor answers it: that is kept as a `ui` draft, `sent:<address>`.
import { useContext } from 'react';
import { Address } from '@/runtime/host';
import { itemOf } from '../../../shared/names.js';
import * as drafts from './drafts';
import { enter as enterDraft, useKeys } from './entries';
import { getState, useStable, useSurface, type ServerState } from './page';

/** `at` and `key`: when the item had been sent, and its content key, before the value went out. */
type Sent = { value: string; at?: number; key?: string };
const PREFIX = 'sent:';
/** A draft without words is not sent, so an emptied field goes out in these. */
const EMPTIED = '(empty)';
const shown = (words: string) => (words === EMPTIED ? '' : words);
const holds = (s: Sent | undefined, id: string, { items, sentAt }: Pick<ServerState, 'items' | 'sentAt'>) => { const name = itemOf(id); return !!s && !!items[name] && s.at === sentAt[name] && s.key === items[name].keys[name]; };

/** What of these fields the page goes on showing once they have gone out. Called before the send: an update may come before its reply. */
export function sentValues(fields: { key: string; [k: string]: any }[]): () => void {
  const { items, sentAt } = getState();
  const all = fields.filter((f) => f.stays).map(({ key: id, value }): [string, Sent] => [PREFIX + id, { value, at: sentAt[itemOf(id)], key: items[itemOf(id)]?.keys[itemOf(id)] }]);
  return () => { for (const [id, s] of all) drafts.set('ui', id, s); };
}
/** Ends what was sent on an item that is another one now. Content that is put back later does not bring it back. */
export function endSent(next: ServerState) {
  for (const [id, s] of Object.entries(drafts.all('ui'))) {
    if (!id.startsWith(PREFIX)) continue;
    const at = id.slice(PREFIX.length);
    if (!next.items[itemOf(at)]?.waiting && !holds(s, at, next)) drafts.set('ui', id, null);
  }
}

/** For components: see `@surface/kit`. */
export function useValues() {
  const own = useContext(Address); const keys = useKeys(own);
  useStable(drafts.subscribe, () => { const mine = (section: 'fields' | 'ui') => Object.entries(drafts.all(section)).filter(([id]) => itemOf(id.replace(PREFIX, '')) === itemOf(own)); return [mine('fields'), mine('ui')]; });
  useSurface((s) => [s.sentAt[itemOf(own)], s.items[itemOf(own)]?.keys[itemOf(own)]]);
  const without = (id: string, start: unknown) => { const s = drafts.get('ui', PREFIX + id); return holds(s, id, getState()) ? shown(s.value) : String(start ?? ''); };
  return {
    valueOf: (id: string, start?: unknown): string => { const d = drafts.get('fields', id); return d ? shown(String(d.value)) : without(id, start); },
    enter: (id: string, label: string, value: unknown, start?: unknown) => {
      const words = String(value ?? '');
      enterDraft('fields', id, words === without(id, start) ? null : { label, value: words || EMPTIED, stays: true }, keys);
    },
  };
}
