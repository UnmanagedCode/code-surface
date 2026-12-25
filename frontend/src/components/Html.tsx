// Free HTML without scripts, drawn into the page itself. An input with data-field="name" is a draft like any other.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useAddress } from '@surface/kit';
import * as drafts from '@/state/drafts';
import { live, stamp, useDrawn, useFinished } from '@/state/inputs';
export const about = {
  description: 'Fixed HTML, without scripts. An input with `data-field` comes with the next message, named by `data-label`.',
  example: { html: '<p>Size <input data-field="size" data-label="Size"></p>' },
};
const ACTIVE = /<\s*(script|iframe|object|embed|base|meta|link)\b|<[^>]*\son[a-z]+\s*=|(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:/i;
export const fields = { html: 'text' };
export const check = (d: any) => (typeof d.html !== 'string' ? '"html" must be a string.' : ACTIVE.test(d.html) ? 'Free HTML cannot hold scripts, event handlers or frames. Write a component in "components" instead.' : null);
const FIELDS = '[data-field]';
type Field = HTMLInputElement & { options: HTMLOptionsCollection; selectedIndex: number };
/** Shows a draft's value in its input, or, without one, what the HTML itself says. */
function show(f: Field, value: string | null) {
  if (f.type === 'checkbox' || f.type === 'radio') f.checked = value === null ? f.defaultChecked : f.type === 'radio' ? f.value === value : value === 'yes';
  else if (value !== null) { if (f.value !== value) f.value = value; }
  else if (f.tagName === 'SELECT') f.selectedIndex = Math.max(0, [...f.options].findIndex((o) => o.defaultSelected));
  else f.value = f.defaultValue;
}
export default function Html({ data }: { data: any }) {
  const ref = useAddress();
  const box = useRef<HTMLDivElement>(null);
  const drawn = useDrawn(); const closed = useFinished();
  const on = useRef(drawn); on.current = drawn;
  const shown = useRef<Record<string, string | null>>({}); // address → the draft value its inputs show
  const at = (f: Field) => `${ref}/${f.dataset.field}`;
  const value = (f: Field): string | null => live('fields', drafts.get('fields', at(f)), on.current)?.value ?? null;
  const fields = () => [...box.current!.querySelectorAll<Field>(FIELDS)];
  const sync = () => {
    const changed = fields().filter((f) => value(f) !== (shown.current[at(f)] ?? null));
    for (const f of changed) show(f, value(f));
    for (const f of changed) shown.current[at(f)] = value(f);
  };
  useLayoutEffect(() => { // before the page takes note of what is on screen
    box.current!.innerHTML = data.html;
    shown.current = {};
    for (const f of fields()) { f.dataset.input = at(f); f.dataset.label ??= f.dataset.field; if (closed) f.disabled = true; shown.current[at(f)] = value(f); if (value(f) !== null) show(f, value(f)); }
  }, [data.html, closed]);
  useEffect(sync, [drawn]); // the same HTML in another version of the item
  // A draft that changed elsewhere: sent, removed from the list, or edited in another tab.
  useEffect(() => drafts.subscribe(sync), []);
  useEffect(() => {
    const el = box.current!;
    // The browser's own events: React fires no change event for inputs it did not draw.
    const onInput = (e: Event) => {
      const f = (e.target as Element).closest?.(FIELDS) as Field | null;
      if (!f) return;
      const v = (f.type === 'checkbox' ? (f.checked ? 'yes' : '') : f.value) || null;
      shown.current[at(f)] = v;
      drafts.set('fields', at(f), stamp('fields', at(f), v === null ? null : { ref: at(f), label: f.dataset.label, value: v }));
    };
    el.addEventListener('input', onInput); el.addEventListener('change', onInput);
    return () => { el.removeEventListener('input', onInput); el.removeEventListener('change', onInput); };
  }, [ref]);
  return <div className="free" ref={box} />;
}
