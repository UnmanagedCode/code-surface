import { checkParts, html, Md, Parts } from '../surface.js';
export const check = (d) => (d.parts ? checkParts(d) : '"parts" must be a list.');
export default ({ data }) => html`${data.intro && html`<${Md} text=${data.intro} />`}<${Parts} parts=${data.parts} />`;
