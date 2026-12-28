// What the user enters on an item: a draft that carries the content key of its element as it was on screen.
// A pick or tick counts only for that version. What was typed stays and always goes out, marked if its element has changed.
import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { Address, OnScreen } from '@/runtime/host';
import { isJudged, isOutdated, itemOf, keyAt, namedBy, pickIs, waitsAt } from '../../../shared/names.js';
import { openQuestion, placesOf } from './ask';
import * as drafts from './drafts';
import type { Pending, Section } from './drafts';
import { isAmong, offeredVersion, optionsAt, positionsAt, positionsOf, tellPositions, watchOffered, type Position, type Positions } from './offered';
import { getState, subscribe as watchPage, useStable, useSurface, type Keys } from './page';

/** What an element and its entries are keyed by, in one version of its item. */
export type Shown = { keys: Keys; entries: Keys };
const NONE: Shown = { keys: {}, entries: {} };
/** `seen`: the content key it was made on; `about`: for words, the entries that its address named, with their keys; `answer`: words that answer a question go by its key alone, so they have none; `itemAt`: when the conductor had last sent anything then.
 *  `holds`: for a comment at a position, what stood there (`Position`), empty if that could not be told apart. `quote`, `spot`: for a comment that Point made on something in the element, its words and which one it is (`spotOf`, spot.ts). `option`: for a value, that it was picked from a list; `about` names what was picked too, if that is an entry. */
export type Draft = { ref: string; seen?: string; about?: Keys; itemAt?: number; [k: string]: any };
const isDecision = (section: Section) => section === 'answers' || section === 'ticks';
const isSame = (d: Draft, { keys }: Shown) => !d.seen || d.seen === keyAt(keys, d.ref);
/** Whether a decision no longer holds, or words are about something that has changed. */
export const isOld = (section: Section, d: Draft | undefined, shown: Shown) => !!d && (isDecision(section) ? !isSame(d, shown) : isOutdated(d, shown));
const shownNow = (d: Draft): Shown => getState().items[itemOf(d.ref)] ?? NONE;
/** Whether it answers what was asked at `asked` around it: it was made on what the conductor sent last there, after that. What a file changed since does not count, except for a pick or tick, which is on exact content. */
export const isForNow = (section: Section, d: Draft, asked = 0): boolean => {
  const { items, sentAt } = getState();
  return isSame(d, shownNow(d)) || (!isDecision(section) && !!items[itemOf(d.ref)] && (d.itemAt ?? 0) >= Math.max(asked, keyAt(sentAt, d.ref) ?? 0));
};

// ── What a Send would carry now ──
const keyNow = (d: Draft) => keyAt(shownNow(d).keys, d.ref);
/** Where the thing stands that a comment was written on, in the version of these positions; null when it is not certain that it is still there. */
function placeOf(d: Draft, key: string | undefined, now: Positions | undefined): Position | null {
  if (d.seen !== undefined && d.seen === key) return { ref: d.ref, label: d.label };
  for (const h of d.holds ?? []) { const at = now?.of.get(h); if (at) return at; }
  return null;
}
type Judged = Pick<Pending, 'answers' | 'ticks' | 'fields'>;
/** Not sent: `gone`, picks whose field, or what was picked, is no longer there, and answers to a question that is no longer open; `kept`, what is judged by data that waits. */
type Now = Pending & { gone: Pick<Pending, 'answers' | 'fields'>; kept: Judged };
function now(all: Pending): Now {
  const { items } = getState(); const gone: Now['gone'] = { answers: [], fields: [] };
  // An answer to the AskUserQuestion goes by its question alone.
  const split = (waits: boolean): Judged => { const of = (section: keyof Judged) => all[section].filter((d: any) => (d.question === undefined && isJudged(section, d) && waitsAt(items, d.ref)) === waits); return { answers: of('answers'), ticks: of('ticks'), fields: of('fields') }; };
  const p = { ...all, ...split(false) }; const kept = split(true);
  // A pick whose option is gone is no value: it stays a draft, and counts again when the option is back. Where the options are not known, as in a closed tab, its field tells.
  const fields = p.fields.flatMap((f) => {
    if (!f.option) return f;
    const { entries } = shownNow(f as any); const list = optionsAt(f.key, keyNow(f as any));
    if (list ? !list.length : list === undefined && pickIs(f.about, entries) === 'gone') { gone.fields.push(f); return []; }
    if (!isAmong(list, f.value)) return [];
    const still = Object.fromEntries(Object.keys(f.about ?? {}).filter((at) => Object.hasOwn(entries, at)).map((at) => [at, entries[at]]));
    return { ...f, given: list === undefined ? f.about : { ...namedBy(entries, f.ref), ...still } };
  });
  const comments = p.comments.map(({ holds, ...c }) => {
    if (holds === undefined) return c;
    const key = keyNow(c as any); const at = placeOf({ ...c, holds } as any, key, positionsAt(c.ref, key));
    return { ...c, place: at && { ref: at.ref, label: at.label, key } };
  });
  // One that may have arrived is not said to be not sent.
  const answers = p.answers.filter((a) => a.question === undefined || !!openQuestion(a.question) || !!a.tried || (gone.answers.push(a), false));
  return { ...p, answers, comments, fields, gone, kept };
}
let last: { of: unknown[]; is: Now } | null = null;
/** `place` and `given` say what the page knows in the version it shows: where a comment stands, and that an option is there. The server compares. */
export function pending(): Now {
  const p = drafts.pending(); const { items, ask, finished } = getState(); const of = [p, items, ask, finished, offeredVersion()]; // all that it depends on
  if (!last || last.of.some((x, i) => x !== of[i])) last = { of, is: now(p) };
  return last.is;
}
const watchPending = (fn: () => void) => { const off = [drafts.subscribe(fn), watchOffered(fn), watchPage(fn)]; return () => { for (const f of off) f(); }; };
/** What a Send would carry now. */
export const usePending = () => useStable(watchPending, pending);

