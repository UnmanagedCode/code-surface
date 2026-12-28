// What waits on the user and what changed: the one place that decides it. The server says what waits (`needs`); what changed is
// found here, by comparing what the surface holds with what was last seen in this browser.
// Three snapshots: `now`, what the surface holds; `seen`, what was looked at, kept in localStorage and shared by the tabs;
// `base`, what the marks compare with. A mark is `now` against `base`, a count is `now` against `seen`: so the count goes down as soon
// as a change was looked at, while its mark stays for the reader until `settle`, which goes item by item.
import { useSyncExternalStore } from 'react';
import { isBare } from '@/runtime/host';
import { componentOf, entriesOf, itemOf } from '../../../shared/names.js';
import { placesOf as askedAtPlaces } from './ask';
import * as drafts from './drafts';
import { isForNow, isShown, pending, watchDrawn, type Draft } from './entries';
import { watchOffered } from './offered';
import { getState, subscribe as watchPage, useStable, type ItemState, type ServerState } from './page';

/** `of`: address → hash, of the item and of each entry with an id in its data. `lines`: hashes of the lines of its texts. `at`: when it was sent.
 *  Of the AskUserQuestion in the item: `asked`, the addresses that hold it; `rest`, the hash of the item without it; `alone`, whether it is all of the data. */
type Print = { at: number; of: Record<string, string>; lines: string[]; asked: string[]; rest: string; alone: boolean };
type Snapshot = Record<string, Print>;
export type News = 'new' | 'changed';
export type Mark = 'waiting' | 'unsent' | News;

/** On screen for so long, it counts as seen. */
const LOOK_MS = 1000;
const LOOK_EVERY_MS = 250;
/** An item with more lines than this gets no marks at its paragraphs. */
const MOST_LINES = 3000;

let now: Snapshot = {};
/** Null: this browser never had the surface open. That is not the same as having seen it empty. */
let seen: Snapshot | null = null;
let base: Snapshot = {};
let sent: number | undefined;
let place: string | null = null; // the storage key
const listeners = new Set<() => void>();
const notify = () => { fresh.clear(); for (const fn of listeners) fn(); };
const watchMarks = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** Whatever a mark depends on. */
const watch = (fn: () => void) => { const off = [watchPage(fn), drafts.subscribe(fn), watchDrawn(fn), watchOffered(fn), watchMarks(fn)]; return () => { for (const f of off) f(); }; };

