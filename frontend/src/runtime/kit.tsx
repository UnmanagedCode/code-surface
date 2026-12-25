// What `@surface/kit` gives a component.
import { memo, useContext, useEffect, useState, useSyncExternalStore, type ElementType, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Section } from '@/state/drafts';
import { useLibrary } from '@/runtime/library';
import { cn } from '@/lib/utils';
import { words } from '@/runtime/data';
import { Address, Draw } from '@/runtime/host';
import * as drafts from '@/state/drafts';
import { send as sendQueued, useQueued, type Entry } from '@/state/actions';
import { useEntry, usePending } from '@/state/entries';
import { getState, setState, useSurface as readSurface, type PageState } from '@/state/page';
import { useComment } from '@/components/CommentBox';
import { ID_RE } from '../../../shared/names.js';

/** `<Draw kind data title />` draws another kind in place; `useLibrary(url, { styles, global })` loads a library from the web. */
export { Draw, useLibrary };

/** `<Card title>`: the frame of the built-in kinds, with a title and a comment button. In a layout of your own, `className` changes its width and margins. */
export { Card } from '@/components/Card';
/** `<Dock>` keeps what it holds at the bottom edge of the screen, `<Dock edge="top">` at the top, wherever it stands in your component. The rest of the surface scrolls beside it, never behind it. */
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

/** What the user entered and has not sent: `{ text, setText, entries }`. `text` is the message they are writing; it is also an entry, with the section "text".
 *  An entry is `{ section, key, ref, label, says, old, held, edit(words), remove() }`: `label` names what it is about and `says` what was entered;
 *  `old`: that has changed since; `held`: it is why a send was refused. */
export function useQueue(): { text: string; setText: (words: string) => void; entries: Entry[] } {
  const { text } = usePending();
  return { text, setText: (words) => { if (!getState().finished) drafts.setText(words); }, entries: useQueued() };
}

/** `[on, setOn]`: while it is on, the user's next tap opens a comment on what they tap, and uses nothing. Mark with `data-ui` what must stay usable meanwhile. */
export const usePoint = (): [boolean, (on: boolean) => void] => [readSurface((s) => s.point), (on) => { if (!getState().finished) setState({ point: on }); }];

/** The address of the element this component draws, such as "options" or "options/sqlite". */
export const useAddress = () => useContext(Address);

/** What the user enters, kept in the browser until it is sent: `[value, set, send]`; `set(null)` takes it back.
 *  `send()` sends this entry at once and alone, also right after `set`. Without it, the entry waits for a send of what is queued.
 *  A draft belongs to its `id`, an address: two inputs need two, such as `${useAddress()}/size`.
 *  "fields" holds `{ label, value }`, "comments" `{ label, text }`, "ticks" `{ label }` for each ticked row; "ui" holds anything and is never sent.
 *  Once sent it is gone: to stay on the page, a value must come back in the item's data. */
export function useDraft<T = any>(section: Exclude<Section, 'answers' | 'text'>, id: string, fallback: T | null = null): [T, (v: T | null) => void, () => Promise<boolean>] {
  if (!['comments', 'ticks', 'fields', 'ui'].includes(section)) throw new Error(`useDraft has no section "${section}". Use "fields" for what the user enters, "ticks" for rows that are ticked, or put up a "choice".`);
  const { value, set } = useEntry(section, id);
  return [(value ?? fallback) as T, set, () => sendQueued((e) => e.section === section && e.key === id)];
}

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
 *  Its comment button is its first child. As a table row, `as="tr"`, it has none: the user comments on it with Point. */
export function Part({ id, label, as: As = 'div', className, children, ...rest }: { id: string; label?: string; as?: ElementType; className?: string; children?: ReactNode; [k: string]: unknown }) {
  const parent = useContext(Address);
  const ref = parent ? `${parent}/${id}` : id;
  const name = label ?? id;
  // The button floats, so whatever the part holds flows around it.
  const { button, box } = useComment(ref, name, 'float-right -mt-1.5 mb-1.5 ml-1');
  if (As === 'tr') return <Address.Provider value={ref}><tr {...rest} className={className} data-ref={ref} data-label={name}>{children}</tr></Address.Provider>;
  return <Address.Provider value={ref}><As {...rest} className={cn('part', className)} data-ref={ref} data-label={name}>{button}{children}{box && <div className="clear-both mt-2" data-ui>{box}</div>}</As></Address.Provider>;
}

/** The `parts` of a layout: a list of `{id, kind, title?, data}`. */
export function Parts({ parts }: { parts?: { id: string; kind: string; title?: string; data?: any }[] }) {
  return <>{(parts ?? []).map((p) => <Part key={p.id} id={p.id} label={p.title ?? p.data?.prompt ?? p.id} className="mt-4 border-t pt-4 pb-1">
    {p.title && <h3 className="mb-3 font-semibold">{p.title}</h3>}<Draw kind={p.kind} data={p.data} title={p.title} /></Part>)}</>;
}

const LINKS: Components = { a: ({ node: _, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> };
/** Markdown. HTML in it shows as text. */
export const Md = memo(function Md({ text, className }: { text?: unknown; className?: string }) {
  return <div className={cn('md', className)}><ReactMarkdown remarkPlugins={[remarkGfm]} components={LINKS}>{words(text)}</ReactMarkdown></div>;
});
/** Markdown on one line, for titles and list entries. */
export const Inline = memo(function Inline({ text }: { text?: unknown }) {
  return <span className="md-inline"><ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={['a', 'em', 'strong', 'code', 'del']} unwrapDisallowed components={LINKS}>{words(text)}</ReactMarkdown></span>;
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
