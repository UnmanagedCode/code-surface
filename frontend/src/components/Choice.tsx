import { useId } from 'react';
import { Md, needList, useAddress, useDraft } from '@surface/kit';
import { Input } from '@surface/ui';
import { cn } from '@/lib/utils';
import { useSurface } from '@/state/page';
import { Tag, Warn } from './Tag';
export const about = {
  description: 'A question with options. `multi` allows several picks; the user can always answer in their own words or add a note.',
  example: { prompt: 'Which tests first?', detail: 'Pick any.', multi: true, options: [{ id: 'unit', label: 'Unit', description: 'Fast', recommended: true }, { id: 'e2e', label: 'End to end' }] },
};
export const check = (d: any) => (typeof d.prompt !== 'string' || !d.prompt ? '"prompt" must hold the question.' : needList(d, 'options', ['id', 'label']));
type Answer = { ref: string; picks: string[]; other: string; note: string; hash?: string };
export default function Choice({ data }: { data: any }) {
  const ref = useAddress();
  const id = useId();
  const q = useSurface((s) => s.questions[ref] ?? null);
  const [a, setA] = useDraft<Answer>('answers', ref);
  const cur = a ?? { ref, picks: [], other: '', note: '' };
  // The hash is what the user saw when answering; the server refuses an answer to a question that has changed since.
  const put = (patch: Partial<Answer>) => {
    const next = { ...cur, ...patch, hash: q?.hash };
    setA(next.picks.length || next.other || next.note ? next : null);
  };
  const picked = cur.picks.filter((id) => data.options.some((o: any) => o.id === id));
  const pick = (id: string) => put({ picks: data.multi ? (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]) : picked.includes(id) ? [] : [id], ...(data.multi ? {} : { other: '' }) });
  const stale = a && q && a.hash !== q.hash;
  // Not a fieldset: that stays beside the floating comment button all the way down. The options start below the button.
  return <div className="choice" role="group" aria-labelledby={id}><p id={id} data-prompt className="pb-2 font-semibold">{data.prompt}</p>
    {data.detail && <Md text={data.detail} className="mb-2" />}
    {q?.answered && <p className="mb-2 text-sm text-muted-foreground">{q.said ? <>You answered: <strong>{q.said}</strong></> : 'Answered in chat.'}</p>}
    {q?.problem && !q.answered && <Warn>{q.problem}</Warn>}
    {stale && <Warn>This question changed after you answered it. Pick again.</Warn>}
    <div className="clear-right grid gap-2">{data.options.map((o: any) => <label key={o.id} className={cn('option flex cursor-pointer gap-2.5 rounded-lg border px-3 py-2.5', picked.includes(o.id) && 'border-primary bg-accent')} data-ref={`${ref}/${o.id}`} data-label={o.label}>
      <input className="mt-1 size-4.5 flex-none accent-primary" type={data.multi ? 'checkbox' : 'radio'} name={ref} checked={picked.includes(o.id)} disabled={q?.answered} onChange={() => {}} onClick={() => pick(o.id)} />
      <span className="min-w-0"><strong className="font-semibold">{o.label}</strong>{o.recommended && <> <Tag tone="ok">Recommended</Tag></>}{o.description && <Md text={o.description} className="text-sm text-muted-foreground" />}</span></label>)}</div>
    {!q?.answered && <Input className="mt-2" type="text" placeholder="Something else…" aria-label={`Your own answer to ${data.prompt}`} value={cur.other} onChange={(e) => put({ other: e.target.value, ...(data.multi ? {} : { picks: e.target.value ? [] : picked }) })} />}
    {!q?.answered && picked.length > 0 && <Input className="mt-2" type="text" placeholder="Add a note (optional)" aria-label={`Note on ${data.prompt}`} value={cur.note} onChange={(e) => put({ note: e.target.value })} />}
  </div>;
}
