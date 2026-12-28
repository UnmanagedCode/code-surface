import { useLayoutEffect, useState } from 'react';
import { Card, needList, Part, useAddress, useDraft, useKept, useMark } from '@surface/kit';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen. `check` judges the rows.
// Each holds 'text' (also a number), 'flag' (true or false), 'any', { one: [words] }, [a list of one of these] or fields again.
// There is no 'number': for what must be one, write 'any' and check it in `check`.
export const fields = { type: 'text', x: 'text', unit: 'text', series: [{ id: 'text', label: 'text' }], rows: 'any' };

const MOST_ROWS = 1000;
// Told apart by dash as well as by colour. Not `warning`: it is hard to tell from `primary`, and means that something waits.
const LOOKS = [{ text: 'text-primary', fill: 'bg-primary' }, { text: 'text-info', fill: 'bg-info', dash: '7 4' }, { text: 'text-foreground', fill: 'bg-foreground', dash: '2 3' }, { text: 'text-muted-foreground', fill: 'bg-muted-foreground', dash: '10 3 2 3' }];

export function check(data) {
  const { type, x, series, rows } = data;
  if (type !== 'lines' && type !== 'bars') return `"type" is ${JSON.stringify(type)}. It can be "lines" or "bars".`;
  if (typeof x !== 'string' || !x) return '"x" must name the field of a row that holds its label, such as "hour".';
  const missing = needList(data, 'series', ['id', 'label']) ?? needList(data, 'rows');
  if (missing) return missing;
  if (!series.length || series.length > LOOKS.length) return `"series" has ${series.length} entries. Give 1 to ${LOOKS.length}, and put more in a chart of their own.`;
  if (rows.length > MOST_ROWS) return `"rows" has ${rows.length} entries, more than ${MOST_ROWS}. Send fewer, such as one per hour, or draw them with \`useLibrary\` in a component of your own.`;
  const ids = new Set(); const twice = rows.find((r) => ids.size === ids.add(r.id).size); // rows from a file have not been checked for it
  if (twice) return `The id "${twice.id}" is used twice in "rows". Give each row its own.`;
  const known = ['id', x, ...series.map((s) => s.id)];
  for (const r of rows) {
    if (!(typeof r[x] === 'string' && r[x].trim()) && !Number.isFinite(r[x])) return `The row "${r.id}" needs a text or number as "${x}", its label${r[x] === undefined ? '' : `, not ${JSON.stringify(r[x])}`}.`;
    for (const s of series) if (r[s.id] !== null && !Number.isFinite(r[s.id])) return `The row "${r.id}" ${r[s.id] === undefined ? `has no "${s.id}"` : `has ${JSON.stringify(r[s.id])} as "${s.id}"`}. Give a number without its unit, or use null where there is none.`;
    const stray = Object.keys(r).find((k) => !known.includes(k));
    if (stray) return `The row "${r.id}" has "${stray}", which the chart would not show. Add it to "series", or leave it out.`;
  }
  return null;
}

const number = (v) => v.toLocaleString('en', { maximumSignificantDigits: 15 });
const say = (v, unit) => (v === null ? '–' : `${number(v)}${unit ? ` ${unit}` : ''}`);
const nameOf = (row, x) => String(row[x]).replace(/^(\d{4}-\d\d-\d\d)T/, '$1 ');
const extent = (rows, series) => { const all = rows.flatMap((r) => series.map((s) => r[s.id])).filter((v) => v !== null); return all.length ? [Math.min(...all), Math.max(...all)] : [0, 1]; };
const WRAP = 'min-w-0 [overflow-wrap:anywhere]';

