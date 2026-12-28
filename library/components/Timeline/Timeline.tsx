import { Card, Inline, Md, needList, Part } from '@surface/kit';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
// Each holds 'text' (also a number), 'flag' (true or false), 'any', { one: [words] }, [a list of one of these] or fields again.
// There is no 'number': for what must be one, write 'any' and check it in `check`.
export const fields = { events: [{ id: 'text', title: 'text', at: 'text', to: 'text', state: 'text', text: 'text' }] };

const STATES = {
  done: { word: 'Done', text: 'text-success', dot: 'border-success bg-success' },
  now: { word: 'Now', text: 'text-primary', dot: 'border-primary bg-primary' },
  planned: { word: 'Planned', text: 'text-muted-foreground', dot: 'border-muted-foreground bg-card' },
  late: { word: 'Late', text: 'text-destructive', dot: 'border-destructive bg-card' },
};

const DATE = /^\d{4}(-\d\d(-\d\d(T\d\d:\d\d(:\d\d)?)?)?)?$/;
/** A date that exists, to the year, month, day, minute or second. It is never turned into a moment, so no time zone shifts it. */
const isDate = (v) => {
  const s = String(v); const full = s + '0000-01-01T00:00:00'.slice(s.length);
  const d = new Date(`${full}Z`);
  return DATE.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(full);
};
/** Whether `to` lies before `at`, as far as both are given: March does not lie before 2 March. */
const isBefore = (to, at) => { const n = Math.min(to.length, at.length); return to.slice(0, n) < at.slice(0, n); };

export function check(data) {
  const missing = needList(data, 'events', ['id', 'title']);
  if (missing) return missing;
  for (const e of data.events) {
    if (e.at === undefined) return `The event "${e.id}" has no "at". Give its date, such as "2026-03-02".`;
    for (const key of ['at', 'to']) if (e[key] !== undefined && !isDate(e[key])) return `The "${key}" of the event "${e.id}" is ${JSON.stringify(e[key])}. Write a date as "2026", "2026-03", "2026-03-02" or "2026-03-02T07:00", without a time zone.`;
    if (e.to !== undefined && isBefore(String(e.to), String(e.at))) return `The event "${e.id}" ends before it begins: "to" is ${e.to} and "at" is ${e.at}.`;
    if (e.state !== undefined && !Object.hasOwn(STATES, e.state)) return `The "state" of the event "${e.id}" is ${JSON.stringify(e.state)}. It can be ${Object.keys(STATES).map((s) => `"${s}"`).join(', ')}, or left out.`;
  }
  return null;
}

const When = ({ at }) => <time dateTime={String(at)} className="whitespace-nowrap">{String(at).replace('T', ' ')}</time>;

export default function Timeline({ data, title }) {
  // Dates in this form sort as text.
  const events = [...data.events].sort((a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : 0));
  return <Card title={title}>
    <ol className="ml-1.5">{events.map((e) => {
      const state = STATES[e.state];
      return <Part key={e.id} as="li" id={e.id} label={e.title} className="border-l-2 pt-4 pb-3 pl-5">
        <span aria-hidden className={`pointer-events-none absolute top-5.5 -left-[7px] z-2 size-3 rounded-full border-2 ${state?.dot ?? 'border-border bg-border'}`} />
        <p className="text-sm text-muted-foreground tabular-nums"><When at={e.at} />{e.to !== undefined && <> to <When at={e.to} /></>}
          {state && <>{' '}<span className={`ml-1 inline-block rounded-full border border-current px-2 text-xs font-semibold ${state.text}`}>{state.word}</span></>}</p>
        <h3 className="font-semibold"><Inline text={e.title} /></h3>
        {e.text && <Md text={e.text} className="mt-1" />}
      </Part>;
    })}</ol>
  </Card>;
}
