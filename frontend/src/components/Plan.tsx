import { useState } from 'react';
import { checkParts, Inline, Md, needList, Part, Parts, useAddress } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { decide } from '@/state/actions';
import { useKeys, usePending } from '@/state/entries';
import { useSurface } from '@/state/page';
import { Tag, Warn } from './Tag';
export const about = {
  description: 'Steps the user approves or sends back with comments. `basis` says how you know. It can be approved only when sent in a surface block inside a plan (ExitPlanMode).',
  example: {
    summary: 'Three steps, no downtime.',
    items: [{ id: 'schema', title: 'Add the schema', text: 'One table.', verified: true, basis: 'Ran it on a copy' }, { id: 'switch', title: 'Switch the reader', text: 'Behind a flag.' }],
  },
};
export const fields = { summary: 'text', items: [{ id: 'text', title: 'text', text: 'text', verified: 'flag', basis: 'text' }], parts: 'any' };
export const check = (d: any) => needList(d, 'items', ['id', 'title']) ?? checkParts(d);
export default function Plan({ data }: { data: any }) {
  const item = useAddress();
  const { plan, finished } = useSurface((s) => ({ plan: s.plans[item] ?? null, finished: s.finished }));
  const key = useKeys(item)[item];
  const p = usePending();
  const [busy, setBusy] = useState(false);
  const n = p.comments.length + p.answers.length + p.ticks.length + p.fields.length + (p.text.trim() ? 1 : 0);
  const act = async (action: 'approve' | 'reject') => { setBusy(true); try { await decide({ action, toolUseId: plan!.toolUseId, item, key }); } finally { setBusy(false); } };
  const doubtful = data.items.filter((i: any) => i.verified !== true).length;
  const off = busy || !plan || !!plan.problem || plan.key !== key;
  const noun = n === 1 ? 'note' : 'notes';
  return <>{data.summary && <Md text={data.summary} />}
    {doubtful > 0 && <Warn>Not verified: {doubtful} of {data.items.length}.</Warn>}
    <div>{data.items.map((i: any) => <Part key={i.id} id={i.id} label={i.title} className={cn('step my-3 border-l-3 p-3 pt-4', i.verified === true ? 'border-success' : 'unverified border-dashed border-warning bg-warning/10')}>
      <h3 className="mb-2 font-semibold"><Inline text={i.title} /> {i.verified === true ? <Tag tone="ok">Verified</Tag> : <Tag tone="warn">Unverified</Tag>}</h3>
      {i.text && <Md text={i.text} />}{i.basis && <p className="mt-1 text-sm text-muted-foreground">Basis: <Inline text={i.basis} /></p>}</Part>)}</div>
    <Parts parts={data.parts} />
    <div className="decide mt-4 flex flex-wrap gap-2 border-t pt-4 [&>p]:my-0 [&>p]:basis-full">
      {finished ? <p className="text-sm text-muted-foreground">{plan?.problem ?? 'This plan was not decided here.'}</p> : <>
      {!plan && <p className="text-sm text-muted-foreground">This has not been submitted as a plan, so there is nothing to approve yet. You can comment on it.</p>}
      {plan?.problem && <Warn>{plan.problem}</Warn>}
      {plan?.onlyText && !plan.problem && <Warn>The steps are the same as in the plan before this one, but its full text changed.</Warn>}
      {/* New buttons for another plan, so that a press that began on the old one does nothing. */}
      <Button key={`approve ${plan?.toolUseId} ${key}`} type="button" disabled={off} onClick={() => act('approve')}>{n ? `Approve with ${n} ${noun}` : 'Approve'}</Button>
      <Button key={`reject ${plan?.toolUseId} ${key}`} type="button" variant="outline" disabled={off} onClick={() => act('reject')}>{n ? `Send back with ${n} ${noun}` : 'Send back'}</Button></>}
      {plan && <details className="min-w-0 basis-full"><summary className="cursor-pointer py-1 text-sm">Full plan text</summary><Md text={plan.text} className="[overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap" /></details>}
    </div></>;
}
