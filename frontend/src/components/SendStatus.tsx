// What became of what the user sent: refused and why, on its way, or answered by a turn that failed.
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { OnScreen } from '@/runtime/host';
import { openSession, retry, useFailure } from '@/state/actions';
import { getState, setState, useSurface, type Failure } from '@/state/page';

const LINK = 'cursor-pointer px-1 py-1 text-sm text-muted-foreground underline';
const Dismiss = ({ onClick }: { onClick: () => void }) => <button type="button" className={LINK} onClick={onClick}>Dismiss</button>;
const Note = ({ children, status }: { children: ReactNode; status?: boolean }) => <p className="rounded-lg bg-muted px-3 py-2 text-left text-sm" role={status ? 'status' : undefined}>{children}</p>;

function Refusal({ failure }: { failure: Failure }) {
  const [busy, setBusy] = useState(false);
  return <div className="flex max-h-[30vh] flex-wrap items-center gap-x-2 overflow-y-auto border-l-3 border-destructive px-2.5 py-1 text-left text-sm" role="alert"><span>{failure.message}</span>
    {failure.retry && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setBusy(true); void retry().finally(() => setBusy(false)); }}>{failure.retry.label}</Button>}
    <Dismiss onClick={() => setState({ failure: null })} /></div>;
}
const Notice = ({ message, children }: { message: string; children?: ReactNode }) => <Note status>{message} <button type="button" className="cursor-pointer underline" onClick={() => openSession()}>Open the session</button>{children}</Note>;

export function SendStatus() {
  const previewed = !!useContext(OnScreen)?.name.startsWith('proposal:'); // the example of an offer shows nothing to the user
  const { sent, notice, problem } = useSurface((s) => ({ sent: s.sent, notice: s.notice, problem: s.problem }));
  const failure = useFailure();
  useEffect(() => {
    if (previewed) return undefined;
    setState({ statuses: getState().statuses + 1 });
    return () => setState({ statuses: getState().statuses - 1 });
  }, [previewed]);
  if (!failure && !sent && !notice && !problem) return null;
  return <div className="space-y-2" data-ui>
    {problem && <Note>{problem}</Note>}
    {notice && <Notice message={notice.message} />}
    {failure && <Refusal failure={failure} />}
    {sent && <p className="text-sm text-muted-foreground" role="status">Sent {new Date(sent.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Waiting for the next update.</p>}
  </div>;
}

/** What the page itself shows of it, over its bottom edge, when nothing on the surface does. */
export function Message() {
  const { notice, alone } = useSurface((s) => ({ notice: s.notice, alone: !s.statuses }));
  const failure = useFailure();
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (!notice) setSeen(false); }, [notice]);
  const told = seen ? null : notice;
  if (!alone || (!failure && !told)) return null;
  return <div className="message fixed inset-x-2.5 bottom-[calc(0.625rem+env(safe-area-inset-bottom))] z-4 mx-auto max-w-xl space-y-2 rounded-xl border bg-card p-3 shadow-xl" data-ui>
    {told && <Notice message={told.message}><Dismiss onClick={() => setSeen(true)} /></Notice>}
    {failure && <Refusal failure={failure} />}
  </div>;
}