// ── What is compared ──
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 53 bits of a string (cyrb53). */
function hash(s: string): string {
  let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** White space and the order of keys make no difference. */
function printOf(name: string, { kind, title, data, components }: ItemState, at: number, ask: ServerState['ask']): Print {
  const of: Print['of'] = {}; const lines = new Set<string>();
  const textOf = (v: any): string => {
    if (typeof v === 'string') { for (const l of v.split('\n')) if (tidy(l)) lines.add(hash(tidy(l))); return JSON.stringify(tidy(v)); }
    if (Array.isArray(v)) return `[${v.map(textOf).join()}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${textOf(v[k])}`).join()}}`;
    return String(v);
  };
  const head = JSON.stringify([kind, tidy(title ?? ''), components[componentOf(kind)] ?? null]);
  of[name] = hash(head + textOf(data));
  const questions = new Set(ask.questions.map((q) => q.id));
  const isAsk = (v: any) => v?.id === ask.id && Array.isArray(v.questions);
  const isAsked = (e: any) => questions.has(e?.id) || isAsk(e?.data); // a question, or a part that draws the ask
  const without = (v: any): any => (isAsk(v) ? null : Array.isArray(v) ? v.filter((e) => !isAsked(e)).map(without) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, without(x)])) : v);
  const asked: string[] = [];
  for (const [ref, entry] of entriesOf(name, data) as [string, any][]) {
    of[ref] = hash((of[ref] ?? '') + textOf(entry));
    if (isAsked(entry) || asked.some((a) => ref.startsWith(`${a}/`))) asked.push(ref);
  }
  const all = lines.size > MOST_LINES ? [] : [...lines];
  return { at, of, lines: all, asked, rest: hash(head + textOf(without(data))), alone: isAsk(data) };
}
const hashOf = (s: Snapshot | null, name: string) => s?.[name]?.of[name];
const unseen = () => Object.keys(now).filter((n) => hashOf(now, n) !== hashOf(seen, n));

// ── The snapshots ──
const read = (): Snapshot | null => { try { return JSON.parse(localStorage.getItem(place!)!); } catch { return null; } };
/** Another tab may have seen more: it is read again before each change. */
function keep(change: (s: Snapshot) => void) {
  seen = { ...(read() ?? seen) }; change(seen);
  try { localStorage.setItem(place!, JSON.stringify(seen)); } catch { /* full or blocked: the page still holds it */ }
}
/** Ends the marks of what was seen, on all items or on one. */
function settle(name?: string) {
  if (name === undefined) { base = { ...seen }; return; }
  if (seen?.[name]) base[name] = seen[name]; else delete base[name];
}
const arrived = new Map<string, number>(); // item → when it became what it is now
const keyed = new Map<string, string>(); // item → its content key, which tells that its print still holds
const unread = new Set<string>(); // items without data at the first visit: they belong to it

/** Takes a new state of the surface, right before the page draws it, so that a mark comes with its content. */
export function take(next: ServerState) {
  look(); // what was seen by now ends its mark with this state
  const t = Date.now(); const old = now; now = {};
  for (const [name, item] of Object.entries(next.items)) {
    if (isBare(item.kind)) continue;
    const at = next.sentAt[name]; const key = item.keys[name]; const had = old[name];
    if (item.waiting) { if (had) now[name] = had; continue; }
    now[name] = had && keyed.get(name) === key ? { ...had, at } : printOf(name, item, at, next.ask);
    keyed.set(name, key);
    if (hashOf(now, name) !== had?.of[name]) { arrived.set(name, t); settle(name); }
  }
  const names = Object.keys(now);
  if (!seen) { // a first visit: all of it is new, so nothing is marked
    keep((s) => Object.assign(s, now)); settle();
    for (const [n, item] of Object.entries(next.items)) if (item.waiting) unread.add(n);
  } else {
    const late = names.filter((n) => unread.delete(n));
    if (late.length) { keep((s) => { for (const n of late) s[n] = now[n]; }); for (const n of late) settle(n); }
    const had = seen;
    if (next.sent && next.sent.at !== sent) settle();
    const gone = Object.keys(had).filter((n) => !next.items[n]);
    const same = names.filter((n) => hashOf(now, n) === hashOf(had, n) && now[n].at !== had[n].at);
    if (gone.length || same.length) keep((s) => { for (const n of gone) delete s[n]; for (const n of same) s[n] = now[n]; });
  }
  sent = next.sent?.at;
  seeAnswered(getState().ask, next.ask, old);
  notify(); follow();
}

/** A question of the conductor that stops waiting, or gets its answer, was before the user as what waits on them. Its arrival is not counted as a change after that:
 *  where it is shown, and as it was before this state, it counts as seen. What else is new around it does not. */
function seeAnswered(was: ServerState['ask'], is: ServerState['ask'], old: Snapshot) {
  const answered = !Object.keys(was.said).length && Object.keys(is.said).length > 0;
  if (was.id !== is.id || !(answered || (was.waits && !is.waits))) return;
  const names = [...new Set(Object.keys(is.at).map(itemOf))].filter((n) => now[n] && hashOf(now, n) === hashOf(old, n));
  if (!names.length) return;
  const whole = new Set(names.filter((n) => { const had = read()?.[n] ?? seen?.[n]; return had ? had.rest === now[n].rest : now[n].alone; }));
  const taken = (had: Print, n: string): Print => ({ ...had, of: { ...had.of, ...Object.fromEntries(now[n].asked.map((ref) => [ref, now[n].of[ref]])) } });
  keep((s) => { for (const n of names) { if (whole.has(n)) s[n] = now[n]; else if (s[n]) s[n] = taken(s[n], n); } });
  for (const n of names) { if (whole.has(n)) settle(n); else if (base[n]) base[n] = taken(base[n], n); }
}

// ── What is marked ──
const parent = (ref: string) => ref.slice(0, Math.max(0, ref.lastIndexOf('/')));
/** An entry inside of something new is not marked itself. */
function newsOf(ref: string): News | null {
  const name = itemOf(ref); const is = now[name]?.of[ref]; const was = base[name]?.of;
  if (is === undefined || is === was?.[ref]) return null;
  if (was?.[ref] !== undefined) return 'changed';
  return ref === name || was?.[parent(ref)] !== undefined ? 'new' : null;
}
/** Whether something on this element or in it was entered, not sent, and is as `test` asks. */
function hasDraft(ref: string, test: (section: 'comments' | 'answers' | 'ticks' | 'fields', d: Draft) => boolean): boolean {
  const all = pending(); const { kept } = all; const { ask } = getState();
  // An answer to the AskUserQuestion is on every address that shows its question.
  const isIn = (d: any) => [d.ref, ...(d.question === undefined ? [] : askedAtPlaces(ask, d.question))].some((a) => `${a}/`.startsWith(`${ref}/`));
  return (['comments', 'answers', 'ticks', 'fields'] as const).some((section) => [...all[section], ...(section === 'comments' ? [] : kept[section])].some((d) => isIn(d) && test(section, d as any)));
}
/** Whether this waits and nothing that was entered answers it, on the page or in a dialog that is closed: what lies there from before it was asked does not. A plan waits until it is decided, whatever was noted on it. */
const isAsked = (ref: string) => {
  const { needs, plans, askedAt, ask } = getState();
  if (!needs.includes(ref)) return false;
  if (plans[ref]) return true;
  const here = ask.waits ? ask.at[ref] : undefined; // questions of the AskUserQuestion: each of them needs its answer
  if (here && here.every((id) => pending().answers.some((a) => a.question === id))) return false;
  return !hasDraft(ref, (section, d) => (!here || d.question === undefined) && isForNow(section, d, askedAt[ref]));
};
/** A value of `useValues` that shows at this very entry: nothing else there says that it is the user's own. */
const isValueAt = (ref: string) => hasDraft(ref, (section, d) => d.start !== undefined && !!d.about && Object.keys(d.about)[0] === ref && isShown(section, d));
function markOf(ref: string): Mark | null {
  const { plans, finished } = getState();
  if (isAsked(ref)) return isValueAt(ref) ? 'unsent' : 'waiting';
  return !finished && !plans[ref] && hasDraft(ref, isShown) ? 'unsent' : newsOf(ref);
}
/** What waits, without what the user has dealt with but not sent; and the items that the conductor sent again with other content, unless something in them waits. */
function attention() {
  const { needs, order, ask, plans, askedAt } = getState(); const all = needs.filter(isAsked); const waits = new Set(all.map(itemOf));
  // An AskUserQuestion that is shown in several places is one thing to do: it counts at its first place.
  const places = all.filter((ref) => ask.waits && ask.at[ref] && !plans[ref] && !askedAt[ref]).sort((a, b) => order.indexOf(itemOf(a)) - order.indexOf(itemOf(b)));
  const waiting = all.filter((ref) => !places.slice(1).includes(ref));
  return { waiting, changed: order.filter((n) => now[n] && hashOf(now, n) !== hashOf(seen, n) && now[n].at !== seen?.[n]?.at && !waits.has(n)) };
}

const fresh = new Map<string, Set<string> | null>(); // item → its new lines
/** The hashes of the lines that were not there before, for a text on a changed element; null when none is to be marked. */
function freshAt(ref: string): Set<string> | null {
  const name = itemOf(ref); let at = ref;
  while (at && now[name]?.of[at] === undefined) at = parent(at);
  if (!at || newsOf(at) !== 'changed') return null;
  if (!fresh.has(name)) { const was = new Set(base[name].lines); const lines = now[name].lines.filter((l) => !was.has(l)); fresh.set(name, was.size && lines.length ? new Set(lines) : null); }
  return fresh.get(name)!;
}
/** Whether a line of a text is new, or null when no line of it is. */
export function useFreshLines(ref: string): Set<string> | null { const get = () => freshAt(ref); return useSyncExternalStore(watchMarks, get, get); }
export const isFresh = (lines: Set<string>, line: string) => lines.has(hash(tidy(line)));

export const useMarkAt = (ref: string): Mark | null => useStable(watch, () => markOf(ref));
/** What a named element carries for its change: `data-mark` tells where it is, and the classes draw it (index.css) unless `show` is false. */
export function usePlace(ref: string, show = true): { 'data-mark'?: News; marks: string } {
  const { news, waits } = useStable(watch, () => ({ news: newsOf(ref), waits: markOf(ref) === 'waiting' }));
  return { 'data-mark': news ?? undefined, marks: show ? `${news ? 'bar' : ''} ${waits ? 'waits' : ''}`.trim() : '' };
}

// ── Where it is on the page ──
/** Not what a closed fold or tab holds: `details` still gives that a box. */
const isDrawn = (e: Element) => e.checkVisibility({ visibilityProperty: true });
/** The elements that are drawn at an address: a wrapper that has no box itself stands for what is in it. */
const elementsAt = (ref: string) => [...document.querySelectorAll<HTMLElement>(`.canvas [data-ref="${CSS.escape(ref)}"]`)].flatMap((e) => (e.matches('.contents') ? [...e.children] as HTMLElement[] : [e])).filter(isDrawn);
/** A block of text that is as it was. */
const STALE = '.md > :not(.fresh, ul, ol), .md li:not(.fresh)';
/** The smallest named element that holds the change, unless only some of its text changed: then that text. index.css draws by the same rule. */
function isPlace(e: Element): boolean {
  if (!e.matches('[data-mark]')) { const around = e.closest('[data-mark]'); return !(around && isPlace(around)); }
  return !e.querySelector('[data-mark]') && !(e.querySelector('.fresh') && e.querySelector(STALE));
}
function placesOf(name: string): HTMLElement[] {
  const all = elementsAt(name);
  const inner = all.flatMap((e) => [...(e.matches('[data-mark], .fresh') ? [e] : []), ...e.querySelectorAll<HTMLElement>('[data-mark], .fresh')]).filter((e) => isDrawn(e) && isPlace(e));
  return inner.length ? inner : all.slice(0, 1);
}
/** Whether its beginning can be seen, or what is in view of it when that is further up: not scrolled away, and not covered. */
function isOnScreen(e: Element): boolean {
  const [r] = e.getClientRects(); // its first line, for one that runs over several
  if (!r) return false;
  const f = (e.closest('main, [data-dock]') ?? document.documentElement).getBoundingClientRect();
  const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 24), f.top + 1), f.bottom - 1);
  if (y < r.top || y > r.bottom) return false;
  return e.contains(document.elementFromPoint((Math.max(r.left, f.left) + Math.min(r.right, f.right)) / 2, y));
}

// ── What counts as seen ──
let acted = 0; let shown = 0; let timer: ReturnType<typeof setInterval> | undefined;
const watched = new WeakMap<Element, { from: number; met?: number }>();
function look() {
  const left = unseen();
  if (!left.length) { clearInterval(timer); timer = undefined; return; }
  if (document.hidden || !document.body.clientWidth) return; // a folded frame has no width
  const t = Date.now();
  const isMet = (e: Element, since: number) => {
    const w = watched.get(e);
    if (w?.met && w.met > since) return true;
    if (!isOnScreen(e)) { watched.delete(e); return false; }
    const from = Math.max(w?.from ?? t, since, shown); const met = t - from >= LOOK_MS && acted > since;
    watched.set(e, { from, ...(met ? { met: t } : {}) });
    return met;
  };
  const done = left.filter((n) => { const since = arrived.get(n) ?? 0; return acted > since && placesOf(n).map((e) => isMet(e, since)).every(Boolean); });
  if (done.length) { keep((s) => { for (const n of done) s[n] = now[n]; }); notify(); }
}
/** Looks as long as there is something that was not seen. */
const follow = () => { if (unseen().length) timer ??= setInterval(look, LOOK_EVERY_MS); };

/** Starts on a surface; the result stops it. */
export function start(surface: string): () => void {
  place = `code-surface:${surface}:seen`;
  now = {}; seen = read(); sent = undefined; settle(); arrived.clear(); keyed.clear(); unread.clear();
  const off = new AbortController(); const { signal } = off; const quietly = { signal, capture: true, passive: true };
  // A browser reports a pointer that did not move when it draws something new under it.
  const act = (e: Event) => {
    if (e.type === 'pointermove' && !(e as PointerEvent).movementX && !(e as PointerEvent).movementY) return;
    acted = Date.now();
    // Who uses something has seen it, however short it was there.
    if (e.type === 'pointerdown' || e.type === 'keydown') for (let x = e.target as Element | null; x?.parentElement; x = x.parentElement) watched.set(x, { from: acted, met: acted });
  };
  for (const e of ['pointerdown', 'pointermove', 'wheel', 'touchmove', 'keydown']) addEventListener(e, act, quietly);
  document.addEventListener('visibilitychange', () => { shown = Date.now(); if (document.hidden) { settle(); notify(); } }, { signal });
  addEventListener('storage', (e) => { if (e.key === place) { seen = read() ?? seen; notify(); } }, { signal });
  return () => { off.abort(); clearInterval(timer); timer = undefined; };
}

// ── Going there ──
let last: { to: HTMLElement; at: number } | null = null;
/** Shows the next of these addresses, below the one shown last or below the top of the screen, and after the last one the first. */
export function jump(refs: string[]) {
  const { needs } = getState();
  const to = (ref: string): HTMLElement[] => {
    if (now[ref] && !needs.includes(ref)) { const all = placesOf(ref); const since = arrived.get(ref) ?? 0; return [all.find((e) => !((watched.get(e)?.met ?? 0) > since)) ?? all[0]].filter(Boolean); }
    for (let at = ref; at; at = parent(at)) { const [e] = elementsAt(at); if (e) return [e]; } // the conductor may mark what its component does not name
    return [];
  };
  const all = [...new Set(refs.flatMap(to))].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  if (!all.length) return;
  const from = last?.to.isConnected && (Date.now() - last.at < 1000 || isOnScreen(last.to)) ? last.to : null; // just now: it may still be scrolling there
  const top = document.querySelector('main')!.getBoundingClientRect().top;
  const e = all.find((x) => (from ? from !== x && from.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING : x.getBoundingClientRect().top >= top)) ?? all[0];
  last = { to: e, at: Date.now() };
  e.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  if (e.tabIndex < 0) { e.tabIndex = -1; e.addEventListener('blur', () => e.removeAttribute('tabindex'), { once: true }); }
  e.focus({ preventScroll: true });
  e.dataset.arrived = ''; setTimeout(() => delete e.dataset.arrived, 1400);
}
/** For components: see `@surface/kit`. */
export const useAttention = (): { waiting: string[]; changed: string[]; jump: (refs: string[]) => void } => ({ ...useStable(watch, attention), jump });
