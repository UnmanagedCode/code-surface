import { actions, getState, html } from '../surface.js';
export const check = (d) => (d.session === undefined || /^[A-Za-z0-9_-]+$/.test(d.session) ? null : '"session" must be a session id.');
export default ({ data }) => html`<button type="button" onClick=${() => actions.openSession(data.session ?? getState().session)}>${data.label ?? 'Open the session'}</button>`;
