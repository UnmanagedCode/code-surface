// What `@surface/kit` gives a component.
import { memo, useContext, useEffect, useState, useSyncExternalStore, type ElementType, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Section } from '@/state/drafts';
import { useLibrary } from '@/runtime/library';
import { cn } from '@/lib/utils';
import { words } from '@/runtime/data';
import { Address, Draw } from '@/runtime/host';
import { useEntry } from '@/state/entries';
import { useComment } from '@/components/CommentBox';
import { ID_RE } from '../../../shared/names.js';

/** `<Draw kind data title />` draws another kind in place; `useLibrary(url, { styles, global })` loads a library from the web. */
export { Draw, useLibrary };

/** The address of the element this component draws, such as "options" or "options/sqlite". */
export const useAddress = () => useContext(Address);

/** What the user enters, kept in the browser until it is sent: `[value, set]`; `set(null)` takes it back.
 *  A draft belongs to its `id`, an address: two inputs need two, such as `${useAddress()}/size`.
 *  "fields" holds `{ label, value }`, "comments" `{ label, text }`, "ticks" `{ label }` for each ticked row; "ui" holds anything and is never sent.
 *  Once sent it is gone: to stay on the page, a value must come back in the item's data. */
export function useDraft<T = any>(section: Exclude<Section, 'answers' | 'text'>, id: string, fallback: T | null = null): [T, (v: T | null) => void] {
  if (!['comments', 'ticks', 'fields', 'ui'].includes(section)) throw new Error(`useDraft has no section "${section}". Use "fields" for what the user enters, "ticks" for rows that are ticked, or put up a "choice".`);
  const { value, set } = useEntry(section, id);
  return [(value ?? fallback) as T, set];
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
 *  Its comment button is its first child: in a table, put the Part inside a cell. */
export function Part({ id, label, as: As = 'div', className, children, ...rest }: { id: string; label?: string; as?: ElementType; className?: string; children?: ReactNode; [k: string]: unknown }) {
  const parent = useContext(Address);
  const ref = parent ? `${parent}/${id}` : id;
  const name = label ?? id;
  // The button floats, so whatever the part holds flows around it.
  const { button, box } = useComment(ref, name, 'float-right -mt-1.5 mb-1.5 ml-1');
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
