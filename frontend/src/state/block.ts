// What a tap names: the smallest block around it that a reader sees as one thing, or what a component marked as one with `data-whole`.
import { above, drawn, drawnSvg, OURS, squash } from './words';

/** Used as one, whatever is in it. */
const CONTROL = 'button, input, select, textarea, label, summary';
/** HTML's elements for a piece of text. In a flex row the computed `display` no longer tells them from a block. */
const TEXT = 'span, b, strong, i, em, u, s, del, ins, small, sub, sup, mark, code, kbd, samp, var, abbr, cite, q, time, output';
/** Says nothing of what it holds. */
const BARE = `div, a, svg, ${TEXT}`;

/** Only an address that the page gave counts: free HTML, in its shadow tree, can write any. */
const isHost = (e: Element) => e.hasAttribute('data-ref') && !(e.getRootNode() instanceof ShadowRoot);
/** The addressed element around it, also from inside free HTML. */
export function hostOf(e: Element | null): HTMLElement | null { for (; e; e = above(e)) if (isHost(e)) return e as HTMLElement; return null; }
/** `false` is what React writes for `data-whole={false}`. */
const isWhole = (e: Element) => e.hasAttribute('data-whole') && e.getAttribute('data-whole') !== 'false';

/** What was worked out once: whether a piece is only part of a line, and whether an SVG is a drawing. It holds while the page stands still, as during one tap. */
export const known = () => ({ lines: new Map<Element, boolean>(), drawings: new Map<Element, boolean>() });
type Known = ReturnType<typeof known>;

/** Whether it stands in a line with what is beside it. In a flex row only what matches `inFlex` does. */
function isInRow(e: Element, inFlex: string) {
  const { display, flexDirection } = getComputedStyle(above(e)!);
  if (/flex|grid/.test(display)) return display.includes('flex') && flexDirection.startsWith('row') && e.matches(inFlex);
  return /^(inline|contents)/.test(getComputedStyle(e).display);
}
const isPiece = (e: Element) => !e.matches(CONTROL) && isInRow(e, `svg, img, ${TEXT}`);
const isBeside = (e: Element) => isInRow(e, `svg, img, a, ${TEXT}, ${CONTROL}`);
const counts = (n: Node) => (n instanceof Text ? !!n.data.trim() : n instanceof Element && !n.matches(OURS) && getComputedStyle(n).display !== 'none');
const hasWords = (n: Node) => n instanceof Text || (!(n as Element).matches('svg, img') && !!squash(drawn(n as Element)));
/** Whether it is only part of a line that has words. Every piece of one line has the same answer. */
function isInLine(e: Element, { lines }: Known) {
  const was = lines.get(e);
  if (was !== undefined) return was;
  if (!isPiece(e)) return false;
  const run: Element[] = [e]; let length = 1; let worded = hasWords(e);
  // Only as far as it takes to know.
  for (const to of ['previousSibling', 'nextSibling'] as const) for (let n = e[to]; n && !(length > 1 && worded); n = n[to]) {
    if (!counts(n)) continue;
    if (!(n instanceof Text) && !isBeside(n as Element)) break;
    length++; worded ||= hasWords(n);
    if (n instanceof Element && isPiece(n)) run.push(n);
  }
  const is = length > 1 && worded;
  for (const piece of run) lines.set(piece, is);
  return is;
}
function isAlone(e: Element) {
  let seen = 0;
  for (const n of e.parentNode!.childNodes) if (counts(n) && ++seen > 1) return false;
  return true;
}
/** Whether it is a drawing, and not an icon: a `title` of its own only names an icon. */
function hasText(svg: Element, { drawings }: Known) {
  let is = drawings.get(svg);
  if (is === undefined) drawings.set(svg, is = [...svg.querySelectorAll('text, foreignObject, :scope * title')].some((e) => squash(drawnSvg(e))));
  return is;
}

/** The smallest block around `at` that a reader sees as one thing. `at` has a host around it. A mark can be around that host. */
export function blockOf(at: Element, so = known()): Element {
  let whole: Element | null = null;
  for (let a: Element | null = at; a; a = above(a)) if (isWhole(a)) whole = a;
  if (whole) return whole;
  for (let a: Element | null = at; a; a = above(a)) { if (a.matches(CONTROL)) return a; if (isHost(a)) break; }
  const svg = (at as SVGElement).ownerSVGElement ?? (at.localName === 'svg' ? at : null);
  if (svg && hasText(svg, so)) return at.closest('text') ?? at;
  let e = svg ?? at; let best = e;
  while (!isHost(e)) {
    if (isInLine(e, so)) best = e = above(e)!;
    else if (!e.matches(BARE)) return e;
    else if (!isAlone(e)) return best;
    else e = above(e)!;
  }
  return best;
}
