// What happens to a tap before the surface gets it: in Point mode it names an element, and one whose element has gone counts for nothing.
import { itemOf } from '../../../shared/names.js';
import * as drafts from './drafts';
import { commentKey, enter } from './entries';
import { getState, setState } from './page';

/** Starts on the page; the result stops it. */
export function watchTaps(): () => void {
  // Point mode: the next tap names the element under it instead of using it. Some elements are used by the press already, such as a select.
  const points = (e: Event) => getState().point && !(e.target as Element).closest('[data-ui]');
  const onClick = (e: MouseEvent) => {
    const target = e.composedPath()[0] as Element; // also inside free HTML
    if (!points(e)) return;
    const host = (e.target as Element).closest<HTMLElement>('[data-ref]');
    e.preventDefault(); e.stopPropagation();
    if (!host) return;
    const { ref, label } = host.dataset as { ref: string; label: string };
    const quote = (target === host ? '' : (target.getAttribute('alt') || target.textContent || target.tagName.toLowerCase())).replace(/\s+/g, ' ').trim().slice(0, 80);
    const part = quote && quote !== label ? quote : undefined; const shown = getState().items[itemOf(ref)] ?? { keys: {}, entries: {} };
    const key = commentKey(ref, part, shown);
    if (!drafts.get('comments', key)) enter('comments', key, { ref, label, ...(part ? { quote: part } : {}), text: '' }, shown);
    setState({ point: false, pointed: key });
  };
  // A finger's tap lands on whatever is there when it is lifted: it counts only while what was pressed is still on the page.
  let pressed: Node | null = null;
  const onDown = (e: PointerEvent) => { pressed = e.composedPath()[0] as Node; if (points(e)) { e.preventDefault(); e.stopPropagation(); } };
  const onTap = (e: MouseEvent) => { if (e.detail && pressed && !pressed.isConnected) { e.preventDefault(); e.stopImmediatePropagation(); } };
  // The guard comes before Point mode.
  document.addEventListener('pointerdown', onDown, true); document.addEventListener('click', onTap, true); document.addEventListener('click', onClick, true);
  return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onTap, true); document.removeEventListener('click', onClick, true); };
}
