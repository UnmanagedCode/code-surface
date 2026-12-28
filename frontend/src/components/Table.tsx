import { needList, useAddress, useDraft } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { words } from '@/runtime/data';
import { useMarked } from '@/runtime/host';
import * as drafts from '@/state/drafts';
import { useEntry, useFinished, useKeys, useOldTicks } from '@/state/entries';
import { usePlace } from '@/state/marks';
import { useComment } from './CommentBox';
import { Warn } from './Tag';
export const about = {
  description: 'Rows the user can sort, comment on and, with `tick`, tick; ticked rows come with the next message.',
  // An entry of `rows` has a key for each id in `columns`.
  keyed: { rows: 'columns' },
  example: { tick: true, columns: [{ id: 'name', label: 'Risk' }, { id: 'days', label: 'Days' }], rows: [{ id: 'lock', name: 'Lock-in', days: 3 }, { id: 'loss', name: 'Data loss', days: 1 }] },
};
export const fields = { tick: 'flag', columns: [{ id: 'text', label: 'text' }], rows: 'any' };
export const check = (d: any) => needList(d, 'columns', ['id', 'label']) ?? (d.columns.length ? needList(d, 'rows') : '"columns" must not be empty.');
type Row = { id: string; [k: string]: unknown };
type Sort = { col: string; down: boolean };
const cmp = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : words(a).localeCompare(words(b), undefined, { numeric: true }));
const cell = 'border-b px-2.5 py-1.5 align-top';
/** A column with prose gets room for a few words a line, any other stays on one; the table scrolls when they do not fit side by side. */
const widthOf = (rows: Row[], id: string) => (rows.some((r) => words(r[id]).length > 24) ? 'min-w-44' : 'whitespace-nowrap');
/** A column of numbers is right-aligned, header and cells alike; every other column is left-aligned. */
const sideOf = (rows: Row[], id: string) => {
  const values = rows.map((r) => r[id]).filter((v) => v !== null && v !== undefined && v !== '');
  return values.length > 0 && values.every((v) => typeof v === 'number') ? 'text-right tabular-nums' : 'text-left';
};
/** A row is called by the first cell that shows something. */
const nameOf = (r: Row, columns: { id: string }[]) => columns.map((c) => words(r[c.id]).trim()).find(Boolean) ?? r.id;
export default function Table({ data }: { data: any }) {
  const ref = useAddress(); const closed = useFinished(); const old = useOldTicks(ref);
  const [sort, setSort] = useDraft<Sort>('ui', `sort:${ref}`);
  const sides: string[] = data.columns.map((c: any) => cn(sideOf(data.rows, c.id), widthOf(data.rows, c.id)));
  const rows: Row[] = sort ? [...data.rows].sort((a, b) => cmp(a[sort.col], b[sort.col]) * (sort.down ? -1 : 1)) : data.rows;
  const by = (id: string) => setSort(sort?.col === id ? (sort.down ? null : { col: id, down: true }) : { col: id, down: false });
  return <><div className="@container overflow-x-auto"><table className="w-full border-collapse"><thead><tr>{data.tick && <th className={cn(cell, 'w-px')} />}
    {data.columns.map((c: any, i: number) => <th key={c.id} className={cn(cell, sides[i])} aria-sort={sort?.col === c.id ? (sort!.down ? 'descending' : 'ascending') : 'none'}><button type="button" className="min-h-8 cursor-pointer font-semibold [text-align:inherit]" onClick={() => by(c.id)}>{c.label}{sort?.col === c.id ? (sort!.down ? ' ↓' : ' ↑') : ''}</button></th>)}<th className={cn(cell, side)} /></tr></thead>
    <tbody>{rows.map((r) => <Line key={r.id} r={r} data={data} sides={sides} closed={closed} />)}</tbody></table></div>
    {!closed && old.map((d) => <Warn key={d.key}>“{d.label}” changed or was removed after you ticked it. Tick it again if it still holds. <Button type="button" variant="outline" size="sm" onClick={() => drafts.set('ticks', d.key, null)}>Discard</Button></Warn>)}</>;
}
/** The comment buttons stay in view while a wide table scrolls under them. */
const side = 'table-side sticky right-0 w-px bg-card p-0';
function Line({ r, data, sides, closed }: { r: Row; data: any; sides: string[]; closed: boolean }) {
  const ref = `${useAddress()}/${r.id}`; const name = nameOf(r, data.columns); const key = useKeys(ref)[ref];
  const { button, box } = useComment(ref, name); const { value: ticked, set } = useEntry('ticks', ref); const { marks, ...place } = usePlace(ref, useMarked());
  return <><tr className={cn('row', marks)} {...place} data-ref={ref} data-label={name}>
      {/* A new box for another version of the row, so that a press that began on the old one does nothing. */}
      {data.tick && <td className={cn(cell, 'w-px')}><input key={key} className="size-4.5 accent-primary" type="checkbox" aria-label={`Tick ${name}`} checked={!!ticked} disabled={closed} onChange={() => set(ticked ? null : { ref, label: name })} /></td>}
      {data.columns.map((col: any, i: number) => <td key={col.id} className={cn(cell, sides[i])}>{words(r[col.id])}</td>)}
      <td className={cn('border-b', side)}>{button}</td></tr>
    {box && <tr data-ui><td className="border-b p-2" colSpan={data.columns.length + 2}><div className="sticky left-2 w-[calc(100cqw-1rem)]">{box}</div></td></tr>}</>;
}
