// What cc says of its sessions: the rows it was last read to list, and what is told of each session's state.
import { EventEmitter } from 'node:events';

/** How many sessions that have left the rows are still told of. */
export const KEEP_GONE = 100;

/** The state of a row of cc, or of a session that it does not list. The order follows cc's `shared/needsYou.ts`, and `npm run e2e` compares the two. */
export function stateOf(row) {
  if (row?.status === 'crashed') return 'crashed';
  if (!row || row.status === 'exited') return 'gone';
  if (row.awaitingUser) return 'you';
  if ((row.displayStatus ?? row.status) !== 'idle') return 'working';
  if (row.awaitingWake) return row.backgroundRuns?.length ? 'program' : 'worker';
  return row.waitingOnJob ? 'job' : 'idle';
}

const isLive = (r) => r.status !== 'exited' && r.status !== 'crashed';

export function createSessions({ cc, link, now = Date.now }) {
  const bus = new EventEmitter();
  let rows = [];
  /** Session id → `{state, since}`, or null while cc is not heard. `since` is null for a state that nobody saw begin. */
  let told = null;
  let started = 0; let landed = 0; let lost = 0;

  /** What is told after a read that brought `rows`. */
  function next() {
    const live = new Map();
    for (const r of rows) if (r.sessionId && (isLive(r) || !live.has(r.sessionId))) live.set(r.sessionId, r);
    const at = now();
    const entry = (sid, state) => {
      if (!told) return { state, since: null };
      const was = told.get(sid) ?? { state: 'gone', since: null };
      return was.state === state ? was : { state, since: at };
    };
    const out = new Map([...live].map(([sid, r]) => [sid, entry(sid, stateOf(r))]));
    const gone = [...(told?.keys() ?? [])].filter((sid) => !live.has(sid)).map((sid) => [sid, entry(sid, 'gone')]);
    for (const [sid, e] of gone.sort(([, a], [, b]) => (b.since ?? 0) - (a.since ?? 0)).slice(0, KEEP_GONE)) out.set(sid, e);
    return out;
  }
  const tell = (value) => { told = value; bus.emit('change'); };

  link.on('close', () => { lost++; tell(null); });

  return {
    bus,
    /** Reads the rows afresh. A read that a later one has overtaken changes nothing. */
    async read() {
      const n = ++started; const heard = link.isOpen() ? lost : null;
      let read;
      try { read = await cc.sessions(); } catch (e) {
        if (n > landed) { landed = n; tell(null); }
        throw e;
      }
      if (n <= landed) return;
      landed = n; rows = read;
      // Rows from before a lost connection say nothing of now.
      if (heard === lost) tell(next());
    },
    /** The row of a live session, as last read. */
    rowOf: (sid) => rows.find((r) => r.sessionId === sid && isLive(r)) ?? null,
    told: () => told && Object.fromEntries(told),
  };
}
