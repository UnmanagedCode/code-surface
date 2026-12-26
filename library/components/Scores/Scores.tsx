import { Card, Inline, needList, Part, useAddress, useQueue, useSurface, useValues } from '@surface/kit';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
export const fields = { max: 'text', criteria: [{ id: 'text', label: 'text', weight: 'text' }], options: [{ id: 'text', title: 'text', scores: 'any' }] };

const isWhole = (v, from, to) => Number.isInteger(v) && v >= from && v <= to;

export function check(data) {
  const missing = needList(data, 'criteria', ['id', 'label']) ?? needList(data, 'options', ['id', 'title']);
  if (missing) return missing;
  const { max, criteria, options } = data;
  if (!criteria.length || !options.length) return '"criteria" and "options" each need at least one entry.';
  if (!isWhole(max, 2, 10)) return `"max" is ${JSON.stringify(max)}. Give the highest score there is, a whole number from 2 to 10, such as 5.`;
  const ids = criteria.map((c) => c.id);
  for (const c of criteria) if (c.weight !== undefined && !isWhole(c.weight, 0, 10)) return `The "weight" of the criterion "${c.id}" is ${JSON.stringify(c.weight)}. Give a whole number from 0 to 10, or leave it out for 1.`;
  for (const { id, scores = {} } of options) {
    if (ids.includes(id)) return `The id "${id}" names both an option and a criterion. Give one of them another id.`;
    if (!scores || typeof scores !== 'object' || Array.isArray(scores)) return `The "scores" of the option "${id}" must be an object, from the id of a criterion to a score.`;
    for (const [k, v] of Object.entries(scores)) {
      if (!ids.includes(k)) return `"scores" of the option "${id}" names "${k}", which is not among the "criteria". Their ids are ${ids.map((i) => `"${i}"`).join(', ')}.`;
      if (v !== null && !isWhole(v, 0, max)) return `The score of the option "${id}" for "${k}" is ${JSON.stringify(v)}. Give a whole number from 0 to ${max}, or leave it out.`;
    }
  }
  return null;
}

// As the selects of the kind `form` look. The scroll margin brings a focused one out from under what stays at the top.
const SELECT = 'h-9 min-w-16 scroll-mt-40 rounded-md bg-background px-2 text-base font-normal shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50 md:text-sm dark:bg-input/30';
// A narrow card shows one block per option, a wide one a table: rows of options, columns of criteria.
const CELL = 'p-1 text-left @4xl:table-cell @4xl:border-b';
// Stays in view: at the top of a narrow card while the block of an option scrolls, at the left of a wide one while the criteria do.
const STAYS = `${CELL} sticky top-0 z-2 border-b bg-card pt-2.5 @4xl:left-0`;

