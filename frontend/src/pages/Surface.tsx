import { MessageSquare } from 'lucide-react';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ItemView } from '@/components/Item';
import { Tag } from '@/components/Tag';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Md, Part } from '@/runtime/kit';
import { actions } from '@/state/actions';
import { goodbye, pageId, post, setSurface } from '@/state/api';
import { loadAll, useSheet } from '@/state/assets';
import * as drafts from '@/state/drafts';
import { enter, isOld, useEntry, usePending } from '@/state/entries';
import { getState, setState, useSurface, type ItemState, type PageState, type Proposal } from '@/state/page';
import { openStream } from '@/state/stream';
import { itemOf } from '../../../shared/names.js';

const WIDTH = 'mx-auto max-w-(--cc-session-width,72rem)';
const when = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const Quiet = (p: React.ComponentProps<'button'>) => <button type="button" {...p} className="cursor-pointer px-1 py-1 text-sm text-muted-foreground underline" />;
const Banner = ({ children, status }: { children: ReactNode; status?: boolean }) => <p className={`banner ${WIDTH} mb-4 rounded-lg bg-muted px-3.5 py-2.5 text-sm`} role={status ? 'status' : undefined}>{children}</p>;

function Sources({ list }: { list: NonNullable<ItemState['sources']> }) {
  const [busy, setBusy] = useState(false);
  return <p className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
    {list.map((s) => <span key={s.project + s.system}>{s.unreachable ? `${s.system} cannot be reached. ${s.at ? `Showing what was read at ${when(s.at)}.` : ''}` : `From ${s.project} on ${s.system}, read ${when(s.at)}`}</span>)}
    <Quiet disabled={busy} onClick={() => { setBusy(true); post('refresh').catch(() => {}).finally(() => setBusy(false)); }}>{busy ? 'Reading…' : 'Refresh'}</Quiet></p>;
}
const Item = memo(function Item({ name }: { name: string }) {
  const item = useSurface((s) => s.items[name]);
  const css = useSurface((s) => !!s.css);
  if (!item) return null;
  return <Part id={name} label={item.title ?? name} as="section" className={`item kind-${item.kind} ${WIDTH} mb-4 rounded-xl border bg-card p-3 md:p-4`}>
    <ItemView name={name} item={item} css={css} titled />
    {item.sources && <Sources list={item.sources} />}
  </Part>;
});

function ProposalCard({ p, say }: { p: Proposal; say: (error: string | null, done?: string) => void }) {
  const css = useSurface((s) => !!s.css);
  const [busy, setBusy] = useState(false); const [drawn, setDrawn] = useState(false);
  const act = (route: string) => { setBusy(true); post(route, { id: p.id, hash: p.hash }).then(() => say(null, route === 'save' ? `Saved “${p.name}” for ${p.scope}.` : undefined), (e) => say(e.message)).finally(() => setBusy(false)); };
  return <Part id={`proposal-${p.name.toLowerCase()}`} label={`Proposal: ${p.name}`} as="section" className={`item proposal ${WIDTH} mb-4 rounded-xl border border-primary bg-card p-3 md:p-4`}>
    <h2 className="mb-1 text-lg font-semibold">Save “{p.name}” to use again?</h2>
    <p className="text-sm">{p.description}</p>
    <p className="mt-1 mb-3 text-sm text-muted-foreground">A {p.type} for {p.scope}. {p.drawn ? 'This is an example of it:' : `It holds parts for other components: ${p.parts?.join(', ')}.`}</p>
    {p.drawn && <div inert className="rounded-lg border border-dashed p-3 opacity-90 [&_.comment-btn]:hidden"><Part id="example" label="Example"><ItemView name={`proposal:${p.id}`} item={p.drawn} css={css} onDrawn={() => setDrawn(true)} /></Part></div>}
    {p.guide && <><p className="mt-3 mb-1 text-sm text-muted-foreground">Its guide, which is saved with it:</p><Md text={p.guide} className="rounded-lg border border-dashed p-3 text-sm" /></>}
    <div className="mt-3 flex gap-2"><Button type="button" disabled={busy || (!!p.drawn && !drawn)} onClick={() => act('save')}>Save</Button><Button type="button" variant="outline" disabled={busy} onClick={() => act('dismiss')}>Not now</Button></div>
  </Part>;
}

