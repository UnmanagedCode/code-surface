import { html, useEffect, useRef, useState } from '../surface.js';
export const check = (d) => (typeof d.mermaid === 'string' && d.mermaid.trim() ? null : '"mermaid" must hold the diagram source.');
let n = 0;
let queue = Promise.resolve();
const isDark = () => document.documentElement.classList.contains('dark');
export default function Diagram({ data }) {
  const box = useRef();
  const [error, setError] = useState(null);
  const [dark, setDark] = useState(isDark());
  useEffect(() => {
    const o = new MutationObserver(() => setDark(isDark()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    let on = true;
    // One at a time: mermaid's configuration is global.
    queue = queue.then(async () => {
      const id = `mermaid-${++n}`;
      try {
        const { default: mermaid } = await import('../vendor/mermaid/mermaid.esm.min.mjs');
        mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'neutral', suppressErrorRendering: true });
        const { svg } = await mermaid.render(id, data.mermaid);
        if (on && box.current) { box.current.innerHTML = svg; setError(null); }
      } catch (e) { document.getElementById(`d${id}`)?.remove(); if (on) setError(e.message); }
    });
    return () => { on = false; };
  }, [data.mermaid, dark]);
  return html`<div><div class="diagram" ref=${box} hidden=${!!error}></div>
    ${error && html`<div class="fallback" role="note"><strong>This diagram could not be drawn</strong><p>${error}</p><pre>${data.mermaid}</pre></div>`}
    ${data.caption && html`<p class="muted">${data.caption}</p>`}</div>`;
}
