import { needList, useAddress, useDraft } from '@surface/kit';
import { Textarea } from '@surface/ui';
import { MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
export const about = {
  description: 'Rows the user can sort, comment on and, with `tick`, tick; ticked rows come with the next message.',
  example: { tick: true, columns: [{ id: 'name', label: 'Risk' }, { id: 'days', label: 'Days' }], rows: [{ id: 'lock', name: 'Lock-in', days: 3 }, { id: 'loss', name: 'Data loss', days: 1 }] },
};
export const check = (d: any) => needList(d, 'columns', ['id', 'label']) ?? (d.columns.length ? needList(d, 'rows') : '"columns" must not be empty.');
type Row = { id: string; label?: string; [k: string]: unknown };
type Sort = { col: string; down: boolean };
type Ticks = { ref: string; label: string; ids: string[]; rows: string[] };
const cmp = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));
const cell = 'border-b px-2.5 py-1.5 align-top';
/** A column of numbers is right-aligned, header and cells alike; every other column is left-aligned. */
const sideOf = (rows: Row[], id: string) => {
  const values = rows.map((r) => r[id]).filter((v) => v !== null && v !== undefined && v !== '');
  return values.length > 0 && values.every((v) => typeof v === 'number') ? 'text-right tabular-nums' : 'text-left';
};
export default function Table({ data, title }: { data: any; title?: string }) {
  const ref = useAddress();
  const [sort, setSort] = useDraft<Sort>('ui', `sort:${ref}`);
  const [draft, setTicks] = useDraft<Ticks>('ticks', ref);
  const ids = draft?.ids ?? [];
  const sides: string[] = data.columns.map((c: any) => sideOf(data.rows, c.id));
  const name = (r: Row) => String(r.label ?? r[data.columns[0].id] ?? r.id);
  const rows: Row[] = sort ? [...data.rows].sort((a, b) => cmp(a[sort.col], b[sort.col]) * (sort.down ? -1 : 1)) : data.rows;
  const tick = (r: Row) => {
    const next = ids.includes(r.id) ? ids.filter((x) => x !== r.id) : [...ids, r.id];
    setTicks(next.length ? { ref, label: title ?? ref, ids: next, rows: data.rows.filter((x: Row) => next.includes(x.id)).map(name) } : null);
  };
  const by = (id: string) => setSort(sort?.col === id ? (sort.down ? null : { col: id, down: true }) : { col: id, down: false });
  return <div className="overflow-x-auto"><table className="w-full border-collapse"><thead><tr>{data.tick && <th className={cn(cell, 'w-px')} />}
    {data.columns.map((c: any, i: number) => <th key={c.id} className={cn(cell, sides[i])} aria-sort={sort?.col === c.id ? (sort!.down ? 'descending' : 'ascending') : 'none'}><button type="button" className="min-h-8 cursor-pointer font-semibold" onClick={() => by(c.id)}>{c.label}{sort?.col === c.id ? (sort!.down ? ' ↓' : ' ↑') : ''}</button></th>)}<th className={cn(cell, 'w-px p-0')} /></tr></thead>
    <tbody>{rows.map((r) => <Line key={r.id} r={r} name={name(r)} data={data} sides={sides} on={ids.includes(r.id)} tick={() => tick(r)} />)}</tbody></table></div>;
}
const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function Line({ r, name, data, sides, on, tick }: { r: Row; name: string; data: any; sides: string[]; on: boolean; tick: () => void }) {
  const at = `${useAddress()}/${r.id}`;
  const [c, setC] = useDraft('comments', at);
  return <><tr className="row" data-ref={at} data-label={name}>{data.tick && <td className={cn(cell, 'w-px')}><input className="size-4.5 accent-primary" type="checkbox" aria-label={`Tick ${name}`} checked={on} onChange={tick} /></td>}
      {data.columns.map((col: any, i: number) => <td key={col.id} className={cn(cell, sides[i])}>{show(r[col.id])}</td>)}
      <td className="w-px border-b p-0"><button type="button" className={cn('comment-btn', c && 'on')} data-ui aria-label={`Comment on ${name}`} onClick={() => setC(c ? (c.text ? c : null) : { ref: at, label: name, text: '' })}><MessageSquare aria-hidden /></button></td></tr>
    {c && <tr data-ui><td className="border-b p-2" colSpan={data.columns.length + 2}><Textarea rows={2} aria-label={`Your comment on ${name}`} placeholder={`Comment on ${name}`} value={c.text} onChange={(e) => setC({ ...c, text: e.target.value })} /></td></tr>}</>;
}
