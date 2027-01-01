// What the backend last told of cc's sessions, beside the surface's state and never in it, and the hook that reads one.
import { useSurface, useStable } from './page';

export type SessionStatus = 'working' | 'you' | 'program' | 'worker' | 'job' | 'idle' | 'gone' | 'crashed' | 'unknown';
export type SessionsEvent = { now: number; sessions: Record<string, { state: Exclude<SessionStatus, 'unknown'>; since: number | null }> | null };

const WORDS: Record<SessionStatus, string> = { working: 'Working', you: 'Waiting on you', program: 'On a program', worker: 'On a worker', job: 'On a job', idle: 'Idle', gone: 'Not running', crashed: 'Crashed', unknown: 'Status unknown' };
/** Without a word from the backend for this long, more than two of its keepalives, what it last told no longer counts. */
const SILENT_MS = 60_000;

/** `offset`: the server's clock less this one, which may be off. */
let last: { sessions: SessionsEvent['sessions']; offset: number; heard: number } | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
const notify = () => { for (const fn of listeners) fn(); };
/** null: the page is no longer told. */
export function tell(e: SessionsEvent | null) {
  last = e && { sessions: e.sessions, offset: e.now - Date.now(), heard: Date.now() };
  notify();
}
/** Time alone changes what is shown too: how long a state has lasted, and that nothing more was heard. */
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  timer ??= setInterval(notify, 5000);
  return () => { listeners.delete(fn); if (!listeners.size) { clearInterval(timer); timer = undefined; } };
};

function lasted(ms: number) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'under 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ${min % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}
function of(id: string | null): { state: SessionStatus; words: string; lasts: string } {
  const heard = last && Date.now() - last.heard <= SILENT_MS ? last : null;
  const entry = heard?.sessions && id ? heard.sessions[id] : undefined;
  const state: SessionStatus = heard?.sessions ? entry?.state ?? 'gone' : 'unknown';
  return { state, words: WORDS[state], lasts: entry?.since == null ? '' : lasted(Date.now() + heard!.offset - entry.since) };
}
export function useSession(id?: string) {
  const own = useSurface((s) => s.session);
  return useStable(subscribe, () => of(id ?? own));
}
