// What happens to a tap before the surface gets it: in Point mode it names an element, and one whose element has gone counts for nothing.
import { itemOf } from '../../../shared/names.js';
import { blockOf, hostOf } from './block';
import * as drafts from './drafts';
import { commentKey, enter } from './entries';
import { getState, setState, subscribe } from './page';
import { spotOf } from './spot';
import { fold, words } from './words';

/** `at` is what a tap names, `host` the addressed element that the comment goes to; they can be the same. */
type Named = { host: HTMLElement; at: Element };
type Outlined = Omit<Named, 'at'> & { at?: Element };
/** `seen`: the content key of the item at the tap. */
type Tapped = Outlined & { item: string; seen?: string };
const keyOf = (item: string) => getState().items[item]?.keys[item];
const points = (e: Event) => getState().point && !(e.target as Element).closest('[data-ui]');
/** A host is named where only its label stands: in an element of its own, or in a heading, whatever tag is beside it there.
 *  A label with markdown reads as `Inline` draws it, which says in `data-md` what it was given. */
function saysLabel(at: Element, label: string) {
  const says = (n: Node) => {
    const own = fold(n instanceof Element ? words(n) : n.textContent!);
    if (own === fold(label)) return true;
    if (!(n instanceof Element)) return false;
    return [n, ...n.querySelectorAll('[data-md]')].some((e) => e.getAttribute('data-md') === label && fold(words(e)) === own);
  };
  return says(at) || (at.matches('h1, h2, h3, h4, h5, h6') && [...at.childNodes].some(says));
}
/** What a tap here names. The outline goes by it too, so that the two never differ. */
function named(e: Event): Named | null {
  const target = e.composedPath()[0] as Element; // also inside free HTML
  if (!points(e) || !hostOf(target)) return null;
  const at = blockOf(target); const host = hostOf(at); // a mark around the nearest host has its own, or none
  return host && { host, at: at !== host && saysLabel(at, host.dataset.label!) ? host : at };
}

/** Closes the comment box. What was typed stays, unless there are no words; `cancel` puts back what was there before. */
export function closeComment({ cancel = false } = {}) {
  const { pointed, before } = getState();
  if (!pointed) return;
  const now = drafts.get('comments', pointed); // gone if it was sent, or removed in the list: then it stays gone
  if (now && cancel && before) drafts.restore('comments', pointed, before);
  else if (now && (cancel || !drafts.filled(now.text))) drafts.set('comments', pointed, null);
  setState({ pointed: null, before: null });
}

/** Starts on the page; the result stops it. */
export function watchTaps(): () => void {
  let outlined: Outlined | null = null; let tapped: Tapped | null = null; let over: EventTarget | null = null;
  const aim = (n: Outlined | null) => {
    over = null;
    if (n?.at === outlined?.at && n?.host === outlined?.host) return;
    for (const e of [outlined?.host, outlined?.at]) e?.removeAttribute('data-aim');
    n?.host.setAttribute('data-aim', 'part'); n?.at?.setAttribute('data-aim', 'it');
    outlined = n;
  };
  // Between elements in free HTML only `pointermove` gets here, and after a scroll under a mouse that stands still only `pointerover`.
  const onOver = (e: PointerEvent) => {
    const target = e.composedPath()[0];
    if (!getState().point || e.pointerType === 'touch' || target === over) return;
    aim(named(e)); over = target;
  };
  const onOut = (e: PointerEvent) => { if (getState().point && !e.relatedTarget) aim(null); };
  const onScroll = () => { if (getState().point) aim(null); };
  /** Out of Point mode the outline is that of the open comment box. In a new version of the item, the element may be drawn as something else. */
  const settle = () => {
    const { point, pointed } = getState();
    if (pointed && !drafts.get('comments', pointed)) { setState({ pointed: null, before: null }); return; } // sent, or removed in the list
    if (tapped?.at && keyOf(tapped.item) !== tapped.seen) tapped = { ...tapped, at: undefined };
    if (!point) aim(pointed ? tapped : null);
  };

  // Point mode: the next tap names the element under it instead of using it. Some elements are used by the press already, such as a select.
  const pick = (e: MouseEvent) => {
    if (!points(e)) return;
    e.preventDefault(); e.stopPropagation();
    const n = named(e);
    if (!n) return;
    const { ref, label } = n.host.dataset as { ref: string; label: string }; const name = itemOf(ref); const item = getState().items[name];
    const what = n.at === n.host ? {} : spotOf(n.at, ref, item?.data); const shown = item ?? { keys: {}, entries: {} };
    closeComment(); // a box that was still open keeps its words, and leaves no empty draft
    const key = commentKey(ref, what, shown); const old = drafts.stored('comments', key);
    aim(n); tapped = { ...n, item: name, seen: keyOf(name) };
    if (!drafts.get('comments', key)) enter('comments', key, { ref, label, ...what, text: '' }, shown);
    setState({ point: false, pointed: key, before: old && drafts.filled(old.v.text) ? old : null });
  };
  // A finger's tap lands on whatever is there when it is lifted: it counts only while what was pressed is still on the page.
  let pressed: Node | null = null; let taken = false;
  const onDown = (e: PointerEvent) => { taken = false; pressed = e.composedPath()[0] as Node; if (points(e)) { e.preventDefault(); e.stopPropagation(); } };
  // A disabled control gets no click. The one of a finger goes to the comment box, if that has opened under it.
  const onUp = (e: PointerEvent) => { const at = e.composedPath()[0]; if (!e.button && at === pressed && (at as Element).closest?.('button:disabled, input:disabled, select:disabled, textarea:disabled')) { taken = points(e); pick(e); } };
  const onTap = (e: MouseEvent) => { if (e.detail && (taken || (pressed && !pressed.isConnected))) { e.preventDefault(); e.stopImmediatePropagation(); } };
  // The guard comes before Point mode.
  const on: [string, (e: any) => void][] = [['pointerdown', onDown], ['pointerup', onUp], ['click', onTap], ['click', pick], ['pointermove', onOver], ['pointerover', onOver], ['pointerout', onOut], ['scroll', onScroll]];
  for (const [type, fn] of on) document.addEventListener(type, fn, true);
  const off = [subscribe(settle), drafts.subscribe(settle)];
  return () => { for (const [type, fn] of on) document.removeEventListener(type, fn, true); for (const f of off) f(); aim(null); };
}
