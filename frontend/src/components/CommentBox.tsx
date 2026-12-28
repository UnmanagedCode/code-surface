// The comment on one element: the button that opens it, and the box it is written in.
import { MessageSquare } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { LINK } from '@/lib/link';
import { cn } from '@/lib/utils';
import { useEntry, useFinished } from '@/state/entries';
import { useSurface } from '@/state/page';

/** At something typed, when what it was written about has changed. */
export function Aged({ old }: { old: unknown }) {
  const closed = useFinished();
  return old && !closed ? <p className="my-1 text-sm text-muted-foreground">This changed since you wrote about it. What you wrote goes out marked so.</p> : null;
}

const focusPointed = () => document.querySelector<HTMLElement>('.pointed textarea')?.focus();
/** While Point's box is open on the draft `id`, what moves the focus there; else null. */
export function usePointed(id: string): (() => void) | null { return useSurface((s) => s.pointed === id) ? focusPointed : null; }

/** `{button, box}`; `box` is null until there is a comment, and while Point's box is open on it. */
export function useComment(ref: string, name: string, className?: string) {
  const { value: draft, old, set } = useEntry('comments', ref);
  const closed = useFinished(); const field = useRef<HTMLTextAreaElement>(null); const opened = useRef(false); const pointed = usePointed(ref);
  useEffect(() => { if (draft && opened.current) { opened.current = false; field.current?.focus(); } }, [!draft]);
  const toggle = () => {
    if (pointed) return pointed();
    if (draft) return draft.text ? field.current?.focus() : set(null);
    opened.current = true;
    return set({ ref, label: name, text: '' });
  };
  return {
    button: <button type="button" className={cn('comment-btn', className, draft && 'on')} data-ui aria-label={`Comment on ${name}`} title="Comment" onClick={toggle}><MessageSquare aria-hidden /></button>,
    box: draft && !pointed ? <>
      <Textarea ref={field} rows={2} aria-label={`Your comment on ${name}`} placeholder={`Comment on ${name}`} value={draft.text} disabled={closed} onChange={(e) => set({ ...draft, label: name, text: e.target.value })} />
      <Aged old={old} />
      {!closed && <button type="button" className={LINK} onClick={() => set(null)}>Remove</button>}</> : null,
  };
}
