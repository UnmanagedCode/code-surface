// The ready-made look of what waits on the user and of what changed. Both use only the hooks of the kit, so a component can draw its own.
import { useAttention, useMark } from '@surface/kit';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const WORDS = { waiting: 'Waiting on you', unsent: 'Not sent yet', new: 'New', changed: 'Changed' };
const LOOK = { waiting: 'border-warning bg-warning text-[#1c1200]', unsent: 'border-dashed border-warning bg-card text-foreground', new: 'border-news bg-card text-news', changed: 'border-news bg-card text-news' };

/** The label in the upper left corner of an element that is positioned, inside it. It is out of the flow, so nothing moves when it comes or goes. */
export function Mark({ address, className }: { address?: string; className?: string }) {
  const is = useMark(address);
  return is && <span data-is={is} className={cn('mark pointer-events-none absolute top-0 left-0 z-1 inline-flex h-4 items-center rounded-tl-[inherit] rounded-br-lg border px-2 text-[11px] leading-none font-semibold whitespace-nowrap', LOOK[is], className)}>{WORDS[is]}</span>;
}

/** What `Part` has: the frame on its edge while it waits, and the label in its corner where the part leaves room at its top. Without that room the label would cover what the part says. */
export function PartMark({ address }: { address: string }) {
  const is = useMark(address); const box = useRef<HTMLSpanElement>(null); const [room, setRoom] = useState(false);
  const on = is === 'waiting' || is === 'unsent';
  useLayoutEffect(() => { if (on) setRoom(parseFloat(getComputedStyle(box.current!.parentElement!).paddingTop) >= ROOM); }, [on]);
  return on && <span ref={box} data-is={is} className={cn('frame pointer-events-none absolute inset-0 z-1 rounded-lg border-2', is === 'waiting' ? 'border-warning' : room ? 'border-transparent' : 'border-dashed border-warning')}>
    {room ? <Mark address={address} className="-top-0.5 -left-0.5" /> : <span className="sr-only">{WORDS[is]}</span>}</span>;
}
/** Pixels of padding: the label's height, less the space that a line has above its letters. */
const ROOM = 12;

/** On a phone the number stands over its word, so that both counts have a word and leave the title room. */
const COUNT = 'count inline-flex h-7 flex-none cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-semibold whitespace-nowrap max-md:h-8 max-md:flex-col max-md:justify-center max-md:gap-0 max-md:rounded-lg max-md:px-1 max-md:text-[10px] max-md:leading-tight';
export function Attention({ className }: { className?: string }) {
  const { waiting, changed, jump } = useAttention();
  if (!waiting.length && !changed.length) return null;
  return <div data-ui className={cn('flex flex-none gap-1 md:gap-2', className)}>
    {waiting.length > 0 && <button type="button" data-is="waiting" className={cn(COUNT, LOOK.waiting)} aria-label={`${waiting.length} waiting on you. Go to the next`} onClick={() => jump(waiting)}>{waiting.length}<span>waiting<span className="max-md:hidden"> on you</span></span></button>}
    {changed.length > 0 && <button type="button" data-is="changed" className={cn(COUNT, LOOK.changed)} aria-label={`${changed.length} changed. Go to the next`} onClick={() => jump(changed)}>{changed.length}<span>changed</span></button>}
  </div>;
}