function Bars({ rows, series, x, unit }) {
  const [min, max] = extent(rows, series); const lo = Math.min(0, min); const all = Math.max(0, max) - lo || 1; const share = (v) => `${(v / all) * 100}%`;
  const bar = (r, s, i, name) => <div key={s.id} data-whole className="mt-1">
    <p className="flex flex-wrap justify-between gap-x-3"><span className={WRAP}>{name}</span><span className={`ml-auto font-semibold tabular-nums ${WRAP}`}>{say(r[s.id], unit)}</span></p>
    <div aria-hidden className="relative h-2.5"><span className="absolute inset-y-0 w-px bg-border" style={{ left: share(-lo) }} />
      {!!r[s.id] && <span data-bar className={`absolute inset-y-0 min-w-px ${r[s.id] > 0 ? 'rounded-r' : 'rounded-l'} ${LOOKS[i].fill}`} style={{ left: share(Math.min(0, r[s.id]) - lo), width: share(Math.abs(r[s.id])) }} />}</div></div>;
  const [only] = series;
  return <>{series.length === 1 && <p className={`text-sm text-muted-foreground ${WRAP}`}>{only.label}</p>}
    {rows.map((r) => <Part key={r.id} id={r.id} label={nameOf(r, x)} data-whole={series.length === 1 || undefined} className="border-t pt-4 pb-3 first-of-type:border-t-0">
      <div className="min-w-0 overflow-hidden">{series.length === 1 ? bar(r, only, 0, nameOf(r, x)) : <><h3 className={`font-semibold ${WRAP}`}>{nameOf(r, x)}</h3>{series.map((s, i) => bar(r, s, i, s.label))}</>}</div></Part>)}</>;
}

const DATE = /^\d{4}(-\d\d(-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?)?)?$/;
/** A date as a number, or NaN. A time without a zone counts as UTC, so that no clock change shifts it. */
const timeOf = (v) => {
  const s = String(v).replace(' ', 'T'); const day = s.slice(0, 10); // 30 February would be read as 2 March
  return DATE.test(s) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day) ? Date.parse(/T[\d:.]+$/.test(s) ? `${s}Z` : s) : NaN;
};
/** The rows with their place `p` along the axis, 0 to 1: numbers and dates to scale and in order, anything else evenly as sent. */
function placed(rows, x) {
  const at = rows.map((r) => (rows.every((q) => typeof q[x] === 'number') ? r[x] : timeOf(r[x]))); const lo = Math.min(...at); const hi = Math.max(...at);
  if (!(hi > lo)) return rows.map((row, i) => ({ row, p: rows.length > 1 ? i / (rows.length - 1) : 0.5 }));
  return rows.map((row, i) => ({ row, p: (at[i] - lo) / (hi - lo) })).sort((a, b) => a.p - b.p);
}
/** Round values that enclose the data, evenly apart, and how to write them. */
function scale([min, max]) {
  const span = max - min || Math.abs(max) || 1; const ten = 10 ** Math.floor(Math.log10(span / 4)); const step = [1, 2, 2.5, 5, 10].map((n) => n * ten).find((n) => n >= span / 4) ?? 10 * ten;
  const from = Math.floor(min / step); const to = Math.max(from + 1, Math.ceil(max / step)); const most = Math.max(Math.abs(from), Math.abs(to)) * step;
  const digits = Math.min(15, Math.max(1, Math.floor(Math.log10(most)) - Math.floor(Math.log10(step)) + 2));
  const write = (notation) => Array.from({ length: to - from + 1 }, (_, i) => ((from + i) * step).toLocaleString('en', { maximumSignificantDigits: digits, notation }));
  const brief = write('compact'); // 1.2M, but 1,000,000.25 rather than 1.00000025M
  return { steps: most < 1e-4 || most >= 1e15 ? write('scientific') : most >= 1e4 && brief.every((w) => w.length < 8) ? brief : write('standard'), up: (v) => (v / step - from) / (to - from) };
}
/** At most `n` points, so far apart that their labels do not touch; the first and the last are among them. */
function thin(points, n) {
  const gap = 0.9 / (n - 1); const last = points.at(-1); const out = [];
  for (const q of points) if (q === last || !out.length || (q.p - out.at(-1).p >= gap && last.p - q.p >= gap)) out.push(q);
  return out;
}
const WIDTHS = ['@2xl:hidden', 'hidden @2xl:block @5xl:hidden', 'hidden @5xl:block'];
// Told apart by shape under the axis, and in words in the list below it.
const MARKS = { waiting: { word: 'waiting on you', shape: 'w-2.5 bg-warning' }, unsent: { word: 'not sent yet', shape: 'w-2.5 border-2 border-warning bg-card' }, changed: { word: 'changed', shape: 'w-1 bg-news' }, new: { word: 'new', shape: 'w-1 bg-news' } };
const Shape = ({ is, className = '', ...rest }) => <span {...rest} className={`h-2.5 flex-none rounded-full ${MARKS[is].shape} ${className}`} />;
/** Under the axis, where a row has a mark; it tells the chart which. */
function Tick({ id, p, tell }) {
  const is = useMark(`${useAddress()}/${id}`);
  // One that holds something unsent stays in the list if it was there, and does not join it: nothing moves while the user types.
  useLayoutEffect(() => tell((all) => ((all[id]?.is ?? null) === is ? all : { ...all, [id]: { is, listed: is === 'unsent' ? !!all[id]?.listed : !!is } })), [is]);
  return is && <Shape is={is} data-tick={is} aria-hidden className="absolute top-0.5 -translate-x-1/2" style={{ left: `${p * 100}%` }} />;
}
const MOST_NEWS = 3; // so many changed rows are named, and every one that waits

