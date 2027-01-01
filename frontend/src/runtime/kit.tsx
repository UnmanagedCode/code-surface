// What `@surface/kit` gives a component.
import { memo, useContext, useEffect, useState, useSyncExternalStore, type ElementType, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Section } from '@/state/drafts';
import { useLibrary } from '@/runtime/library';
import { cn } from '@/lib/utils';
import { words } from '@/runtime/data';
import { Address, Draw, Framed, Marked, useMarked } from '@/runtime/host';
import * as drafts from '@/state/drafts';
import { send as sendQueued, useGone, useQueued, type Entry } from '@/state/actions';
import { useEntry, usePending } from '@/state/entries';
import { isFresh, useFreshLines, useMarkAt, usePlace, type Mark as MarkName } from '@/state/marks';
import { getState, setState, useSurface as readSurface, type PageState } from '@/state/page';
import { useComment } from '@/components/CommentBox';
import { PartMark } from '@/components/Mark';
import { ID_RE } from '../../../shared/names.js';

/** `<Draw kind data title />` draws another kind in place. A built-in one written there as a string comes along; for a computed `kind`, import what it may name, such as `import '@surface/components/Form'`.
 *  `useLibrary(url, { styles, global })` loads a library from the web. */
export { Draw, useLibrary };

/** `<Card title>`: the frame of the built-in kinds, with a title, a comment button and the marks for what waits on the user or changed. `untitled` heads it when `title` is none. In a layout of your own, `className` changes its width and margins; `mark={false}` leaves out the marks, also in what it holds.
 *  An entry of `parts` has its title and comment button already: a `Card` with the same title or none draws only what it holds there. */
export { Card } from '@/components/Card';
/** `<Dock>` keeps what it holds at the bottom edge of the screen, `<Dock edge="top">` at the top, wherever it stands in your component. The rest of the surface scrolls beside it, never behind it.
 *  `<Dock edge="over">` lays it over the whole surface, and nothing under it takes input while the `Dock` is there, even an empty one: write `{open && <Dock edge="over">…</Dock>}`, and place what it holds with `fixed`. For a dialog or a panel, `@surface/components/Dialog` does that. */
export { Dock } from '@/components/Dock';
/** `<SendStatus />` says what became of what the user sent: refused and why, with a way to send it after all, or on its way.
 *  Put it where the user presses. One in a `Dock` speaks for the whole surface, and the others then show nothing. Without any, the page shows a refusal over its bottom edge. */
export { SendStatus } from '@/components/SendStatus';
/** `send()` sends everything queued as one message; `send((entry) => …)` only the entries of `useQueue` for which it returns true, and the rest stays queued.
 *  Resolves to whether it went; if not, all of it is still queued. For one press at once use the `send` that `useDraft` gives: a comment on the same element stays queued. */
export { send } from '@/state/actions';
/** `finish()` and `reopen()` the surface; `showList()` goes to the list of surfaces.
 *  `openSession(id)` opens a session's own page beside the surface: a worker's, or without `id` yours; `openSession(null)` closes it. */
export { finish, openSession, reopen, showList } from '@/state/actions';

/** Reads the surface's state: `useSurface((s) => s.title)`. Of use are `title`, `session`, `finished`, `online` (connected to the plugin),
 *  `sent` (`{ at }` from a send until you update the surface), `dialog` (the session that is open beside it) and `items`. */
export const useSurface = <T,>(read: (s: PageState) => T): T => readSurface(read);

/** What the user entered and has not sent: `{ text, setText, entries, gone }`. `text` is the message they are writing; it is also an entry, with the section "text".
 *  An entry is `{ section, key, ref, label, says, old, held, waits, edit(words), remove() }`: `label` names what it is about and `says` what was entered;
 *  `gone` lists what is not sent; list it where you list `entries`. A pick whose field is no longer there leaves with the next `send()`. One with `waits` stays: what it is about waits for its data.
 *  `old`: that has changed since; `held`: it is why a send was refused; `asked`: it answers your AskUserQuestion. On a finished surface both are empty; after Reopen all of it is there again. */
export function useQueue(): { text: string; setText: (words: string) => void; entries: Entry[]; gone: Entry[] } {
  const { text } = usePending(); const entries = useQueued(); const gone = useGone(); const finished = readSurface((s) => s.finished);
  return { text: finished ? '' : text, setText: (words) => { if (!getState().finished) drafts.setText(words); }, entries: finished ? [] : entries, gone: finished ? [] : gone };
}

