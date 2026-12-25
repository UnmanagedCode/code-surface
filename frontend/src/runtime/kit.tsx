// What `@surface/kit` gives a component.
import { memo, useContext, useRef, useSyncExternalStore, type ElementType, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MessageSquare } from 'lucide-react';
import * as drafts from '@/state/drafts';
import type { Section } from '@/state/drafts';
import { useLibrary } from '@/runtime/library';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { Address, Draw } from '@/runtime/host';

export { Draw, useLibrary };

/** The address of the element this component draws, such as "options" or "options/sqlite". */
export const useAddress = () => useContext(Address);

/** A draft kept in the browser: `[value, set]`. Sections: comments, answers, ticks, fields (all sent), ui (never sent). */
export function useDraft<T = any>(section: Section, id: string, fallback: T | null = null): [T, (v: T | null) => void] {
  const read = () => drafts.get(section, id);
  const value = useSyncExternalStore(drafts.subscribe, read, read);
  return [value ?? fallback, (v) => drafts.set(section, id, v)];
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

/** A named element the user can comment on. Its address is its parent's plus `id`. */
export function Part({ id, label, as: As = 'div', className, children, ...rest }: { id: string; label?: string; as?: ElementType; className?: string; children?: ReactNode; [k: string]: unknown }) {
  const parent = useContext(Address);
  const ref = parent ? `${parent}/${id}` : id;
  const name = label ?? id;
  const [draft, setDraft] = useDraft('comments', ref);
  const box = useRef<HTMLTextAreaElement>(null);
  const toggle = () => {
    if (draft && !draft.text) return setDraft(null);
    if (!draft) setDraft({ ref, label: name, text: '' });
    setTimeout(() => box.current?.focus(), 30);
  };
  // The button is the first child and floats, so whatever the part holds flows around it.
  return <Address.Provider value={ref}><As {...rest} className={cn('part', className)} data-ref={ref} data-label={name}>
    <button type="button" className={cn('comment-btn float-right -mt-1.5 mb-1.5 ml-1', draft && 'on')} data-ui aria-label={`Comment on ${name}`} title="Comment" onClick={toggle}><MessageSquare aria-hidden /></button>
    {children}
    {draft && <div className="clear-both mt-2" data-ui>
      <Textarea ref={box} rows={2} aria-label={`Your comment on ${name}`} placeholder={`Comment on ${name}`} value={draft.text} onChange={(e) => setDraft({ ...draft, label: name, text: e.target.value })} />
      <button type="button" className="px-1 py-1 text-sm text-muted-foreground underline" onClick={() => setDraft(null)}>Remove</button></div>}
  </As></Address.Provider>;
}

/** The `parts` of a layout: a list of `{id, kind, title?, data}`. */
export function Parts({ parts }: { parts?: { id: string; kind: string; version?: number; title?: string; data?: any }[] }) {
  return <>{(parts ?? []).map((p) => <Part key={p.id} id={p.id} label={p.title ?? p.data?.prompt ?? p.id} className="mt-4 border-t pt-4 pb-1">
    {p.title && <h3 className="mb-3 font-semibold">{p.title}</h3>}<Draw kind={p.kind} version={p.version} data={p.data} title={p.title} /></Part>)}</>;
}

const LINKS: Components = { a: ({ node: _, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> };
/** Markdown. HTML in it shows as text. */
export const Md = memo(function Md({ text, className }: { text?: unknown; className?: string }) {
  return <div className={cn('md', className)}><ReactMarkdown remarkPlugins={[remarkGfm]} components={LINKS}>{String(text ?? '')}</ReactMarkdown></div>;
});
/** Markdown on one line, for titles and list entries. */
export const Inline = memo(function Inline({ text }: { text?: unknown }) {
  return <span className="md-inline"><ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={['a', 'em', 'strong', 'code', 'del']} unwrapDisallowed components={LINKS}>{String(text ?? '')}</ReactMarkdown></span>;
});

/** For `check`: names what is missing from a list of objects, or returns null. */
export function needList(data: any, key: string, fields: string[] = ['id'], { optional = false } = {}): string | null {
  const list = data?.[key];
  if (list === undefined && optional) return null;
  if (!Array.isArray(list)) return `"${key}" must be a list.`;
  for (const [i, e] of list.entries()) for (const f of fields) if (typeof e?.[f] !== 'string' || !e[f]) return `Entry ${i + 1} of "${key}" has no "${f}".`;
  return null;
}
export const checkParts = (data: any) => needList(data, 'parts', ['id', 'kind'], { optional: true });
