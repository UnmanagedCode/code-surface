import { actions, checkParts, html, Inline, Md, needList, Part, Parts, useAddress, usePending, useState, useSurface } from '../surface.js';
export const check = (d) => needList(d, 'items', ['id', 'title']) ?? checkParts(d);
export default function Plan({ data }) {
  const item = useAddress();
  const plan = useSurface((s) => s.plans[item] ?? null);
  const p = usePending();
  const [busy, setBusy] = useState(false);
  const n = p.comments.length + p.answers.length + p.ticks.length + p.fields.length + (p.text.trim() ? 1 : 0);
  const act = async (action) => { setBusy(true); try { await actions.submit({ action, toolUseId: plan.toolUseId, item }); } finally { setBusy(false); } };
  const doubtful = data.items.filter((i) => i.verified !== true).length;
  const off = busy || !plan || !!plan.problem;
  const noun = n === 1 ? 'note' : 'notes';
  return html`${data.summary && html`<${Md} text=${data.summary} />`}
    ${doubtful > 0 && html`<p class="warn">${doubtful} of ${data.items.length} items are not verified.</p>`}
    <div class="steps">${data.items.map((i) => html`<${Part} key=${i.id} id=${i.id} label=${i.title} class=${`step ${i.verified === true ? '' : 'unverified'}`}>
      <h3><${Inline} text=${i.title} /> ${i.verified === true ? html`<span class="tag ok">Verified</span>` : html`<span class="tag warn">Unverified</span>`}</h3>
      ${i.detail && html`<${Md} text=${i.detail} />`}${i.basis && html`<p class="muted">Basis: <${Inline} text=${i.basis} /></p>`}</${Part}>`)}</div>
    <${Parts} parts=${data.parts} />
    <div class="decide">
      ${!plan && html`<p class="muted">This has not been submitted as a plan, so there is nothing to approve yet. You can comment on it.</p>`}
      ${plan?.problem && html`<p class="warn">${plan.problem}</p>`}
      <button type="button" class="primary" disabled=${off} onClick=${() => act('approve')}>${n ? `Approve with ${n} ${noun}` : 'Approve'}</button>
      <button type="button" disabled=${off} onClick=${() => act('reject')}>${n ? `Send back with ${n} ${noun}` : 'Send back'}</button>
      ${plan && html`<details class="full"><summary>Full plan text</summary><${Md} text=${plan.text} /></details>`}
    </div>`;
}
