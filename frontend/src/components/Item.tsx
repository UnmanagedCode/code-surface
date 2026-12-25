// Draws one item as it is now.
import { memo, useEffect, useMemo, useReducer } from 'react';
import { Draw, Loading, OnScreen, Versions } from '@/runtime/host';
import { loadAll, missing } from '@/state/assets';
import { useFinished } from '@/state/entries';
import type { ItemState } from '@/state/page';

/** `titled`: draw the title too. `onDrawn` is called once its components are there. */
export const ItemView = memo(function ItemView({ name, item, css, titled, onDrawn }: { name: string; item: ItemState; css: boolean; titled?: boolean; onDrawn?: () => void }) {
  const [tries, again] = useReducer((n: number) => n + 1, 0);
  const ready = !missing(item.components).length; const finished = useFinished();
  useEffect(() => {
    if (ready || !css) return undefined; // without a sheet they are still being compiled
    let timer: ReturnType<typeof setTimeout>; let on = true;
    loadAll(item.components).then(() => { if (on) again(); }, () => { if (on) timer = setTimeout(again, 3000); });
    return () => { on = false; clearTimeout(timer); };
  }, [item.components, ready, css, tries]);
  useEffect(() => { if (ready) onDrawn?.(); }, [ready]);
  const context = useMemo(() => ({ name, keys: item.keys }), [name, item]);
  return <div>{titled && item.title && <h2 className="mb-2.5 text-lg font-semibold">{item.title}</h2>}
    {item.waiting ? <p className="text-sm text-muted-foreground">{finished && item.absent ? 'The file for this is no longer there.' : 'Waiting for a file to be written.'}</p> : !ready ? <Loading />
      : <OnScreen.Provider value={context}><Versions.Provider value={item.components}><Draw kind={item.kind} data={item.data} title={item.title} /></Versions.Provider></OnScreen.Provider>}</div>;
});
