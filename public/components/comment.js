import { html, useAddress, useDraft } from '../surface.js';
export const check = (d) => (typeof d.prompt === 'string' && d.prompt ? null : '"prompt" must say what to write about.');
export default function Comment({ data }) {
  const ref = useAddress();
  const [f, setF] = useDraft('fields', ref);
  return html`<label class="field"><span>${data.prompt}</span><textarea rows="3" placeholder=${data.placeholder ?? ''} value=${f?.value ?? ''}
    onInput=${(e) => setF(e.target.value ? { ref, label: data.prompt, value: e.target.value } : null)}></textarea></label>`;
}
