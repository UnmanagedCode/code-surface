// Requests to the backend, for the surface this page shows.
export const pageId = Math.random().toString(36).slice(2);
let surface = '';
export const setSurface = (name: string) => { surface = name; };
/** `surface` in the body is for what may be sent when the user has gone to another one: a failure is told to the surface it was on. */
export async function post(route: string, body: object = {}) {
  const r = await fetch(`api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, page: pageId, ...body }) });
  const v = await r.json().catch(() => ({ error: `The plugin answered ${r.status}.` }));
  if (!r.ok) throw Object.assign(new Error(v.error ?? `The plugin answered ${r.status}.`), { code: v.code, details: v.details });
  return v;
}
/** For a page that is being left: arrives even if the browser stops the page right away. */
export const goodbye = () => navigator.sendBeacon('api/page', new Blob([JSON.stringify({ surface, page: pageId, leaving: true })], { type: 'application/json' }));
