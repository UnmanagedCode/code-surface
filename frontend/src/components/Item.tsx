// Draws one item in the version it is in now, and tries out a version that no page has drawn yet.
import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Draw, Gate, Loading, NotReady, OnScreen, Versions } from '@/runtime/host';
import { post } from '@/state/api';
import { loadAll, missing } from '@/state/assets';
import * as drafts from '@/state/drafts';
import { createGate, lateGate, type Trial } from '@/state/gate';
import { usePending } from '@/state/hooks';
import { onScreen, type Drawn, type ItemState } from '@/state/page';
import { isPressed, released } from '@/state/press';
import { seenAt } from '../../../shared/seen.js';
import { Warn } from './Tag';

const TEXT_FIELD = 'textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])';
const typingIn = (box: HTMLElement | null) => !!box && !!document.activeElement?.matches(TEXT_FIELD) && box.contains(document.activeElement);

type Shown = { drawn: Drawn; gate: Trial | null };
/** `titled`: draw the title too, so that it always belongs to the content below it. */
export const ItemView = memo(function ItemView({ name, item, css, titled }: { name: string; item: ItemState; css: boolean; titled?: boolean }) {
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
      old?.gate?.close();
      flushSync(() => setShown(next)); // at once, or a press could begin before it is on screen
    };
    /** Another version of a component starts afresh, so it waits until the user has stopped typing in this one. */
    const typing = (next: Drawn) => !!now.current && JSON.stringify(now.current.drawn.components) !== JSON.stringify(next.components) && typingIn(box.current);
    const whenIdle = async (next: Drawn) => {
      for (;;) {
        await released();
        if (!on || !typing(next)) return on;
        await new Promise((r) => { box.current!.addEventListener('focusout', () => setTimeout(r, 0), { once: true }); });
      }
    };
    const run = async () => {
      if (item.gap || item.waiting) return setShown(null);
      if (Object.keys(item.components).length && !css) return undefined; // still being compiled
      const good = item.unconfirmed ? item.last : item;
      if (item.unconfirmed && now.current?.drawn.key === item.key) return undefined; // this page is trying it
      if (good) { await loadAll(good.components); if (await whenIdle(good)) show({ drawn: good, gate: null }); }
      if (!item.unconfirmed || !on || !await whenIdle(item)) return undefined;
      const gate = createGate(name, item.unconfirmed, item);
      if (!await gate.start(true)) { timer = setTimeout(again, 3000); return undefined; } // another page is trying it
      try { await loadAll(item.components); } catch (e) { return gate.fail(e); }
      while (on && (isPressed() || typing(item))) { gate.pause(); if (await whenIdle(item)) await gate.start(); }
      return on ? show({ drawn: item, gate }) : gate.close();
    };
    run().catch(() => { timer = setTimeout(again, 3000); });
    return () => { on = false; clearTimeout(timer); };
  }, [item.key, item.unconfirmed, item.gap, item.waiting, css, retry]);

  useEffect(() => { void shown?.gate?.drawn(); }, [shown]);
  useLayoutEffect(() => {
    if (!shown) return undefined;
    onScreen.set(name, shown.drawn.key);
    return () => { onScreen.delete(name); };
  }, [name, shown]);
  const body = useMemo(() => shown && <Versions.Provider value={shown.drawn.components}><Gate.Provider value={shown.gate ?? lateGate(name)}>
    <Draw kind={shown.drawn.kind} version={shown.drawn.version} data={shown.drawn.data} title={shown.drawn.title} /></Gate.Provider></Versions.Provider>, [shown]);
  const current = shown?.drawn.key === item.key;
  const on = useMemo(() => shown && { name, drawn: shown.drawn, current }, [name, shown, current]);
  const title = titled && (shown ? shown.drawn : item).title;
  return <div ref={box}>{title && <h2 className="mb-2.5 text-lg font-semibold">{title}</h2>}
    {item.gap ? <NotReady /> : item.waiting ? <p className="text-sm text-muted-foreground">Waiting for a file to be written.</p> : shown ? <OnScreen.Provider value={on}>{body}</OnScreen.Provider> : <Loading />}
    {shown && <Changed name={name} drawn={shown.drawn} />}
    {shown && !current && <Newer key={item.key} />}</div>;
}, (a, b) => a.name === b.name && a.css === b.css && a.titled === b.titled && a.item.key === b.item.key && a.item.unconfirmed === b.item.unconfirmed && a.item.gap === b.item.gap && a.item.waiting === b.item.waiting);

/** Says that what is on screen is not the newest, unless that is over in a moment. */
function Newer() {
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 1000); return () => clearTimeout(t); }, []);
  return late && <p role="status" className="mt-3 text-sm text-muted-foreground">There is a newer version of this. It appears when you have finished typing here, or in a moment.</p>;
}
/** What was ticked or filled in on another version: the server refuses it until the user has looked at it again. */
function Changed({ name, drawn }: { name: string; drawn: Drawn }) {
  const p = usePending();
  const stale = (['ticks', 'fields'] as const).flatMap((section) => p[section].filter((d) => d.item === name && !d.typed).map((d) => ({ section, key: d.key, seen: seenAt(drawn, name, d.ref ?? d.key, d.ids), was: d.seen, label: d.rows ? d.rows.join(', ') : `${d.label}: ${d.value}` }))).filter((d) => d.seen !== d.was);
  if (!stale.length) return null;
  const keep = () => { for (const d of stale) drafts.set(d.section, d.key, { ...drafts.get(d.section, d.key), seen: d.seen }); };
  return <div role="status"><Warn>This changed after you filled it in ({stale.map((d) => d.label).join('; ')}). Check it before you send it. <Button type="button" variant="outline" size="sm" onClick={keep}>Still right</Button></Warn></div>;
}
