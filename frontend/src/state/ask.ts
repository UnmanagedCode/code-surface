// The user's answers to the conductor's latest AskUserQuestion: one draft per question, `answers:<question id>`, which all places that show it share.
// It belongs to that one ask, so it is not tied to a content key.
import { useContext } from 'react';
import { Address } from '@/runtime/host';
import * as drafts from './drafts';
import { getState, useStable, useSurface, type AskState } from './page';

/** `ref`: the address where it was entered last; `label`: the question; `labels`: of the picked options. */
export type AskDraft = { question: string; ref: string; picks: string[]; words: string; label: string; labels: string[] };
/** The question of the ask that cc waits on by what the page was told, or undefined. */
export function openQuestion(id: string) {
  const { ask, finished } = getState();
  return ask.waits && !finished ? ask.questions.find((q) => q.id === id) : undefined;
}
/** The addresses that show this question. */
export const placesOf = (ask: AskState, id: string) => Object.keys(ask.at).filter((ref) => ask.at[ref].includes(id));

function change(id: string, ref: string, next: (old: AskDraft | undefined, multi: boolean) => { picks?: string[]; words?: string }) {
  const q = openQuestion(id);
  if (!q) return;
  const old: AskDraft | undefined = drafts.get('answers', id);
  const { picks = old?.picks ?? [], words = old?.words ?? '' } = next(old, q.multiSelect);
  const labels = q.options.filter((o) => picks.includes(o.id)).map((o) => o.label);
  drafts.set('answers', id, picks.length || words ? { question: id, ref, picks, words, label: q.question, labels } : null);
}

/** `{ open, answerOf, pick, write }`, to draw your latest AskUserQuestion yourself: bind to `$ask`, whose questions and options have ids.
 *  `open`: you still wait on it. `answerOf(questionId)` gives `{ picked, words, said }`: the option ids and own words that are entered, and once it is answered what the user said, else ''.
 *  `pick(questionId, optionId)` picks or takes back, one or several as the question allows; `write(questionId, words)` holds own words or a note. Both do nothing once it is no longer open.
 *  An answer waits for a send of what is queued, such as `send()`. */
export function useAsk() {
  const address = useContext(Address);
  const { open, said } = useSurface((s) => ({ open: s.ask.waits && !s.finished, said: s.ask.said }));
  const entered = useStable(drafts.subscribe, () => drafts.all('answers'));
  return {
    open,
    answerOf: (id: string): { picked: string[]; words: string; said: string } => {
      const d: AskDraft | undefined = open ? entered[id] : undefined;
      return { picked: d?.picks ?? [], words: d?.words ?? '', said: said[id] ?? '' };
    },
    pick: (id: string, option: string) => change(id, address, (old, multi) => {
      if (!openQuestion(id)!.options.some((o) => o.id === option)) return {};
      const had = old?.picks ?? [];
      return { picks: had.includes(option) ? had.filter((p) => p !== option) : multi ? [...had, option] : [option] };
    }),
    write: (id: string, words: string) => change(id, address, () => ({ words })),
  };
}