function Dialog({ session, close }: { session: string; close: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  // `in` is ignored by cc. It keeps this address different from every page around it: a browser blanks a frame that repeats an ancestor's.
  return <aside className="dialog fixed inset-y-0 right-0 z-10 flex w-full flex-col bg-background shadow-2xl md:w-[min(46rem,60vw)] md:border-l" role="dialog" aria-label="Session">
    <header className="flex items-center justify-between border-b px-3 py-1.5"><strong className="min-w-0 truncate text-sm">Session {session}</strong><Button type="button" variant="outline" size="sm" onClick={close}>Close</Button></header>
    <iframe className="w-full flex-1 border-0" title="Session" src={`../../?focus=${encodeURIComponent(session)}&in=surface`} /></aside>;
}

/** Why something was refused; `held`: the drafts that were the reason, and `rest`: a way to send the others. */
type Failure = { message: string; held?: { section: drafts.Section; key: string; rev?: string }[]; rest?: { label: string; send: () => Promise<void> } } | null;
function Composer({ point, setPoint, error, setError }: { point: boolean; setPoint: (v: boolean) => void; error: Failure; setError: (v: Failure) => void }) {
  const p = usePending();
  const s = useSurface((x) => ({ sent: x.sent, keys: Object.assign({}, ...Object.values(x.items).map((i) => i.keys)) }));
  // Over once the user has done something about what it names.
  const refused = error?.held?.some((h) => !(p as any)[h.section].some((d: any) => d.key === h.key && d.rev === h.rev)) ? null : error;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const extras: [drafts.Section, any, string][] = [...p.answers.map((a) => ['answers', a, `${a.label ?? a.ref}: ${(a.labels ?? a.picks).join(', ')}`] as [drafts.Section, any, string]), ...p.comments.map((c) => ['comments', c, `On ${c.quote ? `“${c.quote}”` : c.label}`] as [drafts.Section, any, string]),
    ...p.ticks.map((t) => ['ticks', t, `Ticked: ${t.label ?? t.ref}`] as [drafts.Section, any, string]), ...p.fields.map((f) => ['fields', f, `${f.label ?? f.ref}: ${f.value}`] as [drafts.Section, any, string])];
  const empty = !p.text.trim() && !extras.length;
  const doing = async (what: () => Promise<void>) => { setBusy(true); try { await what(); setOpen(false); } finally { setBusy(false); } };
  const send = async () => { if (!empty && !busy) await doing(actions.submit); };
  useEffect(() => { if (refused?.rest) setOpen(true); }, [refused]);
  return <footer className="composer flex-none border-t bg-card px-2.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:px-4"><div className={`${WIDTH} space-y-2`}>
    {refused && <div className="flex max-h-[30vh] flex-wrap items-center gap-x-2 overflow-y-auto border-l-3 border-destructive px-2.5 py-1 text-sm" role="alert"><span>{refused.message}</span>{refused.rest && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => doing(refused.rest!.send)}>{refused.rest.label}</Button>}<Quiet onClick={() => setError(null)}>Dismiss</Quiet></div>}
    {s.sent && <p className="text-sm text-muted-foreground" role="status">Sent {when(s.sent.at)}. Waiting for the next update.</p>}
    {open && extras.length > 0 && <ul className="tray max-h-[30vh] overflow-y-auto">{extras.map(([section, v, label]) => <li key={section + v.key} className="flex flex-wrap items-center gap-1.5 border-b py-1"><span className="min-w-0 flex-[1_1_12rem] text-sm [overflow-wrap:anywhere]">{label}{isOld(v, s.keys) && <em className="text-muted-foreground"> (changed or removed since)</em>}</span>
      {section === 'comments' && <Textarea rows={1} className="min-h-9 w-auto flex-[2_1_14rem]" aria-label={`Edit: ${label}`} value={v.text} onChange={(e) => drafts.set('comments', v.key, { ...drafts.get('comments', v.key), text: e.target.value })} />}
      <Quiet aria-label={`Remove: ${label}`} onClick={() => drafts.set(section, v.key, null)}>Remove</Quiet></li>)}</ul>}
    <div className="flex flex-wrap items-end gap-2 md:flex-nowrap">
      <Textarea rows={1} id="prompt" className="max-h-[30vh] min-h-9 min-w-0 basis-full bg-background md:order-1 md:flex-1 md:basis-auto" aria-label="Message to the conductor" placeholder="Message the conductor" value={p.text} onChange={(e) => drafts.setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
      <Button type="button" variant={point ? 'secondary' : 'outline'} aria-pressed={point} title="Tap anything to comment on it" onClick={() => setPoint(!point)}><MessageSquare aria-hidden />{point ? 'Tap something…' : 'Point'}</Button>
      {extras.length > 0 && <Button type="button" variant="outline" className="md:order-2" aria-expanded={open} onClick={() => setOpen(!open)}>{extras.length} to send</Button>}
      <Button type="button" className="ml-auto md:order-3 md:ml-0" disabled={empty || busy} onClick={send}>{busy ? 'Sending…' : 'Send'}</Button>
    </div></div></footer>;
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

export function Surface({ name, toList }: { name: string; toList: () => void }) {
  const [ready, setReady] = useState(false);
  const s = useSurface((x) => ({ title: x.title, session: x.session, order: x.order, finished: x.finished, problem: x.problem, notice: x.notice, proposals: x.proposals }));
  const [online, setOnline] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [error, setFailure] = useState<Failure>(null);
  const setError = (message: string | null) => setFailure(message === null ? null : { message });
  const [done, setDone] = useState<string | null>(null);
  const [dialog, setDialog] = useState<string | null>(null);
  const [point, setPoint] = useState(false);
  const pointing = useRef(false); pointing.current = point;
  const [pointed, setPointed] = useState<string | null>(null);

  useEffect(() => {
    setSurface(name); drafts.load(name);
    actions.openSession = setDialog;
    const submit = async (plan: Parameters<typeof actions.submit>[0], without: { section: string; key: string }[]) => {
      const less = (section: string, list: any[]) => list.filter((d) => !without.some((w) => w.section === section && w.key === d.key));
      const all = drafts.pending();
      const sent = { ...all, answers: less('answers', all.answers), comments: less('comments', all.comments), ticks: less('ticks', all.ticks), fields: less('fields', all.fields) };
      setFailure(null);
      try {
        await post('submit', { ...sent, plan });
        drafts.clearSent(sent);
      } catch (e) {
        if (e instanceof TypeError) return setFailure({ message: 'The plugin could not be reached. What you wrote is still here; sending it again will not send it twice.' });
        const { message, details } = e as Error & { details?: { held?: { section: drafts.Section; key: string }[] } };
        const held = (details?.held ?? []).map((h) => ({ ...h, rev: (sent as any)[h.section]?.find((d: any) => d.key === h.key)?.rev })); const n = sent.answers.length + sent.comments.length + sent.ticks.length + sent.fields.length;
        const rest = held.length > 0 && (plan || sent.text.trim() || n > held.length) ? { label: `${!plan ? 'Send' : plan.action === 'approve' ? 'Approve' : 'Send back'} without ${held.length > 1 ? 'these' : 'this'}`, send: () => submit(plan, [...without, ...held]) } : undefined;
        setFailure({ message, held, rest });
      }
      return undefined;
    };
    actions.submit = (plan) => submit(plan, []);
    let on = true; let close = () => {}; let retry: ReturnType<typeof setTimeout>; let last: Promise<unknown> = Promise.resolve(); let build: string | null = null;
    const onState = (next: PageState) => {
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
      last = last.then(() => (keep ? undefined : useSheet(next.css))).then(load).then(() => { if (!on) return; document.title = next.title; setState(next); setReady(true); });
    };
    const start = () => post('open').then(() => { if (on) { setFailed(null); close = openStream(() => `api/events?${new URLSearchParams({ s: name, page: pageId })}`, { onState, onStatus: setOnline }); } },
      (e) => { if (!on) return; setFailed(e instanceof TypeError ? 'The plugin cannot be reached. Trying again.' : e.message); retry = setTimeout(start, 3000); });
    void start();
    // Point mode: the next tap names the element under it instead of using it. Some elements are used by the press already, such as a select.
    const points = (e: Event) => pointing.current && !(e.target as Element).closest('[data-ui], footer, .dialog, .top');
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
      setPoint(false);
      setPointed(key);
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
      on = false; clearTimeout(retry); clearInterval(beat); goodbye(); close();
      document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onTap, true); document.removeEventListener('click', onClick, true);
      removeEventListener('error', onError); removeEventListener('unhandledrejection', onRejection); removeEventListener('pagehide', goodbye); removeEventListener('pageshow', onShow);
    };
  }, [name]);

  useEffect(() => { if (s.finished) { setPoint(false); setPointed(null); } }, [s.finished]);
  const act = (route: string) => () => { setError(null); setDone(null); post(route).catch((e) => setError(e.message)); };
  if (!ready) return <main className="mx-auto mt-[10vh] max-w-xl p-4"><p>{failed ?? 'Loading…'}</p>{failed && <Quiet onClick={toList}>All surfaces</Quiet>}</main>;
  return <div className={`flex h-dvh flex-col ${point ? 'pointing' : ''} ${s.finished ? '[&_.comment-btn]:hidden' : ''}`}>
    <header className="top flex flex-none items-center gap-2 border-b bg-card px-2.5 py-2 md:px-4">
      <Button type="button" variant="ghost" size="sm" aria-label="All surfaces" title="All surfaces" onClick={toList}>←</Button>
      <h1 className="min-w-0 flex-1 truncate font-semibold">{s.title}</h1>
      {!online && <Tag tone="warn">Reconnecting…</Tag>}
      {s.session && <Button type="button" variant="outline" size="sm" onClick={() => setDialog(dialog ? null : s.session)}>Session</Button>}
      {s.finished ? <Button type="button" size="sm" onClick={act('reopen')}>Reopen</Button> : <Button type="button" variant="outline" size="sm" onClick={act('finish')}>Finish</Button>}
    </header>
    <main className="min-h-0 flex-1 overflow-y-auto p-2.5 md:p-4">
      {s.finished && <Banner>This surface is finished. Reopen it to go on.</Banner>}
      {s.problem && <Banner>{s.problem}</Banner>}
      {s.notice && <Banner status>{s.notice.message} <button type="button" className="cursor-pointer underline" onClick={() => setDialog(s.session)}>Open the session</button></Banner>}
      {!s.finished && s.proposals.map((p) => <ProposalCard key={p.id} p={p} say={(e, d) => { setError(e); setDone(d ?? null); }} />)}
      {done && <Banner status>{done} <Quiet onClick={() => setDone(null)}>Dismiss</Quiet></Banner>}
      {s.order.map((id) => <Item key={id} name={id} />)}
      {!s.order.length && <p className={`${WIDTH} text-sm text-muted-foreground`}>Nothing here yet. What the conductor puts on this surface appears here.</p>}
    </main>
    {pointed && <PointedBox key={pointed} id={pointed} close={() => setPointed(null)} />}
    {s.finished ? error && <p className="border-t border-l-3 border-l-destructive bg-card px-3 py-2" role="alert">{error.message}</p> : <Composer point={point} setPoint={setPoint} error={error} setError={setFailure} />}
    {dialog && <Dialog session={dialog} close={() => setDialog(null)} />}
  </div>;
}
