// What became of what the user sent: refused and why, on its way, or answered by a turn that failed.
import { useContext, useEffect, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Docked } from './Dock';
import { OnScreen } from '@/runtime/host';
import { LINK } from '@/lib/link';
import { clock } from '@/lib/time';
import { dismiss, openSession, retry, useRefusals, type Standing } from '@/state/actions';
import { getState, setState, useSurface } from '@/state/page';
import { useSession } from '@/state/sessions';

const Dismiss = ({ onClick }: { onClick: () => void }) => <button type="button" className={LINK} onClick={onClick}>Dismiss</button>;
const Note = ({ children, status }: { children: ReactNode; status?: boolean }) => <p className="rounded-lg bg-muted px-3 py-2 text-left text-sm" role={status ? 'status' : undefined}>{children}</p>;

const Session = () => <button type="button" className="cursor-pointer underline" onClick={() => openSession()}>Open the session</button>;

/** Names each thing that did not arrive, until it has been sent or decided, or the user removes it: nothing else on the surface may show it. */
function Refusal({ r }: { r: Standing }) {
  const finished = useSurface((s) => s.finished);
  const [busy, setBusy] = useState(false);
  return <div className="max-h-[30vh] space-y-1 overflow-y-auto border-l-3 border-destructive px-2.5 py-1 text-left text-sm" role="alert">
    <p>{r.message}{r.unsure && <> <Session /></>}</p>
    {(r.decision || r.entries.length > 0) && <ul className="max-h-[12vh] overflow-y-auto">
      {r.decision && <li className="flex items-baseline gap-1.5"><span className="min-w-0 truncate"><b className="font-semibold">{r.decision.label}</b>: {r.decision.says}</span>
        <button type="button" className="ml-auto flex-none cursor-pointer px-1 text-muted-foreground underline" aria-label={`Dismiss what was not sent: ${r.decision.label}`} onClick={() => dismiss(r.id)}>Dismiss</button></li>}
      {r.entries.map((e) => <li key={e.section + e.key} className="flex items-baseline gap-1.5">
      <span className="min-w-0 truncate"><b className="font-semibold">{e.label}</b>: {e.says}</span>{e.held && <em className="flex-none text-muted-foreground">({e.asked ? 'no longer asked, so not sent' : 'no longer the same'})</em>}
      {!finished && <button type="button" className="ml-auto flex-none cursor-pointer px-1 text-muted-foreground underline" aria-label={`Remove what was not sent: ${e.label}`} onClick={e.remove}>Remove</button>}</li>)}</ul>}
    {r.label && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setBusy(true); void retry(r.id).finally(() => setBusy(false)); }}>{r.label}</Button>}
    {!r.decision && !r.entries.length && <Dismiss onClick={() => dismiss(r.id)} />}
  </div>;
}
const Notice = ({ message, children }: { message: string; children?: ReactNode }) => <Note status>{message} <Session />{children}</Note>;

/** Of a conductor that has stopped while the send is still unanswered: "Idle" would not say that nothing more comes by itself. */
const STOPPED: Partial<Record<string, string>> = { idle: 'Stopped without updating this surface', gone: 'The conductor is not running', crashed: 'The conductor has crashed' };
/** A send that the conductor has not answered, with what it does now. */
function Sent({ at }: { at: number }) {
  const { state, words, lasts } = useSession();
  // A screen reader would speak every minute that passes.
  return <p className="sent-line text-sm text-muted-foreground" role="status">Sent {clock(at)}. {STOPPED[state] ?? words}{lasts && <span aria-live="off">, {lasts}</span>}</p>;
}

/** One that is docked is always in view, so it speaks for all: the others on the surface then show nothing. One in the layer comes first, since it covers those in a bar. */
export function SendStatus() {
  const previewed = !!useContext(OnScreen)?.name.startsWith('proposal:'); // the example of an offer shows nothing to the user
  const { sent, notice, problem } = useSurface((s) => ({ sent: s.sent, notice: s.notice, problem: s.problem }));
  const refusals = useRefusals();
  const id = useId(); const edge = useContext(Docked); const speaker = useSurface((s) => s.statuses.find((x) => x.docked)?.id);
  useLayoutEffect(() => { // before anything is painted, so that none shows for a moment
    if (previewed) return undefined;
    const own = { id, docked: !!edge }; const { statuses } = getState();
    setState({ statuses: edge === 'over' ? [own, ...statuses] : [...statuses, own] });
    return () => setState({ statuses: getState().statuses.filter((x) => x.id !== id) });
  }, [previewed, id, edge]);
  if (previewed || (speaker && speaker !== id)) return null;
  if (!refusals.length && !sent && !notice && !problem) return null;
  return <div className="space-y-2" data-ui>
    {problem && <Note>{problem}</Note>}
    {notice && <Notice message={notice.message} />}
    {refusals.map((r) => <Refusal key={r.id} r={r} />)}
    {sent && <Sent at={sent.at} />}
  </div>;
}

/** What the page itself shows of it, over its bottom edge, when nothing on the surface does. */
export function Message() {
  const { notice, alone } = useSurface((s) => ({ notice: s.notice, alone: !s.statuses.length }));
  const refusals = useRefusals();
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (!notice) setSeen(false); }, [notice]);
  const told = seen ? null : notice;
  if (!alone || (!refusals.length && !told)) return null;
  return <div className="message fixed inset-x-2.5 bottom-[calc(0.625rem+env(safe-area-inset-bottom))] z-4 mx-auto max-w-xl space-y-2 rounded-xl border bg-card p-3 shadow-xl" data-ui>
    {told && <Notice message={told.message}><Dismiss onClick={() => setSeen(true)} /></Notice>}
    {refusals.map((r) => <Refusal key={r.id} r={r} />)}
  </div>;
}
