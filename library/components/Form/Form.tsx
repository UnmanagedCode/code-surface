import { useId } from 'react';
import { Card, needList, Part, useAddress, useSurface, useValues } from '@surface/kit';
import { Input } from '@surface/ui';

// Every field the data may have: an item with another one is refused, so that nothing you send goes missing unseen.
export const fields = { fields: [{ id: 'text', label: 'text', type: 'text', min: 'text', max: 'text', step: 'text', unit: 'text', value: 'any', options: ['text'] }] };

const TYPES = ['text', 'number', 'slider', 'date', 'pick', 'yes-no'];
const isDate = (v) => { const d = new Date(`${v}T00:00Z`); return /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); };
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const list = (words) => words.map((w) => JSON.stringify(w)).join(', ');

/** What is wrong with one field, or null. */
function wrong(f) {
  const { type, min, max, step, value } = f; const has = (k) => f[k] !== undefined;
  if (!TYPES.includes(type)) return `has the "type" ${JSON.stringify(type)}. It can be ${list(TYPES)}.`;
  if (type === 'slider') for (const k of ['min', 'max', 'value']) if (!has(k)) return `is a slider without "${k}". Give "min", "max" and "value", or it shows a value that nobody chose; or use the type "number".`;
  if (['number', 'slider', 'date'].includes(type)) {
    const [ok, form] = type === 'date' ? [isDate, 'a date such as "2026-03-02"'] : [isNumber, 'a number'];
    for (const k of ['min', 'max', 'value']) if (has(k) && !ok(f[k])) return `needs ${form} as "${k}", not ${JSON.stringify(f[k])}.`;
    if (has('min') && has('max') && min >= max) return `has a "min" of ${min}, which is not below its "max" of ${max}.`;
    if (has('value') && (value < min || value > max)) return `has the "value" ${value}, outside its range${has('min') ? ` from ${min}` : ''}${has('max') ? ` up to ${max}` : ''}.`;
    if (type !== 'date' && has('step') && !(isNumber(step) && step > 0)) return `needs a number above 0 as "step", not ${JSON.stringify(step)}.`;
    const steps = (value - min) / (step ?? 1);
    if (type === 'slider' && Math.abs(steps - Math.round(steps)) > 1e-6) return `has the "value" ${value}, which its slider cannot stand at: from ${min} it goes in steps of ${step ?? 1}. Change "step" or "value".`;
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

// As high and as wide as an Input.
const SELECT = 'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base shadow-xs disabled:opacity-50 md:text-sm';

function Field({ f }) {
  const at = useAddress(); const id = useId();
  const closed = useSurface((s) => s.finished);
  const { valueOf, enter } = useValues();
  const start = f.type === 'yes-no' && f.value !== undefined ? (f.value ? 'Yes' : 'No') : f.value;
  const value = valueOf(at, start);
  const input = { id, value, disabled: closed, onChange: (e) => enter(at, f.label, e.target.value, start) };
  const hint = [f.min !== undefined && `from ${f.min}`, f.max !== undefined && `up to ${f.max}`].filter(Boolean).join(' ');
  const range = { min: f.min, max: f.max, step: f.step ?? (f.type === 'number' ? 'any' : undefined) };
  // The empty choice is there while nothing is preset, and what was picked stays in the list when the options change.
  const options = [...new Set([...(start === undefined ? [''] : []), ...(f.type === 'pick' ? f.options : ['Yes', 'No']), value])];
  return <>
    <label htmlFor={id} className="block pt-1 font-semibold">{f.label}</label>
    <div className="clear-both">
      {f.type === 'slider' ? <>
        <div className="flex items-center gap-3"><input type="range" {...input} {...range} className="h-9 min-w-0 flex-1 accent-primary" /><output htmlFor={id} className="font-semibold whitespace-nowrap tabular-nums">{value} {f.unit}</output></div>
        <p aria-hidden className="text-sm text-muted-foreground">{hint}</p></>
        : f.type === 'pick' || f.type === 'yes-no' ? <select {...input} className={SELECT}>{options.map((o) => <option key={o} value={o}>{o || 'Choose…'}</option>)}</select>
          : <><div className="flex items-center gap-2"><Input type={f.type} {...input} {...(f.type === 'text' ? {} : range)} aria-describedby={hint ? `${id}-hint` : undefined} className="bg-background" />{f.unit && <span className="whitespace-nowrap">{f.unit}</span>}</div>
            {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">{hint}</p>}</>}
    </div>
  </>;
}

export default function Form({ data, title }) {
  return <Card title={title}>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">{data.fields.map((f) => <Part key={f.id} id={f.id} label={f.label} className="rounded-lg border bg-background p-3"><Field f={f} /></Part>)}</div>
  </Card>;
}
