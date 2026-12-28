import { checkParts, Inline, Md, needList, Part, Parts } from '@surface/kit';
import { cn } from '@/lib/utils';
import { Tag } from './Tag';
export const about = {
  description: 'Alternatives side by side on the criteria that count, one of them recommended.',
  example: {
    intro: 'Both survive a restart.',
    criteria: [{ id: 'speed', label: 'Speed' }, { id: 'ops', label: 'Upkeep' }],
    options: [
      { id: 'sqlite', title: 'SQLite', summary: 'One file.', recommended: true, values: { speed: 'Fast', ops: 'None' }, pros: ['Transactions'], cons: ['Binary file'] },
      { id: 'files', title: 'JSON files', values: { speed: 'Slow above 10k rows', ops: 'None' } },
    ],
    parts: [{ id: 'store', kind: 'choice', data: { prompt: 'Which store?', options: [{ id: 'sqlite', label: 'SQLite' }, { id: 'files', label: 'JSON files' }] } }],
  },
};
export const fields = { intro: 'text', criteria: [{ id: 'text', label: 'text' }], options: [{ id: 'text', title: 'text', summary: 'text', recommended: 'flag', values: 'any', pros: ['text'], cons: ['text'] }], parts: 'any' };
const noCriterion = (d: any) => {
  for (const o of d.options) for (const k of Object.keys(o.values ?? {})) if (!d.criteria?.some((c: any) => c.id === k)) return `"values" of the option "${o.id}" names "${k}", which is not among the "criteria".`;
  return null;
};
export const check = (d: any) => needList(d, 'options', ['id', 'title']) ?? needList(d, 'criteria', ['id', 'label'], { optional: true }) ?? noCriterion(d) ?? checkParts(d);
const Points = ({ list, mark }: { list?: string[]; mark: 'plus' | 'minus' }) => (list?.length
  ? <ul className="my-2 space-y-1">{list.map((x, i) => <li key={i} className={cn('before:font-bold', mark === 'plus' ? "before:text-success before:content-['+_']" : "before:text-destructive before:content-['−_']")}><Inline text={x} /></li>)}</ul> : null);
export default function Compare({ data }: { data: any }) {
  return <>{data.intro && <Md text={data.intro} />}
    <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">{data.options.map((o: any) => <Part key={o.id} id={o.id} label={o.title} className={cn('rounded-lg border bg-background p-3 pt-4', o.recommended && 'border-success')}>
      <h3 className="mb-2 font-semibold"><Inline text={o.title} /></h3>{o.recommended && <Tag tone="ok">Recommended</Tag>}
      {o.summary && <Md text={o.summary} className="mt-2" />}
      <dl className="my-2">{(data.criteria ?? []).filter((c: any) => o.values?.[c.id] !== undefined).map((c: any) => <div key={c.id} data-whole className="mb-2"><dt className="text-xs text-muted-foreground">{c.label}</dt><dd><Md text={o.values[c.id]} /></dd></div>)}</dl>
      <Points list={o.pros} mark="plus" /><Points list={o.cons} mark="minus" />
    </Part>)}</div>
    <Parts parts={data.parts} /></>;
}
