// Keeps the event stream alive. The browser retries transient errors; one that leaves the source CLOSED
// (a 502 or 503 while the app restarts) it never retries, so that is reopened here. Every connection starts
// with the whole state, so nothing has to be replayed. Adapted from code-together's sseSource.ts.
export function openStream(url, { onState, onStatus }) {
  let delay = 500;
  const connect = () => {
    const s = new EventSource(url);
    s.addEventListener('state', (e) => { delay = 500; onStatus(true); onState(JSON.parse(e.data)); });
    s.addEventListener('error', () => {
      onStatus(false);
      if (s.readyState !== EventSource.CLOSED) return;
      setTimeout(connect, delay);
      delay = Math.min(delay * 2, 10000);
    });
  };
  connect();
}
