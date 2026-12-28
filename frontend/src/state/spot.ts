// What an element is called in a comment: its words, and where they could be those of another one, what it is and what is around it.
import { blockOf, known } from './block';
import { above, cut, fold, OURS, squash, words } from './words';

/** Every element below, in the order of the document, also in free HTML. */
const below = (root: ParentNode): Element[] => [...root.children].flatMap((e) => (e.matches(OURS) ? [] : [e, ...(e.shadowRoot ? below(e.shadowRoot) : []), ...below(e)]));
const stringsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsIn) : []);

/** The classes as they stand in the source. What `@surface/ui` draws has those of its own source, which its user does not have. */
const lookOf = (e: Element) => (e.hasAttribute('data-slot') ? '' : cut(squash(e.getAttribute('class')), 60));

/** `quote`: the words of an element in the one at the address `ref`. `spot`: which element it is, for a reader who has the source and the data of the item but
 *  not the page; undefined where the words are enough. They are not when another element has them too, or when they stand in the data a second time, as in a closed step. */
export function spotOf(at: Element, ref: string, data: unknown): { quote?: string; spot?: string } {
  const quote = cut(words(at)); const same = fold(quote);
  const hosts = new Set<Element>(document.querySelectorAll(`.canvas [data-ref="${CSS.escape(ref)}"]`));
  const isLike = quote ? (e: Element) => fold(cut(words(e))) === same : (e: Element) => e.localName === at.localName && lookOf(e) === lookOf(at) && !words(e);
  const so = known();
  const around = (e: Element) => { const out: Element[] = []; for (let a = above(e); a && !hosts.has(a); a = above(a)) out.push(a); return out; };
  const like = new Set([...new Set([...hosts].flatMap(below))].filter((e) => e === at || (!hosts.has(e) && e.checkVisibility() && isLike(e) && blockOf(e, so) === e)));
  // Of those in each other, such as a button and the text in it, the outermost counts.
  const alike = [...like].filter((e) => !around(e).some((a) => like.has(a)));
  if (quote && alike.length < 2) {
    // By case too, unless CSS may have changed it: an id often is its label in lower case.
    const by = [at, ...at.querySelectorAll('*')].some((e) => getComputedStyle(e).textTransform !== 'none') ? fold : squash;
    if (stringsIn(data).filter((s) => by(cut(squash(s))) === by(quote)).length < 2) return { quote };
  }
  const holds = new Map<Element, number>();
  for (const e of alike) for (const a of around(e)) holds.set(a, (holds.get(a) ?? 0) + 1);
  /** Its row or step: the largest that holds no other like it, else the nearest that at least leaves some out; for a shape without one, the nearest with words,
   *  as also where there is no other like it. */
  const boxOf = (e: Element) => {
    const all = around(e).filter((a) => words(a)); const few = all.filter((a) => holds.get(a)! < alike.length);
    return alike.length < 2 ? all[0] : few.findLast((a) => holds.get(a) === 1) ?? few[0] ?? ((e as SVGElement).ownerSVGElement ? all[0] : undefined);
  };
  const said = (e: Element) => { const box = boxOf(e); return box ? ` in <${box.localName}> "${cut(words(box))}"` : ''; };
  const own = alike.find((e) => e === at || around(at).includes(e)) ?? at; const place = said(own);
  const rest = alike.filter((e) => said(e) === place);
  const look = quote ? '' : lookOf(at);
  return { ...(quote ? { quote } : {}), spot: `<${at.localName}${look && ` class="${look}"`}>${place}${rest.length > 1 ? `, number ${rest.indexOf(own) + 1} of ${rest.length} ${quote ? 'with these words' : 'like it'}` : ''}` };
}
