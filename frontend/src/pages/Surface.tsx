// A surface: the items in ordinary page flow in a part that scrolls, between two rows and under a layer that are empty until
// something is docked in them (components/Dock.tsx), and nothing else. What the page adds shows only
// when the user asked for it, or when something they did went wrong and nothing on the surface says so.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Rows, type Edge } from '@/components/Dock';
import { Item } from '@/components/Item';
import { Message } from '@/components/SendStatus';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { LINK } from '@/lib/link';
import { cn } from '@/lib/utils';
import { showList } from '@/state/actions';
import { goodbye, pageId, post, setSurface } from '@/state/api';
import { loadAll, useSheet } from '@/state/assets';
import * as drafts from '@/state/drafts';
import { watchEscape } from '@/state/escape';
import { calledOf, useEntry } from '@/state/entries';
import { Aged } from '@/components/CommentBox';
import * as marks from '@/state/marks';
import { EMPTY, getState, setState, useSurface, type ServerState } from '@/state/page';
import { closeComment, watchTaps } from '@/state/point';
import { tell } from '@/state/sessions';
import { openStream } from '@/state/stream';

function Dialog({ session, close }: { session: string; close: () => void }) {
  // `in` is ignored by cc. It keeps this address different from every page around it: a browser blanks a frame that repeats an ancestor's.
  return <aside className="dialog fixed inset-y-0 right-0 z-10 flex w-full flex-col bg-background shadow-2xl md:w-[min(46rem,60vw)] md:border-l" role="dialog" aria-label="Session" data-ui>
    <header className="flex items-center justify-between border-b px-3 py-1.5"><strong className="min-w-0 truncate text-sm">Session {session}</strong><Button type="button" variant="outline" size="sm" onClick={close}>Close</Button></header>
    <iframe className="w-full flex-1 border-0" title="Session" src={`../../?focus=${encodeURIComponent(session)}&in=surface`} /></aside>;
}

const typing = () => !!document.activeElement?.matches('textarea, input, select');

/** It stands above the lower dock row, whose height the page sets as `--docked`. A row taller than half the
 *  screen counts as half, so the box stays on the screen and covers part of the row. */
function PointedBox({ id }: { id: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const { value: c, old, set: setC } = useEntry('comments', id);
  const point = useSurface((s) => s.point); const had = useSurface((s) => !!s.before);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => { if (!point && !typing()) box.current?.focus(); }, [point]); // pointing stopped: typing elsewhere stays there
  if (!c) return null;
  const called = calledOf(c); const words = drafts.filled(c.text);
  return <div className="pointed fixed bottom-[calc(max(var(--under),env(safe-area-inset-bottom))+0.75rem)] left-1/2 z-5 grid max-h-[calc(100dvh-var(--under)-1.5rem)] w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 gap-2 overflow-y-auto rounded-xl border border-primary bg-card p-3 shadow-xl [--under:min(var(--docked,0px),50dvh)]" data-ui>
    <div className="flex items-start gap-2">
      <strong className="min-w-0 flex-1 self-center text-sm [overflow-wrap:anywhere]">On {called ? `${called} in ${c.label}` : c.label}</strong>
      <Button type="button" variant="ghost" size="icon" aria-label="Cancel comment" title="Cancel comment (Esc)" onClick={() => closeComment({ cancel: true })}>
        <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg></Button>
    </div>
    <Textarea ref={box} rows={3} className="max-h-[30dvh]" aria-label="Your comment" value={c.text} onChange={(e) => setC({ ...c, text: e.target.value })} />
    <Aged old={old} />
    <Button type="button" className="justify-self-end" disabled={!had && !words} onClick={() => closeComment()}>{!had ? 'Add' : words ? 'Update' : 'Remove'}</Button></div>;
}

