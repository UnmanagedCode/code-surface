import { useEffect, useState } from 'react';
import { send, SendStatus, usePoint, useQueue, useSurface } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export const about = {
  description: 'The bar at the bottom of the screen where the user writes to you, points at things, and sends everything they entered as one message. It says what became of it.',
  example: {},
};
export const fields = {};
export const bare = true;

export default function MessageBar() {
  const finished = useSurface((s) => s.finished);
  const { text, setText, entries } = useQueue();
  const [point, setPoint] = usePoint();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const others = entries.filter((e) => e.section !== 'text');
  const held = entries.some((e) => e.held);
  useEffect(() => { setOpen(held); }, [held]); // what is in the way is shown, until it is not
  if (finished) return null;
  const submit = async () => {
    if (busy || !entries.length) return;
    setBusy(true);
    try { if (await send()) setOpen(false); } finally { setBusy(false); }
  };
  // `composer` keeps a focused field clear of the bar.
  return <footer data-ui className="composer sticky bottom-0 z-2 order-last mt-auto flex-none border-t bg-card px-2.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:px-4">
    <div className="mx-auto max-w-(--cc-session-width,72rem) space-y-2">
      <SendStatus />
      {open && others.length > 0 && <ul className="tray max-h-[30vh] overflow-y-auto">{others.map((e) => {
        const line = e.section === 'comments' ? `On ${e.label}` : e.section === 'ticks' ? `Ticked: ${e.label}` : `${e.label}: ${e.says}`;
        return <li key={e.section + e.key} className="flex flex-wrap items-center gap-1.5 border-b py-1">
          <span className="min-w-0 flex-[1_1_12rem] text-sm [overflow-wrap:anywhere]">{line}{e.old && <em className="text-muted-foreground"> (changed or removed since)</em>}</span>
          {e.section === 'comments' && <Textarea rows={1} className="min-h-9 w-auto flex-[2_1_14rem]" aria-label={`Edit: ${line}`} value={e.says} onChange={(x) => e.edit(x.target.value)} />}
          <button type="button" className="cursor-pointer px-1 py-1 text-sm text-muted-foreground underline" aria-label={`Remove: ${line}`} onClick={e.remove}>Remove</button>
        </li>;
      })}</ul>}
      <div className="flex flex-wrap items-end gap-2 md:flex-nowrap">
        <Textarea rows={1} className="max-h-[30vh] min-h-9 min-w-0 basis-full bg-background md:order-1 md:flex-1 md:basis-auto" aria-label="Message to the conductor" placeholder="Message the conductor" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }} />
        <Button type="button" variant={point ? 'secondary' : 'outline'} aria-pressed={point} title="Tap anything to comment on it" onClick={() => setPoint(!point)}>
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
          {point ? 'Tap something…' : 'Point'}</Button>
        {others.length > 0 && <Button type="button" variant="outline" className="md:order-2" aria-expanded={open} onClick={() => setOpen(!open)}>{others.length} to send</Button>}
        <Button type="button" className="ml-auto md:order-3 md:ml-0" disabled={!entries.length || busy} onClick={submit}>{busy ? 'Sending…' : 'Send'}</Button>
      </div>
    </div>
  </footer>;
}