/** `[on, setOn]`: while it is on, the user's next tap opens a comment on what they tap, and uses nothing; Escape ends it too. Mark with `data-ui` what must stay usable meanwhile. */
export const usePoint = (): [boolean, (on: boolean) => void] => [readSurface((s) => s.point), (on) => { if (!getState().finished) setState({ point: on }); }];

/** `<Mark />` is the label of `Card`, for this element or, with `address`, another; it lies over the top 16 px at the left of what it stands in, which must be positioned.
 *  `<Attention />` is the two counts in `top-strip`; a tap goes to the next. Both use only the two hooks below, so you can draw your own. */
export { Attention, Mark } from '@/components/Mark';
/** What to mark this element with, or the one at `address`: 'waiting' on the user, 'unsent' (entered, not sent), 'new' or 'changed' since the user last looked, or null.
 *  What you mark so must be a `Part` (with `mark={false}`, if you draw the mark yourself): that is how the page finds it, and knows that the user has seen it. */
export const useMark = (address?: string): MarkName | null => { const own = useContext(Address); return useMarkAt(address ?? own); };
/** `{ waiting, changed, jump }`: the addresses of what waits on the user, and the items that you changed and the user has not looked at, unless something in them waits;
 *  `jump(list)` shows the next address in a list. The theme's colours for them are `warning` and `news`. */
export { useAttention } from '@/state/marks';

/** `{ state, words, lasts }`: what code-conductor says of the session with the id `session`, now; without one, of the surface's conductor, which is you.
 *  `state` is 'working', 'you' (waits on the user), 'program' (on a program of its own), 'worker' (on a worker), 'job' (on a background job), 'idle', 'gone' (not running, which a killed worker reads as), 'crashed',
 *  or 'unknown' while the page is not told. `words` is the same in words for the user. `lasts` is how long, such as "2 min", and '' where nobody saw the state begin.
 *  It is the state itself, not what the agent reports. */
export { useSession } from '@/state/sessions';
/** `<SessionState session={id} />`: that state in words, with how long, as a label; without `session`, the conductor's. It uses only the hook above, so you can draw your own. */
export { SessionState } from '@/components/SessionState';

/** The address of the element this component draws, such as "options" or "options/sqlite". */
export const useAddress = () => useContext(Address);

/** What the user enters, kept in the browser until it is sent: `[value, set, send]`; `set(null)` takes it back.
 *  `send()` sends this entry at once and alone, also right after `set`. Without it, the entry waits for a send of what is queued.
 *  A draft belongs to its `id`, an address: two inputs need two, such as `${useAddress()}/size`.
 *  "fields" holds `{ label, value }`, "comments" `{ label, text }`, "ticks" `{ label }` for each ticked row; "ui" holds anything and is never sent.
 *  On a finished surface you get no draft, except of "ui": it shows how things ended. After Reopen it is there again.
 *  Once sent it is gone: to stay on the page, a value must come back in the data, or be entered with `useValues`. */
export function useDraft<T = any>(section: Exclude<Section, 'answers' | 'text'>, id: string, fallback: T | null = null): [T, (v: T | null) => void, () => Promise<boolean>] {
  if (!['comments', 'ticks', 'fields', 'ui'].includes(section)) throw new Error(`useDraft has no section "${section}". Use "fields" for what the user enters, "ticks" for rows that are ticked, "useAsk" to answer your AskUserQuestion, or put up a "choice".`);
  const { value, set } = useEntry(section, id);
  return [(value ?? fallback) as T, set, () => sendQueued((e) => e.section === section && e.key === id)];
}

/** `{ valueOf, goneOf, enter }`, for values that your data gives and the user changes, such as a slider or the column of a card. They go out as "fields".
 *  `valueOf(id, start)` is what to show at an address: what the user entered, else what they sent, else `start`, what your data says. On a finished surface it leaves out what was not sent: it is what they sent, else `start`. It is text, '' for none; only spaces are none.
 *  `enter(id, label, value, start)` queues a value as the words that you get; put back to what it would be without that, it is no longer queued.
 *  Where the user picks from a list, pass it as words: `valueOf(id, start, options)`. A pick that is no longer in it is '' and is not sent, and `goneOf(id, options)` gives its words, else '': say so at the field. It is back when the option is.
 *  Where the options stand beside the field in your data and not in it, as entries of their own, name the one picked: `enter(id, label, value, start, address)`.
 *  Pass the same `start` wherever you read or enter a value: a read without it does not show what was sent. What was sent shows until you write that entry again, or `start` is another, such as through a file: write the new value into the context. */
