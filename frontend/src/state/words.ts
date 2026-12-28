// The words of an element as a reader sees them, and the element around it.
export const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
export const cut = (s: string, most = 80) => (s.length > most ? `${s.slice(0, most).trimEnd()}…` : s);
/** CSS such as `uppercase` changes the words that `innerText` gives. Upper case, since some letters have no way back from it. */
export const fold = (s: string) => squash(s).toUpperCase();
/** What the page itself adds to an element: buttons, boxes and marks. */
export const OURS = '[data-ui], .mark[data-is], .frame[data-is]';

const SKIPPED = `${OURS}, select`;

export function drawnSvg(e: Element): string {
  if (e.closest('text, title')) return e.textContent;
  return [...e.children].map((c) => (e.localName === 'foreignObject' ? drawn(c) : drawnSvg(c))).join(' ');
}
/** The text of an element as it is drawn: with space between blocks, and without what the page adds, or the options of a list to pick from in it. */
export function drawn(e: Element): string {
  if (e instanceof SVGElement) return drawnSvg(e);
  if (!e.querySelector(SKIPPED)) return (e as HTMLElement).innerText ?? e.textContent;
  return [...e.childNodes].map((n) => {
    if (n instanceof Text) return n.data;
    if (!(n instanceof Element) || n.matches(SKIPPED)) return '';
    const { display } = getComputedStyle(n);
    return display === 'none' ? '' : display.startsWith('inline') ? drawn(n) : ` ${drawn(n)} `;
  }).join('');
}
/** What a list to pick from is called: its options say nothing about it, nor do they in a label that is around it. */
function nameOf(e: HTMLSelectElement): string {
  const label = e.labels[0]?.cloneNode(true) as Element | undefined;
  label?.querySelectorAll('select').forEach((s) => s.remove());
  return squash(e.getAttribute('aria-label')) || squash(label?.textContent);
}
export const words = (e: Element): string => squash(e.getAttribute('alt')) || (e instanceof HTMLSelectElement && nameOf(e)) || squash(drawn(e)) || ['aria-label', 'title', 'placeholder'].map((a) => squash(e.getAttribute(a))).find(Boolean) || '';

export const above = (e: Element): Element | null => e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null;
