// Free HTML, scripts included, drawn into the page itself. An input with data-field="name" is a draft like any other.
import { drafts, html, useAddress, useEffect, useRef } from '../surface.js';
export const check = (d) => (typeof d.html === 'string' ? null : '"html" must be a string.');
export default function Html({ data }) {
  const ref = useAddress();
  const box = useRef();
  useEffect(() => {
    const el = box.current;
    el.innerHTML = data.html;
    for (const f of el.querySelectorAll('[data-field]')) {
      const saved = drafts.get().fields[`${ref}/${f.dataset.field}`];
      if (saved) { if (f.type === 'checkbox') f.checked = saved.value === 'yes'; else if (f.type === 'radio') f.checked = f.value === saved.value; else f.value = saved.value; }
    }
    for (const old of el.querySelectorAll('script')) {
      const s = document.createElement('script');
      for (const a of old.attributes) s.setAttribute(a.name, a.value);
      s.textContent = old.textContent;
      old.replaceWith(s);
    }
  }, [data.html]);
  const onInput = (e) => {
    const f = e.target.closest?.('[data-field]');
    if (!f) return;
    const at = `${ref}/${f.dataset.field}`;
    const value = f.type === 'checkbox' ? (f.checked ? 'yes' : '') : f.value;
    drafts.set('fields', at, value ? { ref: at, label: f.dataset.label ?? f.dataset.field, value } : null);
  };
  return html`<div class="free" ref=${box} onInput=${onInput} onChange=${onInput}></div>`;
}
