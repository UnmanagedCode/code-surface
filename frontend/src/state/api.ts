// Requests to the backend, for the surface this page shows.
export const pageId = Math.random().toString(36).slice(2);
let surface = '';
export const setSurface = (name: string) => { surface = name; };
export async function post(route: string, body: object = {}) {
  const r = await fetch(`api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, page: pageId, ...body }) });
  const v = await r.json().catch(() => ({ error: `The plugin answered ${r.status}.` }));
  if (!r.ok) throw Object.assign(new Error(v.error ?? `The plugin answered ${r.status}.`), { details: v.details });
  return v;
}
/** Reports that must arrive even when the connection has a bad moment. */
export async function report(route: string, body: object) {
  for (let n = 0; n < 4; n++) {
    try { return await post(route, body); } catch (e) { if (!(e instanceof TypeError)) return null; await new Promise((r) => setTimeout(r, 300 * 2 ** n)); }
  }
  return null;
}
/** For a page that is about to be hidden or left: arrives even if the browser stops the page right away. */
export const beacon = (route: string, body: object) => navigator.sendBeacon(`api/${route}`, new Blob([JSON.stringify({ surface, page: pageId, ...body })], { type: 'application/json' }));
export const goodbye = () => beacon('page', { leaving: true });
