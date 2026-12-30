import { useState } from 'react';
import { Dock, send, SendStatus, useAsk, usePoint, useQueue, useSurface } from '@surface/kit';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export const about = {
  description: 'The bar at the bottom of the screen where the user writes to you, points at things, and sends everything they entered as one message. It says what became of it.',
  example: {},
};
export const fields = {};
export const bare = true;

const TAP = 'Tap what you want to comment on';
/** 44 px for a finger, and the bar no higher. */
const REACH = 'relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1';
const ROUND = `size-9 rounded-full ${REACH}`;
/** A question in one line, short enough that the sentence around it takes two lines of a phone at most. */
const short = (words: string) => { const all = words.replace(/\s+/g, ' ').trim(); return all.length > 40 ? `${all.slice(0, 39).trimEnd()}…` : all; };
const ROUND_PILL = `min-w-9 gap-1 rounded-full px-2.5 shadow-none ${REACH} pointer-coarse:after:-inset-[5px]`; // its border counts too

export default function MessageBar() {
  const finished = useSurface((s) => s.finished);
  const { text, setText, entries, gone } = useQueue();
  const [point, setPoint] = usePoint();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const ask = useAsk();
  // Any message ends your AskUserQuestion, so the user is told while one that is shown is not answered in full.
  const missing = ask.open && ask.shown && entries.length ? ask.questions.filter((q) => { const a = ask.answerOf(q.id); return !a.picked.length && !a.words.trim(); }).length : 0;
  const others = entries.filter((e) => e.section !== 'text'); const listed = [...others, ...gone];
  const count = others.length ? `${others.length} to send` : `${gone.length} not sent`;
  if (finished) return null;
  const submit = async () => {
    if (busy || !entries.length) return;
    setBusy(true);
    try { if (await send()) setOpen(false); } finally { setBusy(false); }
  };
  return <Dock><footer data-ui className="border-t bg-card px-2.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:px-4">
    <div className="mx-auto max-w-(--cc-session-width,72rem) space-y-2">
      <SendStatus />
      {open && listed.length > 0 && <ul className="tray max-h-[30vh] overflow-y-auto">{listed.map((e) => {
        const line = e.section === 'comments' ? `On ${e.label}` : e.section === 'ticks' ? `Ticked: ${e.label}` : `${e.label}: ${e.says}`;
        return <li key={e.section + e.key} className="flex flex-wrap items-center gap-1.5 border-b py-1">
          <span className="min-w-0 flex-[1_1_12rem] text-sm [overflow-wrap:anywhere]">{line}{gone.includes(e) ? <em className="text-muted-foreground"> ({e.waits ? 'waits for data' : e.asked ? 'no longer asked' : 'no longer there'}, so not sent)</em> : e.old && <em className="text-muted-foreground"> (changed or removed since)</em>}</span>
          {e.section === 'comments' && <Textarea rows={1} className="min-h-9 w-auto flex-[2_1_14rem]" aria-label={`Edit: ${line}`} value={e.says} onChange={(x) => e.edit(x.target.value)} />}
          <button type="button" className="cursor-pointer px-1 py-1 text-sm text-muted-foreground underline" aria-label={`Remove: ${line}`} onClick={e.remove}>Remove</button>
        </li>;
      })}</ul>}
      {missing > 0 && <p className="px-3 text-sm text-muted-foreground [overflow-wrap:anywhere]" role="status">{ask.questions.length === 1 ? `Sending also closes “${short(ask.questions[0].question)}”, which has no answer yet.`
        : `Sending also closes your conductor's questions: ${missing} of ${ask.questions.length} ${missing > 1 ? 'have' : 'has'} no answer yet.`}</p>}
      {point && text && <p className="px-3 text-sm text-muted-foreground" role="status">{TAP}</p>}
      <div className={`flex items-end gap-1 rounded-3xl border bg-background p-1 has-[textarea:focus-visible]:ring-[3px] has-[textarea:focus-visible]:ring-ring pointer-coarse:gap-2 ${point ? 'border-primary' : ''}`}>
        <Button type="button" variant="ghost" size="icon" className={`${ROUND} ${point ? 'bg-primary/15 text-primary hover:bg-primary/15 hover:text-primary dark:hover:bg-primary/15' : 'text-muted-foreground'}`}
          aria-label="Point" aria-pressed={point} title={point ? 'Stop pointing (Esc)' : 'Point at something to comment on it'} onClick={() => setPoint(!point)}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></svg></Button>
        <Textarea rows={1} className="max-h-[30vh] min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent px-1.5 py-1.5 leading-6 text-ellipsis shadow-none placeholder:overflow-hidden placeholder:text-sm placeholder:text-ellipsis placeholder:whitespace-nowrap focus-visible:ring-0 dark:bg-transparent"
          aria-label="Message to the conductor" placeholder={point ? TAP : 'Message the conductor'} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // The Enter that confirms a word in an input method is the input method's; Safari tells it by the key code alone.
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (!e.repeat) void submit();
          }} />
        {listed.length > 0 && <Button type="button" variant="outline" className={`${ROUND_PILL} ${others.length ? 'border-transparent bg-secondary text-secondary-foreground dark:bg-secondary' : 'border-dashed border-muted-foreground'}`}
          title={count} aria-expanded={open} onClick={() => setOpen(!open)}>
          {others.length || gone.length}<span className="sr-only md:not-sr-only">{others.length ? ' to send' : ' not sent'}</span></Button>}
        <Button type="button" size="icon" className={`${ROUND} disabled:pointer-events-auto ${busy ? 'disabled:opacity-100' : ''}`} disabled={!entries.length || busy}
          aria-label={busy ? 'Sending…' : 'Send'} aria-busy={busy} title={busy ? 'Sending…' : 'Send (Enter; Shift+Enter for a new line)'} onClick={submit}>
          <svg aria-hidden viewBox="0 0 24 24" className={`size-5 ${busy ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={busy ? 'M21 12a9 9 0 1 1-6.219-8.56' : 'm5 12 7-7 7 7M12 19V5'} /></svg></Button>
      </div>
    </div>
  </footer></Dock>;
}
