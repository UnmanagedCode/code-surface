import { checkParts, html, Inline, Md, needList, Part, Parts } from '../surface.js';
export const check = (d) => (typeof d.pitch !== 'string' ? '"pitch" must be a string.' : needList(d, 'sections', ['id', 'title', 'text'], { optional: true }) ?? checkParts(d));
const TAG = { settled: ['ok', 'Settled'], open: ['warn', 'Open'], assumption: ['warn', 'Assumption'] };
export default ({ data }) => html`<${Part} id="pitch" label="The pitch" class="pitch"><${Md} text=${data.pitch} /></${Part}>
  ${(data.sections ?? []).map((s) => html`<${Part} key=${s.id} id=${s.id} label=${s.title} class="sub">
    <h3><${Inline} text=${s.title} /> ${TAG[s.status] && html`<span class=${`tag ${TAG[s.status][0]}`}>${TAG[s.status][1]}</span>`}</h3><${Md} text=${s.text} /></${Part}>`)}
  <${Parts} parts=${data.parts} />`;