// ── What is drawn: whoever shows drafts says which, by section and id, as long as it is on the page ──
const drawn = new Set<Set<string>>();
const watchers = new Set<() => void>();
export const watchDrawn = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const spot = (section: Section, id: string) => `${section}:${id}`;
const all = () => { const p = pending(); return (['comments', 'answers', 'ticks', 'fields'] as const).flatMap((section) => p[section].map((d) => spot(section, d.key))); };
/** Says that these are drawn; the result ends it. */
export function draws(spots: Set<string>): () => void {
  const tell = () => { if (all().some((x) => spots.has(x))) for (const fn of watchers) fn(); };
  drawn.add(spots); tell();
  return () => { drawn.delete(spots); tell(); };
}
/** Whether it shows on the page: its input is drawn, and a decision still holds. An entry of an own component counts as long as it is there, since
 *  the component may draw one at a time, as a chart does with its points, and mark the others by this. */
export const isShown = (section: Section, d: Draft): boolean => {
  if (d.question !== undefined) return !!openQuestion(d.question) && placesOf(getState().ask, d.question).length > 0;
  const now = shownNow(d); const isOwn = Object.hasOwn(now.entries, d.key) && !Object.hasOwn(now.keys, d.key);
  return (isOwn || [...drawn].some((spots) => spots.has(spot(section, d.key)))) && !(isDecision(section) && isOld(section, d, now));
};
/** What the page shows of a draft. A finished surface shows how things ended, so nothing that was not sent; the drafts are there again after Reopen. */
export const draftAt = (section: Section, id: string) => (getState().finished && section !== 'ui' ? undefined : drafts.get(section, id));
export const useFinished = () => useSurface((s) => s.finished);

/** The keys of the item being drawn, in the version that is drawn; outside of one, those of the item at `ref`. */
export function useShown(ref: string): Shown {
  const drawn = useContext(OnScreen);
  const open = useSurface((s) => { const i = drawn ? null : s.items[itemOf(ref)]; return i ? { keys: i.keys, entries: i.entries } : null; });
  return drawn ?? open ?? NONE;
}
export const useKeys = (ref: string): Keys => useShown(ref).keys;
const isBegun = (d: Draft | undefined) => !!d?.seen && !!(d.text || d.value);
/** `from`, for a pick: the address of what was picked, if it is an entry of its own.
 *  Typed words belong to what they were begun on, a pick to what it was made on last. A box at a position that is still empty goes along with what stood there. */