export { useValues } from '@/state/values';
/** `{ id, questions, open, answerOf, pick, write }`, to draw your latest AskUserQuestion yourself: bind to `$ask`, whose questions and options have ids.
 *  `id` and `questions` are those of your latest ask; data with another `id` is not what you wait on. `open`: you still wait on it.
 *  `answerOf(questionId)` gives `{ picked, words, answered }`: the ids of the chosen options and the own words or note, while it is open as they are entered and after that as the user answered; `answered` once they did.
 *  `pick(questionId, optionId)` picks or takes back, one or several as the question allows; `write(questionId, words)` holds own words or a note. Both do nothing once it is no longer open.
 *  An answer waits for a send of what is queued, such as `send()`. */
export { useAsk } from '@/state/ask';
/** `{ commented, keyOf }`, for comments on what has only a position, such as a line by its number, so that they follow it when others come or go above.
 *  Give a list of `{ ref, label, holds }`, made with `useMemo`: the address, and in `holds` a list of texts that each tell the thing there from all others by exact comparison: with one in common it is the same thing. Leave `holds` out where two are alike.
 *  `keyOf(ref)` is the key for `useDraft('comments', …)` at an address, and `commented` lists those with a comment. One whose thing changed, went or has a double shows nowhere, and goes out as about the element around it. */
export { usePositions } from '@/state/entries';
/** `const pointed = usePointed(key)`: Point's box can be open on a key of `useDraft('comments', …)`. Then `pointed` is not null: leave your own box for that key out,
 *  so that there is one, and where the user would open it call `pointed()`, which moves the focus to Point's. */
export { usePointed } from '@/components/CommentBox';

const kept = new Map<string, unknown>();
const keepers = new Set<() => void>();
const watchKept = (fn: () => void) => { keepers.add(fn); return () => { keepers.delete(fn); }; };
/** useState that belongs to the element, not to the component's version: a new version of the component finds it again. */
export function useKept<T>(name: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const key = `${useContext(Address)}:${name}`;
  const read = () => kept.get(key);
  const v = useSyncExternalStore(watchKept, read, read);
  const value = (v === undefined ? initial : v) as T;
  return [value, (next) => {
    kept.set(key, typeof next === 'function' ? (next as (old: T) => T)((kept.has(key) ? kept.get(key) : initial) as T) : next);
    for (const fn of keepers) fn();
  }];
}

const COLORS = { text: '--foreground', muted: '--muted-foreground', line: '--border', primary: '--primary', success: '--success', warning: '--warning', danger: '--destructive' };
type Colors = Record<keyof typeof COLORS, string>;
const readColors = () => { const css = getComputedStyle(document.documentElement); return Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, css.getPropertyValue(v).trim()])) as Colors; };
/** The theme's colours as values, for what takes no classes, such as a canvas. They change with the theme. */
export function useColors(): Colors {
  const [colors, setColors] = useState<Colors>(() => (typeof document === 'undefined' ? COLORS : readColors()));
  useEffect(() => {
    const look = () => setColors((old) => { const now = readColors(); return JSON.stringify(now) === JSON.stringify(old) ? old : now; });
    look();
    const o = new MutationObserver(look);
    o.observe(document.documentElement, { attributes: true });
    return () => o.disconnect();
  }, []);
  return colors;
}

/** A named element the user can comment on. Its address is its parent's plus `id`.
 *  Its comment button is its first child. As a table row, `as="tr"`, it has none: the user comments on it with Point.
 *  It shows that it waits on the user, and where in it something changed; `mark={false}` leaves that to you, also in what it holds.
 *  It has padding, room for the frame and label of what waits; your classes change it, per side. With less than 12 px at the top only the frame shows. `mark={false}` leaves out the marks and that padding. */
