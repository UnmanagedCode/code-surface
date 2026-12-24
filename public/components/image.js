import { getState, html, useAddress, useState, useSurface } from '../surface.js';
export const check = (d) => (typeof d.src === 'string' && d.src ? null : '"src" must be a URL or a file path.');
const REMOTE = /^(https?:|data:|blob:)/i;
export default function Image({ data }) {
  const item = useAddress().split('/')[0];
  const stamp = useSurface((s) => s.items[item]?.stamp ?? ''); // rewriting the item fetches the file again
  const attempt = `${stamp} ${data.src}`;
  const [failed, setFailed] = useState(null); // the attempt that failed, so a new one starts clean
  const src = REMOTE.test(data.src) ? data.src : `file?${new URLSearchParams({ s: getState().name, path: data.src, v: stamp })}`;
  if (failed === attempt) return html`<div class="fallback" role="note"><strong>This image could not be loaded</strong><p>${data.src}</p></div>`;
  return html`<figure><a href=${src} target="_blank" rel="noopener"><img src=${src} alt=${data.alt ?? data.caption ?? ''} onError=${() => setFailed(attempt)} /></a>
    ${data.caption && html`<figcaption>${data.caption}</figcaption>`}</figure>`;
}
