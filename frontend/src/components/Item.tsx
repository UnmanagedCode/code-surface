// Draws one item as it is now. Its wrapper takes no part in the layout: what a component draws stands itself in the part of
// the surface that scrolls (pages/Surface.tsx), so that `h-full` on it is the height of that part.
import { memo, useEffect, useMemo, useReducer } from 'react';
import { Address, Draw, isFramed, Loading, OnScreen, Versions } from '@/runtime/host';
import { loadAll, missing } from '@/state/assets';
import { useFinished } from '@/state/entries';
import { useSurface, type ItemState } from '@/state/page';
import { Card } from './Card';

/** `onDrawn` is called once its components are there. */
export const ItemView = memo(function ItemView({ name, item, css, onDrawn }: { name: string; item: ItemState; css: boolean; onDrawn?: () => void }) {
  const [tries, again] = useReducer((n: number) => n + 1, 0);
  const ready = !missing(item.components).length; const finished = useFinished();
  useEffect(() => {
    if (ready || !css) return undefined; // without a sheet they are still being compiled
    let timer: ReturnType<typeof setTimeout>; let on = true;
    loadAll(item.components).then(() => { if (on) again(); }, () => { if (on) timer = setTimeout(again, 3000); });
    return () => { on = false; clearTimeout(timer); };
  }, [item.components, ready, css, tries]);
  useEffect(() => { if (ready) onDrawn?.(); }, [ready]);
  const surface = useSurface((s) => s.name);
  const context = useMemo(() => ({ surface, name, keys: item.keys, entries: item.entries }), [surface, name, item]);
  if (item.waiting) return <p className="stand-in text-sm text-muted-foreground">{finished && item.absent ? 'The file for this is no longer there.' : 'Waiting for a file to be written.'}</p>;
  if (!ready) return <Loading />;
  return <OnScreen.Provider value={context}><Versions.Provider value={item.components}><Draw kind={item.kind} data={item.data} title={item.title} /></Versions.Provider></OnScreen.Provider>;
});

export const Item = memo(function Item({ name }: { name: string }) {
  const item = useSurface((s) => s.items[name]);
  const css = useSurface((s) => !!s.css);
  if (!item) return null;
  const view = <ItemView name={name} item={item} css={css} />;
  return <Address.Provider value={name}>{isFramed(item.kind) ? <Card title={item.title} className={`item kind-${item.kind}`}>{view}</Card>
    : <div className="item contents" data-ref={name} data-label={item.title ?? name}>{view}</div>}</Address.Provider>;
});
