// The pages that are open: each gets the state of its surface and of cc's sessions when they change, and what it draws with is made in time.
import { background } from './background.js';

const KEEPALIVE_MS = 25000;
/** cc's proxy keeps a stream open after the browser has gone, so a page counts as open only while it is heard from.
 *  Longer than a browser holds back the timer of a page in the background. */
const GONE_MS = 150_000;

export function createPages({ build, store, surfaces, updates, sessions, goneMs = GONE_MS, now = Date.now }) {
  const clients = new Map(); // response → {surface, page, last, told, heard}
  const isOpen = (s) => [...clients.values()].some((c) => c.surface === s);
  const push = (res, c) => {
    const data = JSON.stringify({ build, ...surfaces.view(c.surface) });
    if (data === c.last) return;
    c.last = data;
    res.write(`event: state\ndata: ${data}\n\n`);
  };
  /** The sessions' states go beside the surface's, never into it. `again`: also when they are the same, so that the page hears it is still told. */
  const tell = (res, c, again) => {
    const told = sessions.told(); const text = JSON.stringify(told);
    if (text === c.told && !again) return;
    c.told = text;
    res.write(`event: sessions\ndata: ${JSON.stringify({ now: now(), sessions: told })}\n\n`);
  };
  sessions.bus.on('change', () => { for (const [res, c] of clients) tell(res, c); });
  const preparing = new Set();
  /** Makes what a page needs, once at a time. Problems go to the conductor, who alone can do something about them. */
  const prepare = (s) => {
    if (preparing.has(s)) return;
    preparing.add(s);
    void background(`preparing ${s}`, async () => {
      let problems;
      try { problems = await updates.prepare(s); } finally { preparing.delete(s); }
      surfaces.changed(s); // the page can draw now, also if the rest fails
      if (problems.length) surfaces.tell(s, problems);
    });
  };
  surfaces.bus.on('change', (s) => {
    if (!store.exists(s)) return;
    for (const [res, c] of clients) if (c.surface === s) push(res, c);
    // Which component versions are in use also changes when a proposal goes: that needs another stylesheet.
    if (isOpen(s) && updates.sheetOf(s) && !updates.ready(s)) prepare(s);
  });

  return {
    isOpen,
    /** Streams the surface's state and the sessions' to this page until it goes. */
    add(res, { surface, page }) {
      const c = { surface, page, last: null, told: null, heard: Date.now() };
      clients.set(res, c);
      tell(res, c, true);
      push(res, c);
      prepare(surface);
      const ping = setInterval(() => { if (Date.now() - c.heard > goneMs) res.end(); else tell(res, c, true); }, Math.min(KEEPALIVE_MS, goneMs / 2));
      res.on('close', () => { clearInterval(ping); clients.delete(res); });
    },
    heard(s, page) { for (const c of clients.values()) if (c.surface === s && c.page === page) c.heard = Date.now(); },
    leave(s, page) { for (const [res, c] of clients) if (c.surface === s && c.page === page) { clients.delete(res); res.end(); } },
    close() { for (const res of clients.keys()) res.destroy(); },
  };
}