export function Surface({ name }: { name: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<HTMLElement | null>(null);
  const rows = useMemo(() => canvas && Object.fromEntries([...canvas.querySelectorAll<HTMLElement>(':scope > [data-dock]')].map((e) => [e.dataset.dock, e])) as Record<Edge, Element>, [canvas]);
  const s = useSurface((x) => ({ order: x.order, finished: x.finished, point: x.point, pointed: x.pointed, dialog: x.dialog }));

  useEffect(() => {
    setState(EMPTY); tell(null); setSurface(name); drafts.load(name); const stopMarks = marks.start(name);
    let on = true; let close = () => {}; let retry: ReturnType<typeof setTimeout>; let last: Promise<unknown> = Promise.resolve(); let build: string | null = null;
    const onState = (next: ServerState) => {
      if (build !== null && next.build !== build) { // the plugin was updated: this page is of the old version
        const reload = () => { if (typing()) document.addEventListener('focusout', () => setTimeout(reload, 0), { once: true }); else location.reload(); };
        close(); reload(); return;
      }
      build = next.build;
      // Without a sheet while components are in use, theirs is still being made: the one that is there stays.
      const keep = !next.css && Object.values(next.items).some((i) => Object.keys(i.components).length > 0);
      if (keep && getState().build) return; // what is on screen stays until then
      // What it draws with is there first, so that nothing on screen gives way to "Loading". An item whose download fails tries again by itself.
      const load = () => (next.css ? Promise.all([...Object.values(next.items), ...next.proposals.flatMap((p) => p.drawn ?? [])].map((i) => loadAll(i.components))).catch(() => {}) : undefined);
      last = last.then(() => (keep ? undefined : useSheet(name, next.css))).then(load).then(() => { if (!on) return; document.title = next.title; marks.take(next); setState(next); setReady(true); });
    };
    const start = () => post('open').then(() => { if (on) { setFailed(null); close = openStream(() => `api/events?${new URLSearchParams({ s: name, page: pageId })}`, { onState, onSessions: tell, onStatus: (online) => setState({ online }) }); } },
      (e) => { if (!on) return; setFailed(e instanceof TypeError ? 'The plugin cannot be reached. Trying again.' : e.message); retry = setTimeout(start, 3000); });
    void start();
    const quietly = (route: string, body: object = {}) => { post(route, { surface: name, ...body }).catch(() => {}); };
    const beat = setInterval(() => quietly('page'), 30000); // the backend cannot see through cc's proxy whether this page is still there
    const onError = (e: ErrorEvent) => { if (e.error?.stack) quietly('note', { message: e.error.message, stack: e.error.stack }); };
    const onRejection = (e: PromiseRejectionEvent) => { if (e.reason?.stack) quietly('note', { message: e.reason.message, stack: e.reason.stack }); };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    const stopTaps = watchTaps(); const stopEscape = watchEscape();
    addEventListener('error', onError); addEventListener('unhandledrejection', onRejection); addEventListener('pagehide', goodbye); addEventListener('pageshow', onShow);
    return () => {
      on = false; clearTimeout(retry); clearInterval(beat); stopMarks(); goodbye(); close(); tell(null);
      stopTaps(); stopEscape();
      removeEventListener('error', onError); removeEventListener('unhandledrejection', onRejection); removeEventListener('pagehide', goodbye); removeEventListener('pageshow', onShow);
    };
  }, [name]);

  useEffect(() => { if (s.finished) setState({ point: false, pointed: null, before: null }); }, [s.finished]);
  useEffect(() => {
    if (!rows) return undefined;
    const size = new ResizeObserver(() => canvas!.parentElement!.style.setProperty('--docked', `${rows.bottom.getBoundingClientRect().height}px`));
    size.observe(rows.bottom);
    return () => size.disconnect();
  }, [rows]);
  if (!ready) return failed ? <main className="mx-auto mt-[10vh] max-w-xl p-4"><p>{failed}</p><button type="button" className={LINK} onClick={showList}>All surfaces</button></main> : null;
  return <div className={cn(s.point && 'pointing', s.finished && '[&_.comment-btn]:hidden')}>
    {/* `isolate` keeps whatever an item draws, at any z-index, below the page's own layers. */}
    <div ref={setCanvas} className="canvas isolate flex h-dvh flex-col">
      <div data-dock="top" className="relative z-2 flex-none" />
      {/* The items wait for the rows: moved into one later, a bar would start anew.
          A browser scrolls to the caret of a field, not to all of it: the scroll padding leaves room for the rest. */}
      <main className="min-h-0 flex-1 scroll-py-16 overflow-y-auto">{rows && <Rows.Provider value={rows}>{s.order.map((id) => <Item key={id} name={id} />)}</Rows.Provider>}</main>
      <div data-dock="bottom" className="relative z-2 flex-none" />
      {/* As large as the screen, so that what is in it counts as on screen (state/marks.ts). While it holds something, the rest of the canvas takes no input (components/Dock.tsx). */}
      <div data-dock="over" className="fixed inset-0 z-3 empty:hidden" />
    </div>
    <Message />
    {s.pointed && <PointedBox key={s.pointed} id={s.pointed} />}
    {s.dialog && <Dialog session={s.dialog} close={() => setState({ dialog: null })} />}
  </div>;
}
