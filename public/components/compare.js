import { checkParts, html, Inline, Md, needList, Part, Parts } from '../surface.js';
export const check = (d) => needList(d, 'options', ['id', 'title']) ?? needList(d, 'criteria', ['id', 'label'], { optional: true }) ?? checkParts(d);
export default function Compare({ data }) {
  const criteria = data.criteria ?? [];
  return html`${data.intro && html`<${Md} text=${data.intro} />`}
    <div class="cards">${data.options.map((o) => html`<${Part} key=${o.id} id=${o.id} label=${o.title} class=${`card ${o.recommended ? 'rec' : ''}`}>
      <h3><${Inline} text=${o.title} /></h3>${o.recommended && html`<span class="tag ok">Recommended</span>`}
      ${o.summary && html`<${Md} text=${o.summary} />`}
      <dl>${criteria.map((c) => html`<div key=${c.id} hidden=${o.values?.[c.id] === undefined}><dt>${c.label}</dt><dd><${Md} text=${o.values?.[c.id]} /></dd></div>`)}</dl>
      ${o.pros?.length > 0 && html`<ul class="pros">${o.pros.map((x) => html`<li><${Inline} text=${x} /></li>`)}</ul>`}
      ${o.cons?.length > 0 && html`<ul class="cons">${o.cons.map((x) => html`<li><${Inline} text=${x} /></li>`)}</ul>`}
    </${Part}>`)}</div>
    <${Parts} parts=${data.parts} />`;
}
