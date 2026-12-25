// Free HTML, scripts included, drawn into the page itself. An input with data-field="name" is a draft like any other.
import { drafts, html, useAddress, useEffect, useRef } from '../surface.js';
export const check = (d) => (typeof d.html === 'string' ? null : '"html" must be a string.');
const FIELDS = '[data-field]';
/** Shows a draft's value in its input, or, without one, what the HTML itself says. */
function show(f, value) {
  if (f.type === 'checkbox' || f.type === 'radio') f.checked = value === null ? f.defaultChecked : f.type === 'radio' ? f.value === value : value === 'yes';
  else if (value !== null) { if (f.value !== value) f.value = value; }
  else if (f.tagName === 'SELECT') f.selectedIndex = Math.max(0, [...f.options].findIndex((o) => o.defaultSelected));
  else f.value = f.defaultValue;
}
export default function Html({ data }) {
  const ref = useAddress();
  const box = useRef();
  const shown = useRef({}); // address → the draft value its inputs show
  const at = (f) => `${ref}/${f.dataset.field}`;
  const value = (f) => drafts.get('fields', at(f))?.value ?? null;
  useEffect(() => {
    const el = box.current;
    el.innerHTML = data.html;
    shown.current = {};
    for (const f of el.querySelectorAll(FIELDS)) { shown.current[at(f)] = value(f); if (value(f) !== null) show(f, value(f)); }
    for (const old of el.querySelectorAll('script')) {
      const s = document.createElement('script');
      for (const a of old.attributes) s.setAttribute(a.name, a.value);
      s.textContent = old.textContent;
      old.replaceWith(s);
    }
  }, [data.html]);
  // A draft that changed elsewhere: sent, removed from the list, or edited in another tab.
  useEffect(() => drafts.subscribe(() => {
    const changed = [...box.current.querySelectorAll(FIELDS)].filter((f) => value(f) !== (shown.current[at(f)] ?? null));
    for (const f of changed) { show(f, value(f)); }
    for (const f of changed) shown.current[at(f)] = value(f);
  }), []);
  const onInput = (e) => {
    const f = e.target.closest?.(FIELDS);
    if (!f) return;
    const v = (f.type === 'checkbox' ? (f.checked ? 'yes' : '') : f.value) || null;
    shown.current[at(f)] = v;
    drafts.set('fields', at(f), v === null ? null : { ref: at(f), label: f.dataset.label ?? f.dataset.field, value: v });
  };
  return html`<div class="free" ref=${box} onInput=${onInput} onChange=${onInput}></div>`;
}
