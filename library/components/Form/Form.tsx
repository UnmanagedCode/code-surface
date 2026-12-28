import { useId } from 'react';
import { Card, needList, Part, useAddress, useSurface, useValues } from '@surface/kit';
import { Input } from '@surface/ui';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
// Each holds 'text' (also a number), 'flag' (true or false), 'any', { one: [words] }, [a list of one of these] or fields again.
// There is no 'number': for what must be one, write 'any' and check it in `check`.
export const fields = { fields: [{ id: 'text', label: 'text', type: 'text', min: 'text', max: 'text', step: 'text', unit: 'text', value: 'any', options: ['text'] }] };

const TYPES = ['text', 'number', 'slider', 'date', 'pick', 'yes-no'];
const isDate = (v) => { const d = new Date(`${v}T00:00Z`); return /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); };
/** Whether a control that counts from `min` can stand at it. */
const isStep = (v, min = 0, step) => { const n = (v - min) / step; return Math.abs(n - Math.round(n)) < 1e-6; };
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** What only some types show. */
const TAKES = { min: ['number', 'slider', 'date'], max: ['number', 'slider', 'date'], step: ['number', 'slider'], unit: ['text', 'number', 'slider', 'date'], options: ['pick'] };
const list = (words) => words.map((w) => JSON.stringify(w)).join(', ');

/** What is wrong with one field, or null. */
function wrong(f) {
  const { type, min, max, step, value } = f; const has = (k) => f[k] !== undefined;
  if (!TYPES.includes(type)) return `has the "type" ${JSON.stringify(type)}. It can be ${list(TYPES)}.`;
  for (const [k, types] of Object.entries(TAKES)) if (has(k) && !types.includes(type)) return `is of the type "${type}" and has "${k}", which it would not show. Only ${list(types)} can have it.`;
  if (type === 'slider') for (const k of ['min', 'max', 'value']) if (!has(k)) return `is a slider without "${k}". Give "min", "max" and "value", or it shows a value that nobody chose; or use the type "number".`;
  if (['number', 'slider', 'date'].includes(type)) {
    const [ok, form] = type === 'date' ? [isDate, 'a date such as "2026-03-02"'] : [isNumber, 'a number'];
    for (const k of ['min', 'max', 'value']) if (has(k) && !ok(f[k])) return `needs ${form} as "${k}", not ${JSON.stringify(f[k])}.`;
    if (has('min') && has('max') && min >= max) return `has a "min" of ${min}, which is not below its "max" of ${max}.`;
    if (has('value') && (value < min || value > max)) return `has the "value" ${value}, outside its range${has('min') ? ` from ${min}` : ''}${has('max') ? ` up to ${max}` : ''}.`;
    if (has('step') && !(isNumber(step) && step > 0)) return `needs a number above 0 as "step", not ${JSON.stringify(step)}.`;
    if ((type === 'slider' || has('step')) && has('value') && !isStep(value, min, step ?? 1)) return `has the "value" ${value}, but from ${min ?? 0} it goes in steps of ${step ?? 1}. Change "step" or "value".`;
  }
  if (type === 'pick') {
    if (!Array.isArray(f.options) || !f.options.length || !f.options.every((o) => typeof o === 'string' && o)) return 'needs "options", a list of words to pick from.';
    if (new Set(f.options).size < f.options.length) return 'has the same option twice.';
    if (has('value') && !f.options.includes(value)) return `has the "value" ${JSON.stringify(value)}, which is not among its options ${list(f.options)}.`;
  }
  if (type === 'yes-no' && has('value') && typeof value !== 'boolean') return `needs true or false as "value", not ${JSON.stringify(value)}.`;
  if (type === 'text' && has('value') && typeof value !== 'string') return `needs text as "value", not ${JSON.stringify(value)}.`;
  return null;
}
export function check(data) {
  const missing = needList(data, 'fields', ['id', 'label', 'type']);
  if (missing) return missing;
  for (const f of data.fields) { const problem = wrong(f); if (problem) return `The field "${f.id}" ${problem}`; }
  return null;
}

