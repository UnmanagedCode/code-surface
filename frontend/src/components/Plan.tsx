import { useState } from 'react';
import { checkParts, Inline, Md, needList, Part, Parts, useAddress } from '@surface/kit';
import { Button } from '@surface/ui';
import { cn } from '@/lib/utils';
import { actions } from '@/state/actions';
import { usePending } from '@/state/hooks';
import { useSurface } from '@/state/page';
import { Tag, Warn } from './Tag';
export const about = {
  description: 'Steps the user approves or sends back with comments. `basis` says how you know. It can be approved only when sent in a surface block inside a plan (ExitPlanMode).',
  example: {
    summary: 'Three steps, no downtime.',
    items: [{ id: 'schema', title: 'Add the schema', detail: 'One table.', verified: true, basis: 'Ran it on a copy' }, { id: 'switch', title: 'Switch the reader', detail: 'Behind a flag.' }],
  },
};
export const check = (d: any) => needList(d, 'items', ['id', 'title']) ?? checkParts(d);
export default function Plan({ data }: { data: any }) {
  const item = useAddress();
  const plan = useSurface((s) => s.plans[item] ?? null);
  const finished = useSurface((s) => s.finished);
  const p = usePending();
  const [busy, setBusy] = useState(false);
  const n = p.comments.length + p.answers.length + p.ticks.length + p.fields.length + (p.text.trim() ? 1 : 0);
  const act = async (action: 'approve' | 'reject') => { setBusy(true); try { await actions.submit({ action, toolUseId: plan!.toolUseId, item }); } finally { setBusy(false); } };
  const doubtful = data.items.filter((i: any) => i.verified !== true).length;
  const off = busy || finished || !plan || !!plan.problem;
  const noun = n === 1 ? 'note' : 'notes';
  return <>{data.summary && <Md text={data.summary} />}
    {doubtful > 0 && <Warn>{doubtful} of {data.items.length} items are not verified.</Warn>}
    <div>{data.items.map((i: any) => <Part key={i.id} id={i.id} label={i.title} className={cn('step my-3 border-l-3 px-3 py-1.5', i.verified === true ? 'border-success' : 'unverified border-dashed border-warning bg-warning/10')}>
      <h3 className="mb-2 font-semibold"><Inline text={i.title} /> {i.verified === true ? <Tag tone="ok">Verified</Tag> : <Tag tone="warn">Unverified</Tag>}</h3>
      {i.detail && <Md text={i.detail} />}{i.basis && <p className="mt-1 text-sm text-muted-foreground">Basis: <Inline text={i.basis} /></p>}</Part>)}</div>
    <Parts parts={data.parts} />
    <div className="decide mt-4 flex flex-wrap gap-2 border-t pt-4 [&>p]:my-0 [&>p]:basis-full">
      {!plan && <p className="text-sm text-muted-foreground">This has not been submitted as a plan, so there is nothing to approve yet. You can comment on it.</p>}
      {plan?.problem && <Warn>{plan.problem}</Warn>}
      <Button type="button" disabled={off} onClick={() => act('approve')}>{n ? `Approve with ${n} ${noun}` : 'Approve'}</Button>
      <Button type="button" variant="outline" disabled={off} onClick={() => act('reject')}>{n ? `Send back with ${n} ${noun}` : 'Send back'}</Button>
      {plan && <details className="basis-full"><summary className="cursor-pointer py-1 text-sm">Full plan text</summary><Md text={plan.text} /></details>}
    </div></>;
}
