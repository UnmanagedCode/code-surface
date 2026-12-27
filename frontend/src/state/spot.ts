// What an element is called in a comment: its words, and where they could be those of another one, what it is and what is around it.
const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s: string, most = 80) => (s.length > most ? `${s.slice(0, most).trimEnd()}…` : s);
/** CSS such as `uppercase` changes the words that `innerText` gives. Upper case, since some letters have no way back from it. */
export const fold = (s: string) => squash(s).toUpperCase();
/** What the page itself adds to an element: buttons, boxes and marks. */
const OURS = '[data-ui], .mark[data-is], .frame[data-is]';

function drawnSvg(e: Element): string {
  if (e.closest('text, title')) return e.textContent;
  return [...e.children].map((c) => (e.localName === 'foreignObject' ? drawn(c) : drawnSvg(c))).join(' ');
}
/** The text of an element as it is drawn: with space between blocks, and without what the page adds. */
function drawn(e: Element): string {
  if (e instanceof SVGElement) return drawnSvg(e);
  if (!e.querySelector(OURS)) return (e as HTMLElement).innerText ?? e.textContent;
  return [...e.childNodes].map((n) => {
    if (n instanceof Text) return n.data;
    if (!(n instanceof Element) || n.matches(OURS)) return '';
    const { display } = getComputedStyle(n);
    return display === 'none' ? '' : display.startsWith('inline') ? drawn(n) : ` ${drawn(n)} `;
  }).join('');
}
export const words = (e: Element): string => squash(e.getAttribute('alt')) || squash(drawn(e)) || ['aria-label', 'title', 'placeholder'].map((a) => squash(e.getAttribute(a))).find(Boolean) || '';

const above = (e: Element): Element | null => e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null;
/** Every element below, in the order of the document, also in free HTML. */
const below = (root: ParentNode): Element[] => [...root.children].flatMap((e) => (e.matches(OURS) ? [] : [e, ...(e.shadowRoot ? below(e.shadowRoot) : []), ...below(e)]));
const stringsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsIn) : []);

/** `quote`: the words of an element in the one at the address `ref`. `spot`: which element it is, for a reader who has the source and the data of the item but
 *  not the page; undefined where the words are enough. They are not when another element has them too, or when they stand in the data a second time, as in a closed step. */
export function spotOf(at: Element, ref: string, data: unknown): { quote?: string; spot?: string } {
  const quote = cut(words(at)); const same = fold(quote);
  const hosts = new Set<Element>(document.querySelectorAll(`.canvas [data-ref="${CSS.escape(ref)}"]`));
  const isLike = quote ? (e: Element) => fold(cut(words(e))) === same : (e: Element) => e.localName === at.localName && e.getAttribute('class') === at.getAttribute('class') && !words(e);
  const around = (e: Element) => { const out: Element[] = []; for (let a = above(e); a && !hosts.has(a); a = above(a)) out.push(a); return out; };
  const like = new Set([...new Set([...hosts].flatMap(below))].filter((e) => e === at || (!hosts.has(e) && e.checkVisibility() && isLike(e))));
  // Of those in each other, such as a button and the text in it, the outermost counts.
  const alike = [...like].filter((e) => !around(e).some((a) => like.has(a)));
  if (quote && alike.length < 2) {
    // By case too, unless CSS may have changed it: an id often is its label in lower case.
    const by = [at, ...at.querySelectorAll('*')].some((e) => getComputedStyle(e).textTransform !== 'none') ? fold : squash;
    if (stringsIn(data).filter((s) => by(cut(squash(s))) === by(quote)).length < 2) return { quote };
  }
  const holds = new Map<Element, number>();
  for (const e of alike) for (const a of around(e)) holds.set(a, (holds.get(a) ?? 0) + 1);
  /** Its row or step: the largest that holds no other like it. Without another one, the nearest that has words. */
  const boxOf = (e: Element) => (alike.length > 1 ? around(e).filter((a) => holds.get(a) === 1).at(-1) : around(e).find((a) => words(a)));
  const said = (e: Element) => { const box = boxOf(e); const its = box && cut(words(box)); return its ? ` in <${box.localName}> "${its}"` : ''; };
  const own = alike.find((e) => e === at || around(at).includes(e)) ?? at; const place = said(own);
  const rest = alike.filter((e) => said(e) === place);
  const look = quote ? '' : cut(squash(at.getAttribute('class')), 60);
  return { ...(quote ? { quote } : {}), spot: `<${at.localName}${look && ` class="${look}"`}>${place}${rest.length > 1 ? `, number ${rest.indexOf(own) + 1} of ${rest.length} like it` : ''}` };
}
