import { html, Md, needList, useAddress, useDraft, useSurface } from '../surface.js';
export const check = (d) => (typeof d.prompt !== 'string' || !d.prompt ? '"prompt" must hold the question.' : needList(d, 'options', ['id', 'label']));
export default function Choice({ data }) {
  const ref = useAddress();
  const q = useSurface((s) => s.questions[ref] ?? null);
  const [a, setA] = useDraft('answers', ref);
  const cur = a ?? { ref, picks: [], other: '', note: '' };
  // The hash is what the user saw when answering; the server refuses an answer to a question that has changed since.
  const put = (patch) => {
    const next = { ...cur, ...patch, hash: q?.hash };
    setA(next.picks.length || next.other || next.note ? next : null);
  };
  const picked = cur.picks.filter((id) => data.options.some((o) => o.id === id));
  const pick = (id) => put({ picks: data.multi ? (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]) : picked.includes(id) ? [] : [id], ...(data.multi ? {} : { other: '' }) });
  const stale = a && q && a.hash !== q.hash;
  return html`<fieldset class="choice"><legend>${data.prompt}</legend>
    ${data.detail && html`<${Md} text=${data.detail} />`}
    ${q?.answered && html`<p class="muted">${q.said ? html`You answered: <strong>${q.said}</strong>` : 'Answered in chat.'}</p>`}
    ${q?.problem && !q.answered && html`<p class="warn">${q.problem}</p>`}
    ${stale && html`<p class="warn">This question changed after you answered it. Pick again.</p>`}
    <div class="options">${data.options.map((o) => html`<label key=${o.id} class=${`option ${picked.includes(o.id) ? 'on' : ''}`} data-ref=${`${ref}/${o.id}`} data-label=${o.label}>
      <input type=${data.multi ? 'checkbox' : 'radio'} name=${ref} checked=${picked.includes(o.id)} disabled=${q?.answered} onClick=${() => pick(o.id)} />
      <span><strong>${o.label}</strong>${o.recommended && html` <span class="tag ok">Recommended</span>`}${o.description && html`<${Md} text=${o.description} class="small" />`}</span></label>`)}</div>
    ${!q?.answered && html`<input class="line" type="text" placeholder="Something else…" aria-label=${`Your own answer to ${data.prompt}`} value=${cur.other} onInput=${(e) => put({ other: e.target.value, ...(data.multi ? {} : { picks: e.target.value ? [] : picked }) })} />`}
    ${!q?.answered && picked.length > 0 && html`<input class="line" type="text" placeholder="Add a note (optional)" aria-label=${`Note on ${data.prompt}`} value=${cur.note} onInput=${(e) => put({ note: e.target.value })} />`}
  </fieldset>`;
}
