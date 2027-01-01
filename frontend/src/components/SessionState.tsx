// The ready-made look of what cc says of a session. It uses only the hook of the kit, so a component can draw its own.
import { useSession, type SessionStatus } from '@/state/sessions';
import { cn } from '@/lib/utils';

const TONES: Record<SessionStatus, string> = { working: 'text-primary', worker: 'text-primary', program: 'text-primary', job: 'text-primary', you: 'text-caution', crashed: 'text-destructive', idle: 'text-muted-foreground', gone: 'text-muted-foreground', unknown: 'text-muted-foreground' };

export function SessionState({ session }: { session?: string }) {
  const { state, words, lasts } = useSession(session);
  // It wraps only where large text leaves no room: at the usual size it is one line, and the height of what it stands in does not go by its words.
  return <span className="session-state"><span data-state={state} className={cn('inline-block whitespace-nowrap rounded-full border border-current px-2 align-middle text-xs font-semibold', TONES[state])}>{words}</span>
    {lasts && <>{' '}<span className="align-middle text-xs font-normal whitespace-nowrap text-muted-foreground">{lasts}</span></>}</span>;
}