export function Part({ id, label, as: As = 'div', mark: asked, className, children, ...rest }: { id: string; label?: string; as?: ElementType; mark?: boolean; className?: string; children?: ReactNode; [k: string]: unknown }) {
  const parent = useContext(Address);
  const ref = parent ? `${parent}/${id}` : id;
  const name = label ?? id;
  // The button floats, so whatever the part holds flows around it.
  const { button, box } = useComment(ref, name, 'float-right -mt-1.5 mb-1.5 ml-1');
  const around = useContext(Marked); const mark = asked ?? around ?? true;
  const { marks, ...place } = usePlace(ref, mark);
  return <Address.Provider value={ref}><Marked.Provider value={mark}>{As === 'tr' ? <tr {...rest} className={cn(className, marks)} {...place} data-ref={ref} data-label={name}>{children}</tr>
    : <As {...rest} className={cn('part', mark && 'roomy', className, marks)} {...place} data-ref={ref} data-label={name}>{button}{mark && <PartMark address={ref} />}{children}{box && <div className="clear-both mt-2" data-ui>{box}</div>}</As>}</Marked.Provider></Address.Provider>;
}

/** `<Parts parts={data.parts} />` draws the `parts` that the layout names. */
export function Parts({ parts }: { parts?: { id: string; kind: string; title?: string; data?: any }[] }) {
  const own = useContext(Address);
  return <>{(parts ?? []).map((p) => <Framed.Provider key={p.id} value={{ ref: own ? `${own}/${p.id}` : p.id, title: p.title }}><Part id={p.id} label={p.title ?? p.data?.prompt ?? p.id} className="mt-4 border-t pt-4 pb-3">
    {p.title && <h3 className="mb-3 font-semibold">{p.title}</h3>}<Draw kind={p.kind} data={p.data} title={p.title} /></Part></Framed.Provider>)}</>;
}

/** `(line) => boolean`: whether a line is new since the user last looked, for a text that you draw line by line: a line that was nowhere in the data before. Ask with the line as it stands in the data.
 *  Call it in a component that stands inside the `Card` or `Part`, and give the line's element the class `fresh`, which draws the bar beside it. Put those elements directly in one with the class `md`: that tells the lines that did not change. `Md` does all this itself. */
export function useFresh(): (line: string) => boolean {
  const lines = useFreshLines(useContext(Address)); const fresh = useMarked() ? lines : null;
  return (line) => !!fresh && isFresh(fresh, line);
}

const LINKS: Components = { a: ({ node: _, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> };
/** Gives a block of markdown with a new line in it the class `fresh`; a list, entry by entry. */
const markFresh = (lines: Set<string>) => (tree: any, file: unknown) => {
  const source = String(file).split('\n');
  const isList = (n: any) => n.tagName === 'ul' || n.tagName === 'ol';
  const mark = (n: any) => {
    if (!n.position || n.type !== 'element') return;
    if (isList(n)) { n.children.forEach(mark); return; }
    const inner = n.tagName === 'li' ? n.children.filter(isList) : [];
    inner.forEach(mark);
    const end = inner.length ? inner[0].position.start.line - 1 : n.position.end.line;
    if (source.slice(n.position.start.line - 1, end).some((l) => isFresh(lines, l))) n.properties.className = [...(n.properties.className ?? []), 'fresh'];
  };
  tree.children.forEach(mark);
};
/** Markdown. HTML in it shows as text. In a `Card` or `Part` a bar marks the paragraphs and list entries that changed. */
export const Md = memo(function Md({ text, className }: { text?: unknown; className?: string }) {
  const lines = useFreshLines(useContext(Address)); const fresh = useMarked() ? lines : null;
  return <div className={cn('md', className)}><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={fresh ? [[markFresh, fresh]] : []} components={LINKS}>{words(text)}</ReactMarkdown></div>;
});
/** Markdown on one line, for titles and list entries. */
export const Inline = memo(function Inline({ text }: { text?: unknown }) {
  return <span className="md-inline" data-md={words(text)}><ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={['a', 'em', 'strong', 'code', 'del']} unwrapDisallowed components={LINKS}>{words(text)}</ReactMarkdown></span>;
});

/** For `check`: names what is missing from a list of objects, or returns null. */
export function needList(data: any, key: string, fields: string[] = ['id'], { optional = false } = {}): string | null {
  const list = data?.[key];
  if (list === undefined && optional) return null;
  if (!Array.isArray(list)) return `"${key}" must be a list.`;
  for (const [i, e] of list.entries()) for (const f of fields) {
    if (typeof e?.[f] !== 'string' || !e[f]) return `Entry ${i + 1} of "${key}" has no "${f}".`;
    if (f === 'id' && !ID_RE.test(e.id)) return `The "id" of entry ${i + 1} of "${key}" can hold only letters, digits and . _ : -`;
  }
  return null;
}
export const checkParts = (data: any) => needList(data, 'parts', ['id', 'kind'], { optional: true });
