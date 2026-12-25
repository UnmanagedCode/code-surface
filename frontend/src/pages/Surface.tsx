// A surface: the items in ordinary page flow in a part that scrolls, between two rows that are empty until something is docked
// in them (components/Dock.tsx), and nothing else. What the page adds shows only
// when the user asked for it, or when something they did went wrong and nothing on the surface says so.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Rows } from '@/components/Dock';
import { Item } from '@/components/Item';
import { Message } from '@/components/SendStatus';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { showList } from '@/state/actions';
import { goodbye, pageId, post, setSurface } from '@/state/api';
import { loadAll, useSheet } from '@/state/assets';
import * as drafts from '@/state/drafts';
import { enter, useEntry } from '@/state/entries';
import * as marks from '@/state/marks';
import { EMPTY, getState, setState, useSurface, type ServerState } from '@/state/page';
import { openStream } from '@/state/stream';
import { endSent } from '@/state/values';
import { itemOf } from '../../../shared/names.js';

function Dialog({ session, close }: { session: string; close: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  // `in` is ignored by cc. It keeps this address different from every page around it: a browser blanks a frame that repeats an ancestor's.
  return <aside className="dialog fixed inset-y-0 right-0 z-10 flex w-full flex-col bg-background shadow-2xl md:w-[min(46rem,60vw)] md:border-l" role="dialog" aria-label="Session" data-ui>
    <header className="flex items-center justify-between border-b px-3 py-1.5"><strong className="min-w-0 truncate text-sm">Session {session}</strong><Button type="button" variant="outline" size="sm" onClick={close}>Close</Button></header>
    <iframe className="w-full flex-1 border-0" title="Session" src={`../../?focus=${encodeURIComponent(session)}&in=surface`} /></aside>;
}

function PointedBox({ id, close }: { id: string; close: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const { value: c, set: setC } = useEntry('comments', id);
  useEffect(() => { box.current?.focus(); }, []);
  if (!c) return null;
  // Judged from the draft itself, not from what was last drawn: this must never drop typed text.
  const done = () => { if (!drafts.get('comments', id)?.text.trim()) setC(null); close(); };
  return <div className="pointed fixed bottom-28 left-1/2 z-5 grid w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 gap-2 rounded-xl border border-primary bg-card p-3 shadow-xl" data-ui>
    <strong className="text-sm [overflow-wrap:anywhere]">On {c.quote ? `“${c.quote}” in ${c.label}` : c.label}</strong>
    <Textarea ref={box} rows={3} aria-label="Your comment" value={c.text} onChange={(e) => setC({ ...c, text: e.target.value })} />
    <Button type="button" onClick={done}>Done</Button></div>;
}

const typing = () => !!document.activeElement?.matches('textarea, input, select');

export function Surface({ name }: { name: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<HTMLElement | null>(null);
  const rows = useMemo(() => canvas && { top: canvas.firstElementChild!, bottom: canvas.lastElementChild! }, [canvas]);
  const s = useSurface((x) => ({ order: x.order, finished: x.finished, point: x.point, pointed: x.pointed, dialog: x.dialog }));

  useEffect(() => {
    setState(EMPTY); setSurface(name); drafts.load(name); const stopMarks = marks.start(name);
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
      last = last.then(() => (keep ? undefined : useSheet(next.css))).then(load).then(() => { if (!on) return; document.title = next.title; endSent(next); marks.take(next); setState(next); setReady(true); });
    };
    const start = () => post('open').then(() => { if (on) { setFailed(null); close = openStream(() => `api/events?${new URLSearchParams({ s: name, page: pageId })}`, { onState, onStatus: (online) => setState({ online }) }); } },
      (e) => { if (!on) return; setFailed(e instanceof TypeError ? 'The plugin cannot be reached. Trying again.' : e.message); retry = setTimeout(start, 3000); });
    void start();
    // Point mode: the next tap names the element under it instead of using it. Some elements are used by the press already, such as a select.
    const points = (e: Event) => getState().point && !(e.target as Element).closest('[data-ui]');
    const onClick = (e: MouseEvent) => {
      const target = e.composedPath()[0] as Element; // also inside free HTML
      if (!points(e)) return;
      const host = (e.target as Element).closest<HTMLElement>('[data-ref]');
      e.preventDefault(); e.stopPropagation();
      if (!host) return;
      const { ref, label } = host.dataset as { ref: string; label: string };
      const quote = (target === host ? '' : (target.getAttribute('alt') || target.textContent || target.tagName.toLowerCase())).replace(/\s+/g, ' ').trim().slice(0, 80);
      const key = quote && quote !== label ? `${ref}#${quote}` : ref;
      if (!drafts.get('comments', key)) enter('comments', key, { ref, label, ...(key === ref ? {} : { quote }), text: '' }, getState().items[itemOf(ref)]?.keys ?? {});
      setState({ point: false, pointed: key });
    };
    // A finger's tap lands on whatever is there when it is lifted: it counts only while what was pressed is still on the page.
    let pressed: Node | null = null;
    const onDown = (e: PointerEvent) => { pressed = e.composedPath()[0] as Node; if (points(e)) { e.preventDefault(); e.stopPropagation(); } };
    const onTap = (e: MouseEvent) => { if (e.detail && pressed && !pressed.isConnected) { e.preventDefault(); e.stopImmediatePropagation(); } };
    const quietly = (route: string, body: object = {}) => { post(route, body).catch(() => {}); };
    const beat = setInterval(() => quietly('page'), 30000); // the backend cannot see through cc's proxy whether this page is still there
    const onError = (e: ErrorEvent) => { if (e.error?.stack) quietly('note', { message: e.error.message, stack: e.error.stack }); };
    const onRejection = (e: PromiseRejectionEvent) => { if (e.reason?.stack) quietly('note', { message: e.reason.message, stack: e.reason.stack }); };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    document.addEventListener('pointerdown', onDown, true); document.addEventListener('click', onTap, true); document.addEventListener('click', onClick, true);
    addEventListener('error', onError); addEventListener('unhandledrejection', onRejection); addEventListener('pagehide', goodbye); addEventListener('pageshow', onShow);
    return () => {
      on = false; clearTimeout(retry); clearInterval(beat); stopMarks(); goodbye(); close();
      document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onTap, true); document.removeEventListener('click', onClick, true);
      removeEventListener('error', onError); removeEventListener('unhandledrejection', onRejection); removeEventListener('pagehide', goodbye); removeEventListener('pageshow', onShow);
    };
  }, [name]);

  useEffect(() => { if (s.finished) setState({ point: false, pointed: null }); }, [s.finished]);
  if (!ready) return failed ? <main className="mx-auto mt-[10vh] max-w-xl p-4"><p>{failed}</p><button type="button" className="cursor-pointer px-1 py-1 text-sm text-muted-foreground underline" onClick={showList}>All surfaces</button></main> : null;
  return <div className={cn(s.point && 'pointing', s.finished && '[&_.comment-btn]:hidden')}>
    {/* `isolate` keeps whatever an item draws, at any z-index, below the page's own layers. */}
    <div ref={setCanvas} className="canvas isolate flex h-dvh flex-col">
      <div data-dock="top" className="relative z-2 flex-none" />
      {/* The items wait for the rows: moved into one later, a bar would start anew.
          A browser scrolls to the caret of a field, not to all of it: the scroll padding leaves room for the rest. */}
      <main className="min-h-0 flex-1 scroll-py-16 overflow-y-auto">{rows && <Rows.Provider value={rows}>{s.order.map((id) => <Item key={id} name={id} />)}</Rows.Provider>}</main>
      <div data-dock="bottom" className="relative z-2 flex-none" />
    </div>
    <Message />
    {s.pointed && <PointedBox key={s.pointed} id={s.pointed} close={() => setState({ pointed: null })} />}
    {s.dialog && <Dialog session={s.dialog} close={() => setState({ dialog: null })} />}
  </div>;
}
