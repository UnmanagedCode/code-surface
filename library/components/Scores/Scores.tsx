import { Card, Inline, needList, Part, useAddress, useSurface, useValues } from '@surface/kit';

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

// As the selects of the kind `form` look.
const SELECT = 'h-9 min-w-16 rounded-md border border-input bg-background px-2 text-base font-normal shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50 md:text-sm dark:bg-input/30';
const CELL = 'border-b p-1 text-left';
// The names of the options stay while the criteria scroll under them, above the marks and buttons of the other cells.
const NAME = `${CELL} sticky left-0 z-2 bg-card pl-2.5`;

export default function Scores({ data, title }) {
  const at = useAddress(); const closed = useSurface((s) => s.finished);
  const { valueOf, enter } = useValues();
  const { max, criteria, options } = data;
  // What the data gives, for every read and change of a value: without it, what was sent does not show.
  const weightOf = (c) => ({ id: `${at}/${c.id}`, label: `Weight of ${c.label}`, start: c.weight ?? 1, upTo: 10 });
  const scoreOf = (o, c) => ({ id: `${at}/${o.id}/${c.id}`, label: `${o.title}, ${c.label}`, start: Object.hasOwn(o.scores ?? {}, c.id) ? o.scores[c.id] ?? undefined : undefined, upTo: max });
  const read = ({ id, start }) => valueOf(id, start);
  const pick = (field) => {
    const { id, label, start, upTo } = field; const value = read(field);
    // What was picked stays in the list when the scale changes.
    const list = new Set([...(start === undefined ? [''] : []), ...Array.from({ length: upTo + 1 }, (_, i) => String(i)), value]);
    return <select aria-label={label} value={value} disabled={closed} onChange={(e) => enter(id, label, e.target.value, start)} className={SELECT}>{[...list].map((v) => <option key={v} value={v}>{v || '–'}</option>)}</select>;
  };
  const weights = criteria.map((c) => Number(read(weightOf(c))));
  const sum = weights.reduce((a, b) => a + b, 0);
  // To one decimal, so that what is tagged as highest is what reads as highest.
  const totals = options.map((o) => {
    const scores = criteria.map((c) => read(scoreOf(o, c)));
    if (!sum || scores.some((s) => s === '' || Number(s) > max)) return null;
    return Math.round(scores.reduce((t, s, i) => t + Number(s) * weights[i], 0) / sum * 10) / 10;
  });
  const best = Math.max(...totals.filter((t) => t !== null));
  return <Card title={title}>
    {/* Room around the table for the marks, which stand outside their part and would be cut off; on the left, the names give it.
        The scroll padding brings a focused select out from under the names. */}
    <div className="-mx-2.5 scroll-pl-48 overflow-x-auto pt-2.5 pr-2.5 pb-1 sm:scroll-pl-68">
      <table className="w-full border-separate border-spacing-0">
        <thead><tr className="align-bottom">
          <th scope="col" className={NAME}><span className="sr-only">Option</span></th>
          <th scope="col" className={`${CELL} px-2 pb-3 whitespace-nowrap`}>Total <span className="block text-xs font-normal text-muted-foreground">out of {max}</span></th>
          {criteria.map((c, i) => <th key={c.id} scope="col" className={CELL}><Part id={c.id} label={c.label} className="max-w-52 min-w-44 p-2">
            {c.label}
            <span className="clear-right mt-1 flex items-center gap-1.5 text-xs font-normal whitespace-nowrap text-muted-foreground">Weight {pick(weightOf(c))} {sum ? `${Math.round(weights[i] / sum * 100)}%` : '–'}</span>
          </Part></th>)}
        </tr></thead>
        <tbody>{options.map((o, i) => <tr key={o.id}>
          <th scope="row" className={NAME}><Part id={o.id} label={o.title} className="max-w-40 min-w-40 p-2 sm:max-w-60"><Inline text={o.title} /></Part></th>
          <td className={`${CELL} px-2 whitespace-nowrap tabular-nums`}><strong className="text-lg">{totals[i] ?? '–'}</strong>
            {totals[i] === best && <span className="block w-fit rounded-full border border-current px-2 text-xs font-semibold text-success">Highest</span>}</td>
          {criteria.map((c) => <td key={c.id} className={`${CELL} px-3`}>{pick(scoreOf(o, c))}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </Card>;
}
