// Keeps the event stream alive. The browser retries transient errors; one that leaves the source CLOSED (a 502 or 503
// while the backend restarts) it never retries, so that is reopened here. Every connection starts with the whole state.
import type { ServerState } from './page';
import type { SessionsEvent } from './sessions';
export function openStream(url: () => string, { onState, onSessions, onStatus }: { onState: (s: ServerState) => void; onSessions: (e: SessionsEvent | null) => void; onStatus: (online: boolean) => void }) {
  let delay = 500; let source: EventSource; let timer: ReturnType<typeof setTimeout>; let closed = false;
  const connect = () => {
    const s = source = new EventSource(url());
    s.addEventListener('state', (e) => { delay = 500; onStatus(true); onState(JSON.parse(e.data)); });
    s.addEventListener('sessions', (e) => onSessions(JSON.parse(e.data)));
    s.addEventListener('error', () => {
      if (closed) return;
      onStatus(false); onSessions(null);
      if (s.readyState !== EventSource.CLOSED) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 10000);
    });
  };
  connect();
  return () => { closed = true; clearTimeout(timer); source.close(); };
}
