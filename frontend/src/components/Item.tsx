// Draws one item in the version it is in now, and tries out a version that no page has drawn yet.
import { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Draw, Gate, Loading, NotReady, Versions, type GateApi } from '@/runtime/host';
import { post, report } from '@/state/api';
import { loadAll, missing } from '@/state/assets';
import type { Drawn, ItemState } from '@/state/page';

const TEXT_FIELD = 'textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])';
const typingIn = (box: HTMLElement | null) => !!box && !!document.activeElement?.matches(TEXT_FIELD) && box.contains(document.activeElement);
const painted = () => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))); });
const messageOf = (e: unknown) => (e instanceof Error ? { message: e.message, stack: e.stack } : { message: String(e) });

/** Follows one try: the page may say "it works" once everything that had to be downloaded was drawn too. */
function createGate(item: string, key: string): GateApi & { drawn(): Promise<void>; closed: boolean } {
  let open = 0; let settled = false;
  const send = (body: object) => report('drawn', { item, key, ...body });
  const gate = {
    closed: false,
    async drawn() { await painted(); if (settled || open || gate.closed) return; settled = true; await send({ ok: true }); },
    wait() {
      let over = false;
      if (open++ === 0 && !settled) void send({ wait: true });
      return {
        // The rest is drawn under the same watch as the first part was.
        async go() { if (!settled) await report('drawing', { item, key }); },
        done() { if (over) return; over = true; open--; void gate.drawn(); },
      };
    },
    fail(error: unknown) {
      const body = messageOf(error);
      if (settled) { void report('note', { item, ...body }); return; }
      settled = true; void send(body);
    },
    note(message: string) { void report('note', { item, message }); },
  };
  return gate;
}

type Shown = { drawn: Drawn; gate: ReturnType<typeof createGate> | null };
export const ItemView = memo(function ItemView({ name, item, css }: { name: string; item: ItemState; css: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const plain = !item.unconfirmed && !missing(item.components).length;
  const [shown, setShown] = useState<Shown | null>(() => (plain && !item.gap && !item.waiting ? { drawn: item, gate: null } : null));
  const [retry, again] = useReducer((n: number) => n + 1, 0);
  const now = useRef(shown); now.current = shown;

  useEffect(() => {
    let on = true; let timer: ReturnType<typeof setTimeout>;
    const show = (next: Shown) => {
      const old = now.current;
      if (old?.drawn.key === next.drawn.key && (old.gate === next.gate || !next.gate)) return;
      if (old?.gate) old.gate.closed = true;
      setShown(next);
    };
    /** Another version of a component starts afresh, so it waits until the user has stopped typing in this one. */
    const whenIdle = async (next: Drawn) => {
      const other = () => now.current && JSON.stringify(now.current.drawn.components) !== JSON.stringify(next.components);
      while (on && other() && typingIn(box.current)) await new Promise((r) => { box.current!.addEventListener('focusout', () => setTimeout(r, 0), { once: true }); });
      return on;
    };
    const run = async () => {
      if (item.gap || item.waiting) return setShown(null);
      if (Object.keys(item.components).length && !css) return undefined; // still being compiled
      const good = item.unconfirmed ? item.last : item;
      const mine = item.unconfirmed && now.current?.drawn.key === item.key;
      if (mine) return undefined; // this page is trying it
      if (good) { await loadAll(good.components); if (await whenIdle(good)) show({ drawn: good, gate: null }); }
      if (!item.unconfirmed || !on) return undefined;
      if (document.hidden) { document.addEventListener('visibilitychange', again, { once: true }); return undefined; }
      if (!await whenIdle(item)) return undefined;
      const { go } = await post('drawing', { item: name, key: item.unconfirmed });
      if (!go) { timer = setTimeout(again, 3000); return undefined; } // another page is trying it
      const gate = createGate(name, item.unconfirmed);
      try { await loadAll(item.components); } catch (e) { return gate.fail(e); }
      return show({ drawn: item, gate });
    };
    run().catch(() => { timer = setTimeout(again, 3000); });
    return () => { on = false; clearTimeout(timer); };
  }, [item.key, item.unconfirmed, item.gap, item.waiting, css, retry]);

  useEffect(() => { void shown?.gate?.drawn(); }, [shown]);
  const body = useMemo(() => shown && <Versions.Provider value={shown.drawn.components}><Gate.Provider value={shown.gate ?? lateGate(name)}>
    <Draw kind={shown.drawn.kind} version={shown.drawn.version} data={shown.drawn.data} title={shown.drawn.title} /></Gate.Provider></Versions.Provider>, [shown]);
  return <div ref={box}>{item.gap ? <NotReady /> : item.waiting ? <p className="text-sm text-muted-foreground">Waiting for a file to be written.</p> : body ?? <Loading />}</div>;
}, (a, b) => a.name === b.name && a.css === b.css && a.item.key === b.item.key && a.item.unconfirmed === b.item.unconfirmed && a.item.gap === b.item.gap && a.item.waiting === b.item.waiting);

/** For what is known to work: nothing waits, and what goes wrong after all is only reported. */
const lateGate = (item: string): GateApi => ({
  wait: () => ({ go: async () => {}, done() {} }),
  fail(error) { void report('note', { item, ...messageOf(error) }); },
  note(message) { void report('note', { item, message }); },
});
