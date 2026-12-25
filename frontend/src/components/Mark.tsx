// The ready-made look of what waits on the user and of what changed. Both use only the hooks of the kit, so a component can draw its own.
import { useAttention, useMark } from '@surface/kit';
import { cn } from '@/lib/utils';

const WORDS = { waiting: 'Waiting on you', unsent: 'Not sent yet', new: 'New', changed: 'Changed' };
const LOOK = { waiting: 'border-warning bg-warning text-[#1c1200]', unsent: 'border-dashed border-warning bg-card text-foreground', new: 'border-news bg-card text-news', changed: 'border-news bg-card text-news' };

/** The pill on the upper edge of an element that is positioned. It is out of the flow, so nothing moves when it comes or goes. */
export function Mark({ address, className }: { address?: string; className?: string }) {
  const is = useMark(address);
  return is && <span data-is={is} className={cn('mark pointer-events-none absolute -top-2.5 left-3 z-1 inline-flex h-4.75 items-center rounded-full border px-2 text-[11.5px] leading-none font-semibold whitespace-nowrap', LOOK[is], className)}>{WORDS[is]}</span>;
}

const COUNT = 'count inline-flex h-7 flex-none cursor-pointer items-center gap-1 rounded-full border px-2.25 text-[13px] font-semibold whitespace-nowrap md:gap-1.5 md:px-2.5';
export function Attention({ className }: { className?: string }) {
  const { waiting, changed, jump } = useAttention();
  if (!waiting.length && !changed.length) return null;
  return <div data-ui className={cn('flex flex-none gap-2', className)}>
    {waiting.length > 0 && <button type="button" data-is="waiting" className={cn(COUNT, LOOK.waiting)} aria-label={`${waiting.length} waiting on you. Go to the next`} onClick={() => jump(waiting)}>{waiting.length}<span>waiting<span className="max-md:hidden"> on you</span></span></button>}
    {changed.length > 0 && <button type="button" data-is="changed" className={cn(COUNT, LOOK.changed)} aria-label={`${changed.length} changed. Go to the next`} onClick={() => jump(changed)}>
      <span aria-hidden className="h-3.25 w-0.75 rounded-full bg-news md:hidden" />{changed.length}<span className="max-md:hidden">changed</span></button>}
  </div>;
}