/** What to say of a typed value outside what the field asks for: the browser lets it be typed, and it is sent all the same. */
function outside({ type, min, max, step }, value) {
  if (!value || (type !== 'number' && type !== 'date')) return '';
  const v = type === 'number' ? Number(value) : value;
  if (v < min) return `This is ${type === 'date' ? 'before' : 'less than'} ${min}.`;
  if (v > max) return `This is ${type === 'date' ? 'after' : 'more than'} ${max}.`;
  return step && !isStep(v, min, step) ? `This is not in steps of ${step} from ${min ?? 0}.` : '';
}

const RING = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring';
// As an Input looks.
const SELECT = `h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base shadow-xs focus-visible:border-ring disabled:opacity-50 md:text-sm dark:bg-input/30 ${RING}`;
// Unit and value wrap to a line of their own before the control gets too narrow to use. The browser draws the rest of a slider near black beside the plain primary colour in the light theme.
const ROW = 'flex flex-wrap items-center gap-x-3 gap-y-1'; const CONTROL = 'min-w-32 flex-1'; const WORDS = 'min-w-0 [overflow-wrap:anywhere]';
const SLIDER = `h-9 rounded-full accent-[color-mix(in_oklab,var(--primary),black_10%)] ${CONTROL} ${RING}`;

function Field({ f }) {
  const at = useAddress(); const id = useId();
  const closed = useSurface((s) => s.finished);
  const { valueOf, goneOf, enter } = useValues();
  const start = f.type === 'yes-no' && f.value !== undefined ? (f.value ? 'Yes' : 'No') : f.value;
  const choices = { pick: f.options, 'yes-no': ['Yes', 'No'] }[f.type];
  const value = valueOf(at, start, choices); const gone = choices && goneOf(at, choices);
  const input = { id, value, disabled: closed, onChange: (e) => enter(at, f.label, e.target.value, start) };
  const hint = [f.min !== undefined && `from ${f.min}`, f.max !== undefined && `up to ${f.max}`].filter(Boolean).join(' ');
  const said = outside(f, value);
  const range = { min: f.min, max: f.max, step: f.step ?? (f.type === 'number' ? 'any' : undefined) };
  // The empty choice is there while nothing is preset or what was picked is gone. What was sent stays in the list.
  const options = choices && [...new Set([...(start === undefined || !value ? [''] : []), ...choices, value])];
  return <>
    <label htmlFor={id} className="block pt-1 font-semibold">{f.label}</label>
    <div className="clear-both">
      {f.type === 'slider' ? <>
        <div className={ROW}><input type="range" {...input} {...range} className={SLIDER} /><output htmlFor={id} className={`font-semibold tabular-nums ${WORDS}`}>{value} {f.unit}</output></div>
        <p aria-hidden className="text-sm text-muted-foreground">{hint}</p></>
        : choices ? <><select {...input} aria-describedby={`${id}-gone`} className={SELECT}>{options.map((o) => <option key={o} value={o}>{o || 'Choose…'}</option>)}</select>
          <p id={`${id}-gone`} role="status" className={`text-sm ${WORDS}`}>{gone && `“${gone}” is no longer an option, so it is not sent.`}</p></>
          : <><div className={ROW}><Input type={f.type} {...input} {...(f.type === 'text' ? {} : range)} aria-invalid={!!said} aria-describedby={`${id}-hint`} className={`bg-background ${CONTROL}`} />{f.unit && <span className={WORDS}>{f.unit}</span>}</div>
            <div id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">{hint}<p role="status" className="font-semibold text-destructive">{said}</p></div></>}
    </div>
  </>;
}

export default function Form({ data, title }) {
  return <Card title={title}>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">{data.fields.map((f) => <Part key={f.id} id={f.id} label={f.label} data-whole className="rounded-lg border bg-background p-3 pt-4"><Field f={f} /></Part>)}</div>
  </Card>;
}
