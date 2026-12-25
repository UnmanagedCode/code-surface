// Follows one try of a version that nobody has seen working. The backend counts it as hung when it hears nothing for a
// while, so it is watched only while this page is being painted; a hidden or folded page, or one that waits for a
// download, says so and asks again later. A real loop keeps the page from saying anything.
import type { GateApi } from '@/runtime/host';
import { beacon, report } from './api';
import { getState, type Drawn } from './page';

/** Resolves when this page is being painted: a hidden tab gets no frames, and a folded frame has no width. */
export async function frame() {
  do await new Promise<void>((r) => { requestAnimationFrame(() => r()); }); while (!document.body.getBoundingClientRect().width && await new Promise((r) => setTimeout(() => r(true), 200)));
}
const painted = async () => { await frame(); await frame(); await new Promise((r) => setTimeout(r, 0)); };
/** A page that has drawn and still gets no frame after this long is not on screen. */
const UNSEEN_MS = 1000;
const RETRY_MS = 3000;
export const messageOf = (e: unknown) => (e instanceof Error ? { message: e.message, stack: e.stack } : { message: String(e) });

export type Trial = GateApi & { start(once?: boolean): Promise<boolean>; pause(): void; drawn(): Promise<void>; close(): void };
const trials = new Set<Trial>();
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) for (const t of trials) t.pause(); });

const isGood = (name: string, drawn: Drawn) => {
  const s = getState(); const now = name.startsWith('proposal:') ? s.proposals.find((p) => `proposal:${p.id}` === name)?.drawn : s.items[name];
  return !!now && !now.unconfirmed && now.key === drawn.key;
};

/** `key` is the id of this try, which the backend gave with the item. */
export function createGate(item: string, key: string, version: Drawn): Trial {
  let open = 0; let settled = false; let closed = false; let watched = false; let failing = false;
  let last: Promise<unknown> = Promise.resolve(); // reports arrive in the order they were made
  const send = (route: string, body: object) => { const p = last.then(() => report(route, { item, key, ...body })); last = p; return p; };
  const settle = () => { settled = true; trials.delete(gate); };
  const gate: Trial = {
    /** Resolves to true once this page is on screen and has the watch, to false when it need not draw this any more. */
    async start(once = false) {
      while (!closed) {
        await frame();
        if (settled) return true;
        if (closed) return false;
        if ((await send('drawing', {}))?.go) {
          watched = true; trials.add(gate);
          if (!document.hidden) return true;
          gate.pause();
        } else if (isGood(item, version)) { settle(); return true; } // another page has shown that it works
        else if (once) return false;
        else await new Promise((r) => setTimeout(r, RETRY_MS));
      }
      return false;
    },
    pause() {
      if (!watched || settled) return;
      watched = false;
      if (document.hidden) beacon('drawn', { item, key, wait: true }); else void send('drawn', { wait: true });
    },
    async drawn() {
      const unseen = setTimeout(() => gate.pause(), UNSEEN_MS);
      await painted(); clearTimeout(unseen);
      if (settled || closed || failing) return;
      if (open) return gate.pause();
      if (!watched && (!await gate.start() || settled || failing)) return;
      settle(); await send('drawn', { ok: true });
    },
    wait() {
      let over = false;
      open++; gate.pause();
      return {
        async go() { if (!settled) await gate.start(); }, // the rest is drawn under the same watch as the first part was
        done() { if (over) return; over = true; open--; void gate.drawn(); },
      };
    },
    fail(error) {
      const body = messageOf(error);
      if (settled) { void report('note', { item, ...body }); return; }
      if (failing) return;
      failing = true;
      void (async () => { if (!watched && !await gate.start()) return; if (settled) return void report('note', { item, ...body }); settle(); await send('drawn', body); })();
    },
    note(message) { void report('note', { item, message }); },
    close() { closed = true; trials.delete(gate); },
  };
  return gate;
}

/** For what is known to work: nothing waits, and what goes wrong after all is only reported. */
export const lateGate = (item: string): GateApi => ({
  wait: () => ({ go: async () => {}, done() {} }),
  fail(error) { void report('note', { item, ...messageOf(error) }); },
  note(message) { void report('note', { item, message }); },
});
