// Fixed HTML, drawn apart from the page: its styles stay inside its card, and only passive content is kept.
import DOMPurify from 'dompurify';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAddress } from '@surface/kit';
import * as drafts from '@/state/drafts';
import { draftAt, drawsFields, enter, useFinished, useShown, type Shown } from '@/state/entries';
import { isAmong, tellOptions } from '@/state/offered';
import { keyAt } from '../../../shared/names.js';
export const about = {
  description: 'Fixed HTML; scripts do not run. An input with `data-field` comes with the next message, named by its label.',
  example: { html: '<label>Size <input data-field="size"></label>' },
};
export const fields = { html: 'text' };
export const check = (d: any) => (typeof d.html === 'string' ? null : '"html" must be a string.');
const FIELDS = '[data-field]';
type Field = HTMLInputElement & { options: HTMLOptionsCollection; selectedIndex: number };
const isBox = (f: Field) => f.type === 'checkbox' || f.type === 'radio';
const words = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
/** What stands in the label around or for an input, without the choices of a list in it. */
const labelOf = (f: Field) => { const l = f.labels?.[0]?.cloneNode(true) as HTMLElement | undefined; l?.querySelectorAll('select, textarea').forEach((e) => e.remove()); return words(l?.textContent); };
/** What the user sees as the input's value: a choice goes by its text. */
const seen = (f: Field) => (f.type === 'checkbox' ? (f.checked ? 'yes' : '') : f.type === 'radio' ? labelOf(f) || f.value : f.tagName === 'SELECT' ? words(f.options[f.selectedIndex]?.text) : f.value);
/** What there is to pick from, for a list or a group of radio buttons at one address; null for any other input. */
const choicesOf = (all: Field[]) => (all.every((f) => f.tagName === 'SELECT') ? all.flatMap((f) => [...f.options].map((o) => words(o.text))) : all.every((f) => f.type === 'radio') ? all.map(seen) : null);
/** Shows a draft's value in its input, or, without one, what the HTML itself says. */
function show(f: Field, value: string | null) {
  if (isBox(f)) f.checked = value === null ? f.defaultChecked : f.type === 'radio' ? seen(f) === value : value === 'yes';
  else if (f.tagName === 'SELECT') f.selectedIndex = value === null ? Math.max(0, [...f.options].findIndex((o) => o.defaultSelected)) : [...f.options].findIndex((o) => words(o.text) === value); // -1, no choice, for one that is gone
  else if (f.value !== (value ?? f.defaultValue)) f.value = value ?? f.defaultValue;
}
export default function Html({ data }: { data: any }) {
  const ref = useAddress(); const host = useRef<HTMLDivElement>(null);
  const closed = useFinished(); const on = useShown(ref); const now = useRef<Shown>(on); now.current = on;
  const [gone, setGone] = useState(''); const key = keyAt(on.keys, ref);
  useLayoutEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: 'open' });
    // The page's own look; classes and theme colours work in here too.
    root.innerHTML = `<link rel="stylesheet" href="styles.css"><div class="free">${DOMPurify.sanitize(data.html, { FORCE_BODY: true })}</div>`;
    for (const a of root.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  }, [data.html]);
  useEffect(() => {
    const root = host.current!.shadowRoot!;
    const all = [...root.querySelectorAll<Field>(FIELDS)]; const at = (f: Field) => `${ref}/${f.dataset.field}`;
    const choices = new Map(all.map((f) => [at(f), choicesOf(all.filter((x) => at(x) === at(f)))]));
    const shown = new Map<Field, string | null>();
    // A draft that changed elsewhere: sent, removed from the list, or edited in another tab.
    const sync = () => {
      const missing = Object.keys(drafts.all('fields')).filter((id) => id.startsWith(`${ref}/`) && !choices.has(id));
      tellOptions(new Map([...choices, ...missing.map((id) => [id, []] as const)].map(([id, list]) => [id, { key, list: list && [...list] }])));
      for (const f of all) { const v = draftAt('fields', at(f))?.value ?? null; if (shown.get(f) !== v) { shown.set(f, v); show(f, v); } }
      setGone([...choices].flatMap(([id, list]) => { const d = draftAt('fields', id); return !d?.option || isAmong(list, d.value) ? [] : `“${d.value}”`; }).join(', '));
    };
    const onInput = (e: Event) => {
      const f = (e.target as Element).closest<Field>(FIELDS);
      if (!f || (f.type === 'radio' && !f.checked)) return;
      const value = seen(f) || null;
      for (const x of all) if (at(x) === at(f)) shown.set(x, value);
      enter('fields', at(f), value === null ? null : { label: (f.type !== 'radio' && labelOf(f)) || f.dataset.field, value, ...(choices.get(at(f)) ? { option: true } : {}) }, now.current);
    };
    for (const f of all) f.disabled = closed;
    sync();
    root.addEventListener('input', onInput); root.addEventListener('change', onInput);
    const off = drafts.subscribe(sync); const end = drawsFields(all.map(at));
    return () => { off(); end(); root.removeEventListener('input', onInput); root.removeEventListener('change', onInput); };
  }, [data.html, ref, key, closed]);
  // Contained by an element that its styles cannot reach, so that nothing in it can be drawn outside of the card.
  return <div className="overflow-x-auto [contain:layout_paint]"><div ref={host} /><p role="status" className="text-sm">{gone && `No longer an option, so not sent: ${gone}.`}</p></div>;
}
