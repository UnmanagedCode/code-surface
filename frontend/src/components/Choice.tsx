import { useId, type ReactNode } from 'react';
import { Md, needList, useAddress } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useMarked } from '@/runtime/host';
import { useSurface } from '@/state/page';
import { useEntry, useKeys } from '@/state/entries';
import { usePlace } from '@/state/marks';
import { keyAt } from '../../../shared/names.js';
import { Aged } from './CommentBox';
import { Tag, Warn } from './Tag';
export const about = {
  description: 'A question with options. `multi` allows several picks; the user can always answer in their own words or add a note.',
  example: { prompt: 'Which tests first?', detail: 'Pick any.', multi: true, options: [{ id: 'unit', label: 'Unit', description: 'Fast', recommended: true }, { id: 'e2e', label: 'End to end' }] },
};
export const fields = { prompt: 'text', detail: 'text', multi: 'flag', options: [{ id: 'text', label: 'text', description: 'text', recommended: 'flag' }] };
export const check = (d: any) => (typeof d.prompt !== 'string' || !d.prompt ? '"prompt" must hold the question.' : needList(d, 'options', ['id', 'label']));
function Option({ at, label, className, children }: { at: string; label: string; className: string; children: ReactNode }) {
  const { marks, ...place } = usePlace(at, useMarked());
  return <label className={cn(className, marks)} {...place} data-ref={at} data-label={label} data-whole>{children}</label>;
}
export default function Choice({ data }: { data: any }) {
  const ref = useAddress(); const id = useId();
  const key = keyAt(useKeys(ref), ref);
  const { answer, finished } = useSurface((s) => ({ answer: s.answered[ref] ?? null, finished: s.finished }));
  const answered = answer && answer.key === key ? answer : null; const said = answered?.said ?? null; const closed = finished || said !== null;
  const picks = useEntry('answers', ref); const own = useEntry('fields', ref); // what the user types is a draft of its own
  const picked: string[] = (answered ? answered.picks : picks.value?.picks) ?? [];
  const pick = (o: string) => {
    const next = picked.includes(o) ? picked.filter((x) => x !== o) : data.multi ? [...picked, o] : [o];
    picks.set(next.length ? { ref, picks: next, label: data.prompt, labels: data.options.filter((x: any) => next.includes(x.id)).map((x: any) => x.label) } : null);
  };
  // Not a fieldset: that stays beside the floating comment button all the way down. The options start below the button.
  return <div className="choice" role="group" aria-labelledby={id}><p id={id} data-prompt className="pb-2 font-semibold">{data.prompt}</p>
    {data.detail && <Md text={data.detail} className="mb-2" />}
    {said !== null ? <p className="mb-2 text-sm text-muted-foreground">You answered: <strong>{said}</strong></p> : finished && <p className="mb-2 text-sm text-muted-foreground">Not answered here.</p>}
    {picks.old && !closed && <Warn>This question changed after you picked {picks.old.labels?.map((l: string) => `“${l}”`).join(', ')}. Pick again if it still holds. <Button type="button" variant="outline" size="sm" onClick={() => picks.set(null)}>Discard</Button></Warn>}
    {/* New elements for another version, so that a press that began on the old one does nothing. */}
    <div key={key} className="clear-right grid grid-cols-1 gap-2">{data.options.map((o: any) => <Option key={o.id} at={`${ref}/${o.id}`} className={cn('option flex cursor-pointer gap-2.5 rounded-lg border px-3 py-2.5', picked.includes(o.id) && 'border-primary bg-accent')} label={o.label}>
      <input className="mt-1 size-4.5 flex-none accent-primary" type={data.multi ? 'checkbox' : 'radio'} name={ref} checked={picked.includes(o.id)} disabled={closed} onChange={() => {}} onClick={() => pick(o.id)} />
      <span className="min-w-0"><strong className="font-semibold">{o.label}</strong>{o.recommended && <> <Tag tone="ok">Recommended</Tag></>}{o.description && <Md text={o.description} className="text-sm text-muted-foreground" />}</span></Option>)}</div>
    {!closed && <Input className="mt-2" type="text" placeholder={picked.length ? 'Add a note (optional)' : 'Something else…'} aria-label={`Your own words on ${data.prompt}`} value={own.value?.value ?? ''} onChange={(e) => own.set(e.target.value ? { ref, label: data.prompt, value: e.target.value, answer: true } : null)} />}
    <Aged old={own.old} />
  </div>;
}