function Lines({ rows, series, x, unit }) {
  const at = useAddress(); const [saved, save] = useDraft('ui', `row:${at}`); const [own, setOwn] = useKept('row', null); const [marks, tell] = useState({});
  const points = placed(rows, x); const { steps, up } = scale(extent(rows, series));
  const marked = (is) => points.filter((q) => marks[q.row.id]?.is === is); const unsent = marked('unsent'); const waiting = marked('waiting');
  const asks = points.filter((q) => (unsent.includes(q) && marks[q.row.id].listed) || waiting.includes(q)); const news = [...marked('changed'), ...marked('new')];
  // What was last chosen or written in here, then in another tab or before a reload, then what asks for the user, then the last.
  const { row, p } = [own, saved].map((id) => points.find((q) => q.row.id === id)).find(Boolean) ?? unsent[0] ?? waiting[0] ?? points.at(-1);
  const n = points.findIndex((q) => q.row === row); const name = nameOf(row, x); const pick = (id) => { setOwn(id); save(id); };
  useLayoutEffect(() => { if (marks[row.id]?.is === 'unsent') setOwn(row.id); }, [marks, row.id]); // also written with Point, which gives the row no focus
  const tap = (e) => { const b = e.currentTarget.getBoundingClientRect(); const to = (e.clientX - b.left) / b.width; pick(points.reduce((a, q) => (Math.abs(q.p - to) < Math.abs(a.p - to) ? q : a)).row.id); };
  const short = points.every((q) => nameOf(q.row, x).length < 6);
  const path = (id, lone) => points.map((q, i) => {
    const [before, v, after] = [i - 1, i, i + 1].map((k) => points[k]?.row[id] ?? null); const xy = `${(q.p * 1000).toFixed(1)} ${(1000 - up(v) * 1000).toFixed(1)}`;
    return v === null ? '' : lone ? (before === null && after === null ? `M${xy}h0` : '') : `${before === null ? 'M' : 'L'}${xy}`;
  }).join('');
  return <div className="@container">
    {unit && <p className={`mb-3 text-sm text-muted-foreground ${WRAP}`}>{unit}</p>}
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1 pt-1 text-xs text-muted-foreground">
      <div aria-hidden data-axis data-whole className="flex h-52 flex-col-reverse justify-between tabular-nums">{steps.map((s, i) => <span key={i} className="flex h-0 items-center justify-end">{s}</span>)}</div>
      <div data-plot data-whole role="img" aria-label="Plot" onClick={tap} className="relative mx-2 h-52 cursor-pointer">
        <div aria-hidden className="absolute inset-0 flex flex-col justify-between">{steps.map((s, i) => <span key={i} className="h-px bg-border" />)}</div>
        <span aria-hidden className="absolute inset-y-0 w-px bg-muted-foreground" style={{ left: `${p * 100}%` }} />
        <svg aria-hidden viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" fill="none" stroke="currentColor" strokeLinejoin="round">{series.map((s, i) => <g key={s.id} className={LOOKS[i].text}>
          <path data-line={s.id} d={path(s.id)} vectorEffect="non-scaling-stroke" strokeWidth="2" strokeDasharray={LOOKS[i].dash} /><path d={path(s.id, true)} vectorEffect="non-scaling-stroke" strokeWidth="6" strokeLinecap="round" /></g>)}</svg>
        {series.map((s, i) => row[s.id] !== null && <span key={s.id} aria-hidden className={`absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-card ${LOOKS[i].fill}`} style={{ left: `${p * 100}%`, bottom: `${up(row[s.id]) * 100}%` }} />)}
      </div>
      <div className="col-start-2">
        <div className="relative mx-2 h-3">{points.map((q) => <Tick key={q.row.id} id={q.row.id} p={q.p} tell={tell} />)}</div>
        <div aria-hidden className="mx-2 h-8">{WIDTHS.map((shown, i) => { const most = (short ? [5, 9, 13] : [3, 5, 9])[i]; return <div key={shown} className={`relative ${shown}`}>{thin(points, most).map((q) => <span key={q.row.id} data-label-x className={`absolute line-clamp-2 leading-4 [overflow-wrap:anywhere] ${q.p === 0 ? '' : q.p === 1 ? '-translate-x-full text-right' : '-translate-x-1/2 text-center'}`} style={{ left: `${q.p * 100}%`, width: `${60 / (most - 1)}%` }}>{nameOf(q.row, x)}</span>)}</div>; })}</div>
        {points.length > 1 && <input type="range" aria-label="Point to look at" aria-valuetext={`${name}: ${series.map((s) => `${s.label} ${say(row[s.id], unit)}`).join(', ')}`} min={0} max={points.length - 1} value={n} onChange={(e) => pick(points[e.target.value].row.id)}
          className="block h-9 w-full rounded-full accent-[color-mix(in_oklab,var(--primary),black_10%)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring" />}
      </div>
    </div>
    {asks.length + news.length > 0 && <div className="-mx-1 mt-1 flex h-14 items-start gap-2 overflow-x-auto p-1 text-sm [scrollbar-width:thin]">
      {[...asks, ...news.slice(0, MOST_NEWS)].map((q) => {
        const { id } = q.row; const { is } = marks[id]; const label = nameOf(q.row, x); const { word } = MARKS[is];
        // With the address of its row, which the counts in the strip go to: they give it the focus. Tab, within the card, chooses nothing.
        const enter = (e) => { if (!e.currentTarget.closest('section').contains(e.relatedTarget)) pick(id); };
        return <button key={id} type="button" data-ref={`${at}/${id}`} data-label={label} data-mark={news.includes(q) ? is : undefined} aria-label={`${label}: ${word}`} aria-pressed={q.row === row} onClick={() => pick(id)} onFocus={enter}
          className="flex h-9 max-w-full flex-none cursor-pointer items-center gap-2 rounded-md border px-2.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring aria-pressed:bg-muted"><Shape is={is} /><span className="truncate">{label}</span><span className="flex-none text-muted-foreground">{word}</span></button>;
      })}
      {news.length > MOST_NEWS && <span className="flex-none py-2 text-muted-foreground">and {news.length - MOST_NEWS} more</span>}</div>}
    <Part key={row.id} id={row.id} label={name} onFocus={() => pick(row.id)} className="mt-3 rounded-lg border bg-background p-3 pt-4">
      <h3 className={`font-semibold ${WRAP}`}>{name}</h3>
      <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1">{series.map((s, i) => <li key={s.id} className="flex max-w-full items-baseline gap-2">
        <svg aria-hidden viewBox="0 0 26 8" className={`h-2 w-6.5 flex-none ${LOOKS[i].text}`}><path d="M0 4H26" stroke="currentColor" strokeWidth="2.5" strokeDasharray={LOOKS[i].dash} /></svg>
        <span className={WRAP}>{s.label} <span className="font-semibold tabular-nums">{say(row[s.id], unit)}</span></span></li>)}</ul>
    </Part>
  </div>;
}

export default function Chart({ data, title }) {
  const View = data.type === 'bars' ? Bars : Lines;
  return <Card title={title}>{data.rows.length ? <View {...data} /> : <p className="text-muted-foreground">No rows yet.</p>}</Card>;
}