export function enter(section: Section, id: string, v: any, shown: Shown) {
  if (getState().finished && section !== 'ui') return;
  if (!v || section === 'ui') return void drafts.set(section, id, v);
  const old: Draft | undefined = drafts.get(section, id); let ref = v.ref ?? id; let label = v.label;
  const isEmptyBox = section === 'comments' && old?.holds !== undefined && !isBegun(old);
  const key = isEmptyBox ? keyAt(shown.keys, old.ref) : undefined; const at = isEmptyBox ? placeOf(old, key, positionsAt(old.ref, key)) : null;
  if (at) ({ ref, label } = at);
  if (old && !isDecision(section) && ((isBegun(old) && !v.option && !old.option) || (isEmptyBox && !at))) {
    drafts.set(section, id, { ...v, ref: old.ref ?? ref, seen: old.seen, about: old.about, itemAt: old.itemAt, label: old.label, holds: old.holds }); return;
  }
  const { from, ...value } = v; const seen = keyAt(shown.keys, ref); const here = section === 'comments' ? positionsAt(ref, seen)?.at.get(ref) : undefined;
  drafts.set(section, id, { ...value, ref, label, seen, ...(isDecision(section) || v.answer ? {} : { about: { ...namedBy(shown.entries, ref), ...(from ? namedBy(shown.entries, from) : {}) } }), itemAt: getState().at, ...(here ? { holds: here.holds ?? [] } : {}) });
}
/** `{value, old, set}`: `old` holds a pick or tick on an earlier version, which does not count as made; for typed words it is the same as `value`. */
export function useEntry(section: Section, id: string) {
  const shown = useShown(id); useFinished();
  const d = useStable(drafts.subscribe, () => draftAt(section, id));
  useLayoutEffect(() => (section === 'ui' ? undefined : draws(new Set([spot(section, id)]))), [section, id]);
  const old = section !== 'ui' && isOld(section, d && { ...d, ref: d.ref ?? id }, shown) ? d : undefined;
  return { value: old && isDecision(section) ? undefined : d, old, set: (v: any) => enter(section, id, v, shown) };
}
/** For a hook whose component asks for fields one by one: each that it names here while it is drawn. */
export function useDrawnFields(): (id: string) => void {
  const now = new Set<string>(); const last = useRef<{ spots: string; end: () => void } | null>(null);
  useLayoutEffect(() => {
    const spots = [...now].join('\n');
    if (last.current?.spots === spots) return;
    last.current?.end(); last.current = { spots, end: draws(now) };
  });
  useLayoutEffect(() => () => { last.current?.end(); last.current = null; }, []);
  return (id) => { now.add(spot('fields', id)); };
}
export const drawsFields = (ids: string[]) => draws(new Set(ids.map((id) => spot('fields', id))));
/** Ticks on rows of this table that have changed or gone since. */
export function useOldTicks(table: string): (Draft & { key: string })[] {
  const shown = useShown(table);
  return useStable(drafts.subscribe, () => drafts.pending().ticks.filter((d) => d.ref.startsWith(`${table}/`) && isOld('ticks', d as any, shown))) as any;
}

// ── Comments at positions ──
/** Address → the key of the comment that belongs there now, those that Point made on something in it aside. */
function commentsAt(now: Positions, element: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, d] of Object.entries(drafts.all('comments'))) {
    const at = d.ref?.startsWith(`${element}/`) && !d.quote && !d.spot ? placeOf(d, now.key, now)?.ref : undefined;
    if (at && now.at.has(at)) out[at] ??= id;
  }
  return out;
}
/** The key for a new comment: one that was written here can stand elsewhere now, and keeps its own. */
function freeKey(key: string): string { let free = key; for (let n = 2; drafts.get('comments', free); n++) free = `${key}##${n}`; return free; }
/** The key of the comment on an element, or on something in it (`spotOf`, spot.ts), for a tap that names it. */
export function commentKey(ref: string, { quote, spot: which }: { quote?: string; spot?: string }, shown: Shown): string {
  const key = quote || which ? `${ref}#${quote ?? ''}${which ? ` ${which}` : ''}` : ref; const now = keyAt(shown.keys, ref); const all = positionsAt(ref, now);
  if (!all?.at.has(ref)) return key;
  return Object.entries(drafts.all('comments')).find(([, d]) => d.ref && d.quote === quote && d.spot === which && placeOf(d, now, all)?.ref === ref)?.[0] ?? freeKey(key);
}
/** What a comment that Point made on something in an element is on, in words. */
export const calledOf = (d: { quote?: string; spot?: string; [k: string]: any }) => (d.quote ? `“${d.quote}”` : d.spot ? 'something without text' : undefined);
/** For components: see `@surface/kit`. */
export function usePositions(positions: Position[]): { commented: string[]; keyOf: (ref: string) => string } {
  const own = useContext(Address); const key = keyAt(useShown(own).keys, own); const finished = useFinished();
  const now = useMemo(() => positionsOf(key, positions), [key, positions]);
  useLayoutEffect(() => tellPositions(own, now), [own, now]);
  const keys = useStable(drafts.subscribe, () => (finished ? {} : commentsAt(now, own)));
  return { commented: Object.keys(keys), keyOf: (ref) => keys[ref] ?? freeKey(ref) };
}
