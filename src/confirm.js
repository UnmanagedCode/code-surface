// What only a browser can show: whether effects run and diagrams draw. A version that no page has drawn yet is tried
// by one visible page at a time, with a note on disk that it started; when no answer comes, no other page gets it.
import fs from 'node:fs';
import path from 'node:path';
import { hash } from './items.js';
import { compiledIn, inSource } from './workshop/positions.js';
import { problemLine } from './updates.js';

const PROPOSAL = 'proposal:';
const short = (v, n) => String(v ?? '').slice(0, n);

export function createConfirm({ store, surfaces, cacheDir, pages, leaseMs = 5000 }) {
  const timers = new Map(); // key → timer of the page that draws it now
  const waiting = new Set(); // keys whose component waits for a download
  const watchers = new Set();
  const settled = () => { for (const fn of watchers) fn(); };
  const targetOf = (s, name) => (name.startsWith(PROPOSAL) ? store.proposal(s, name.slice(PROPOSAL.length)) : store.record(s, name));
  const put = (s, name, v) => (name.startsWith(PROPOSAL) ? store.putProposal(s, v) : store.putRecord(s, name, v));
  const stop = (key) => { clearTimeout(timers.get(key)); timers.delete(key); };

  function where(s, stack) {
    const at = compiledIn(stack);
    const source = at && store.componentSource(s, at.name, at.hash);
    if (!source) return {};
    try { return inSource(at, fs.readFileSync(path.join(cacheDir, `${at.name}.${at.hash}.map`), 'utf8'), source); } catch { return { where: `${at.name}.tsx` }; }
  }
  const release = (s, name, r) => { stop(r.unconfirmed); const { trying: _, ...rest } = r; put(s, name, rest); surfaces.changed(s); };
  const lease = (s, name, key) => { stop(key); timers.set(key, setTimeout(() => expired(s, name, key), leaseMs)); };
  function expired(s, name, key) {
    const r = store.exists(s) && targetOf(s, name);
    // A page that said it went into the background may have been stopped by the browser: that is no hang.
    if (r?.unconfirmed === key && pages.isAway(s, r.trying?.page)) return release(s, name, r);
    return failed(s, name, key, { message: `it did not finish drawing within ${leaseMs / 1000} seconds: is there a loop that never ends?`, hung: true });
  }

  function failed(s, name, key, { message, stack, hung = false }) {
    stop(key); waiting.delete(key);
    const r = store.exists(s) && targetOf(s, name);
    if (r?.unconfirmed !== key) return;
    const { unconfirmed: _, trying: __, last, ...rest } = r;
    const problem = { at: name, message: `In the user's browser: ${short(message, 1000)}`, ...where(s, stack) };
    if (hung) surfaces.update(s, (st) => { st.hung = [...(st.hung ?? []), hash([r.item, r.components])].slice(-50); });
    if (name.startsWith(PROPOSAL)) {
      store.removeProposal(s, r.id);
      problem.message += ' The proposal was withdrawn.';
    } else {
      // Rules and page must agree on what is shown, so the version that worked becomes the item again.
      put(s, name, last ? { ...rest, ...last, own: r.own } : { ...rest, failed: true });
      if (last) {
        const { components } = store.meta(s);
        const inUse = (n, v) => [...store.records(s).values()].some((o) => !o.unconfirmed && !o.failed && o.components?.[n] === v);
        const back = Object.entries(r.components).filter(([n, v]) => components[n] === v && last.components?.[n] && last.components[n] !== v && !inUse(n, v));
        if (back.length) store.patchMeta(s, { components: { ...components, ...Object.fromEntries(back.map(([n]) => [n, last.components[n]])) } });
        problem.message += ` The page shows the last version that worked${back.length ? `, and ${back.map(([n]) => n).join(' and ')} went back to it too` : ''}.`;
      } else problem.message += ' Nothing is shown in its place.';
    }
    surfaces.tell(s, [problem]);
    settled();
    if (!last && !name.startsWith(PROPOSAL)) {
      surfaces.remindLate(s, [`A part you sent to the surface "${s}" does not work, and the user sees a gap there. ${problemLine(problem)}`, 'Correct it with update_surface now.'])
        .catch((e) => console.error('a reminder failed:', e.message));
    }
  }

  return {
    /** A page asks to draw a version nobody has seen working: `{go}`. */
    drawing(s, { item, key, page }) {
      const r = targetOf(s, String(item));
      if (!r || r.unconfirmed !== key) return { go: false };
      if (timers.has(key) && r.trying?.page !== page) return { go: false };
      waiting.delete(key);
      put(s, String(item), { ...r, trying: { page } }); // on disk before the page may freeze
      lease(s, String(item), key);
      return { go: true };
    },
    drawn(s, { item, key, page, ok, wait, message, stack }) {
      const name = String(item);
      const r = targetOf(s, name);
      if (!r || r.unconfirmed !== key || r.trying?.page !== page) return;
      if (!ok && !wait) return void failed(s, name, key, { message, stack });
      stop(key);
      const { trying: _, ...rest } = r;
      if (wait) { waiting.add(key); put(s, name, rest); return void settled(); }
      const { unconfirmed: __, last: ___, ...good } = rest;
      put(s, name, good);
      surfaces.changed(s); settled();
    },
    /** Something went wrong that leaves the page as it is: an error in a handler, or a download that failed. */
    note(s, { item, message, stack }) {
      const place = where(s, stack);
      if (stack && !place.where) return; // not from a component
      surfaces.tell(s, [{ at: short(item, 100) || 'page', message: `In the user's browser: ${short(message, 1000)}`, ...place }]);
    },
    /** A page's stream ended. `clean`: it said goodbye, so what it was drawing is undecided. */
    left(s, page, clean) {
      if (!store.exists(s)) return;
      const names = [...[...store.records(s).keys()], ...store.proposals(s).map((p) => PROPOSAL + p.id)];
      for (const name of names) {
        const r = targetOf(s, name);
        if (r?.trying?.page !== page || !r.unconfirmed || !clean) continue; // without a goodbye, the lease decides
        release(s, name, r);
      }
    },
    /** Waits until the page has tried these, when one is there to do it. */
    async wait(s, keys) {
      const open = () => pages.isVisible(s) && keys.some((k) => !waiting.has(k) && [...store.records(s).values(), ...store.proposals(s)].some((r) => r.unconfirmed === k));
      if (!keys.length || !open()) return;
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); watchers.delete(look); resolve(); };
        const look = () => { if (!open()) done(); };
        const timer = setTimeout(done, leaseMs + 1000);
        watchers.add(look);
      });
    },
    /** After a restart, a page that was drawing may still answer; if not, it hangs. */
    start() { for (const s of store.list()) for (const [name, r] of store.records(s)) if (r.trying && r.unconfirmed) lease(s, name, r.unconfirmed); },
    stop() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
  };
}