export default function Scores({ data, title }) {
  const at = useAddress(); const closed = useSurface((s) => s.finished);
  const { valueOf, enter } = useValues();
  const unsent = new Set(useQueue().entries.filter((e) => !closed && e.section === 'fields').map((e) => e.key));
  const { max, criteria, options } = data;
  // What the data gives, for every read and change of a value: without it, what was sent does not show.
  const weightOf = (c) => ({ id: `${at}/${c.id}`, label: `Weight of ${c.label}`, start: c.weight ?? 1, upTo: 10 });
  const scoreOf = (o, c) => ({ id: `${at}/${o.id}/${c.id}`, label: `${o.title}, ${c.label}`, start: Object.hasOwn(o.scores ?? {}, c.id) ? o.scores[c.id] ?? undefined : undefined, upTo: max });
  const read = ({ id, start }) => valueOf(id, start);
  const pick = (field) => {
    const { id, label, start, upTo } = field; const value = read(field);
    // What was picked stays in the list when the scale changes.
    const list = new Set([...(start === undefined ? [''] : []), ...Array.from({ length: upTo + 1 }, (_, i) => String(i)), value]);
    return <span className="inline-flex flex-col items-start">
      <select aria-label={label} value={value} disabled={closed} onChange={(e) => enter(id, label, e.target.value, start)} className={`${SELECT} ${unsent.has(id) ? 'border-2 border-dashed border-warning' : 'border border-input'}`}>{[...list].map((v) => <option key={v} value={v}>{v || '–'}</option>)}</select>
      {unsent.has(id) && <span className="text-xs font-semibold text-foreground">Not sent</span>}
      {Number(value) > upTo && <span className="text-xs font-semibold text-destructive">Above {upTo}</span>}
    </span>;
  };
  const weights = criteria.map((c) => Number(read(weightOf(c))));
  const sum = weights.reduce((a, b) => a + b, 0);
  // To one decimal, so that what is tagged as highest is what reads as highest.
  const totals = options.map((o) => {
    const scores = criteria.map((c) => read(scoreOf(o, c)));
    if (!sum || scores.some((s) => s === '' || Number(s) > max)) return null;
    return Math.round(scores.reduce((t, s, i) => t + Number(s) * weights[i], 0) / sum * 10) / 10;
  });
  // None is the highest while one of them has no total.
  const best = totals.includes(null) ? undefined : Math.max(...totals);
  return <Card title={title}><div className="@container">
    {/* Room around the table for the marks, which stand outside their part and would be cut off.
        The scroll padding brings a focused select out from under the names. */}
    <div className="@4xl:-mx-2.5 @4xl:scroll-pl-68 @4xl:overflow-x-auto @4xl:pt-2.5 @4xl:pr-2.5 @4xl:pb-1">
      <table className="block w-full @4xl:table @4xl:border-separate @4xl:border-spacing-0">
        <thead className="block @4xl:table-header-group"><tr className="block @4xl:table-row @4xl:align-bottom">
          {/* A weight changes every total, so a narrow card lists them above the weights. */}
          <th className={`${STAYS} block`}><span className="block max-h-32 overflow-y-auto text-sm font-normal @4xl:hidden">
            <span className="mr-3 text-muted-foreground">Totals out of {max}</span>
            {options.map((o, i) => <span key={o.id} className="mr-3 inline-flex max-w-full gap-1 align-bottom"><span className="max-w-32 truncate"><Inline text={o.title} /></span><strong>{totals[i] ?? '–'}</strong></span>)}
          </span></th>
          <th scope="col" className={`${CELL} hidden px-2 pb-3 whitespace-nowrap`}>Total <span className="block text-xs font-normal text-muted-foreground">out of {max}</span></th>
          {criteria.map((c, i) => <th key={c.id} scope="col" className={`${CELL} block`}><Part id={c.id} label={c.label} className="p-2 @4xl:max-w-52 @4xl:min-w-48">
            {c.label}
            <span className="mt-1 flex items-start gap-1.5 text-xs font-normal whitespace-nowrap text-muted-foreground"><span className="leading-9">Weight</span> {pick(weightOf(c))} <span className="leading-9">{sum ? `${Math.round(weights[i] / sum * 100)}%` : '–'}</span></span>
          </Part></th>)}
        </tr></thead>
        {/* An open comment box would fill a narrow screen if it stayed at the top: then the total stays alone, in a row of its own with the name. */}
        <tbody className="block @4xl:table-row-group">{options.map((o, i) => <tr key={o.id} className="group mt-4 flex flex-wrap @4xl:table-row">
          <th scope="row" className={`${STAYS} min-w-0 flex-1 @max-4xl:has-[textarea]:static @max-4xl:has-[textarea]:basis-full @4xl:pl-2.5`}><Part id={o.id} label={o.title} className="p-2 @4xl:max-w-60 @4xl:min-w-40"><Inline text={o.title} /></Part></th>
          <td className={`${STAYS} px-2 text-right whitespace-nowrap tabular-nums @max-4xl:group-has-[textarea]:basis-full @4xl:static @4xl:text-left`}>
            <span className="float-left hidden max-w-3/5 truncate font-semibold @max-4xl:group-has-[textarea]:block"><Inline text={o.title} /></span>
            <strong className="text-lg">{totals[i] ?? '–'}</strong>
            <span className="block text-xs text-muted-foreground @4xl:hidden">out of {max}</span>
            {totals[i] === best && <span className="ml-auto block w-fit rounded-full border border-current px-2 text-xs font-semibold text-success @4xl:ml-0">Highest</span>}</td>
          {criteria.map((c) => <td key={c.id} className={`${CELL} flex basis-full items-center gap-2 px-3`}>
            <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere] @4xl:hidden">{c.label}</span>{pick(scoreOf(o, c))}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </div></Card>;
}
