import { html, Md } from '../surface.js';
export const check = (d) => (typeof d.text === 'string' ? null : '"text" must be a string.');
export default ({ data }) => html`<${Md} text=${data.text} />`;
