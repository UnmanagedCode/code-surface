// Draws one item in the version it is in now.
import { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Draw, Loading, OnScreen, Versions } from '@/runtime/host';
import { loadAll, missing } from '@/state/assets';
import type { ItemState } from '@/state/page';

const TEXT_FIELD = 'textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])';
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

/** `titled`: draw the title too, so that it always belongs to the content below it. `onShown` is called with the key of what is on screen. */
export const ItemView = memo(function ItemView({ name, item, css, titled, onShown }: { name: string; item: ItemState; css: boolean; titled?: boolean; onShown?: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<ItemState | null>(() => (missing(item.components).length ? null : item));
  const [retry, again] = useReducer((n: number) => n + 1, 0);
  const now = useRef(shown); now.current = shown;
  useEffect(() => {
    if (Object.keys(item.components).length && !css) return undefined; // still being compiled
    let on = true; let timer: ReturnType<typeof setTimeout>;
    /** Another version of a component starts afresh, so it waits until the user has stopped typing in this one. */
    const show = () => {
      if (!on) return;
      const field = document.activeElement;
      if (now.current && !same(now.current.components, item.components) && field?.matches(TEXT_FIELD) && box.current?.contains(field)) field.addEventListener('focusout', () => setTimeout(show, 0), { once: true });
      else setShown(item);
    };
    loadAll(item.components).then(show, () => { timer = setTimeout(again, 3000); });
    return () => { on = false; clearTimeout(timer); };
  }, [item.keys[name], css, retry]);
  useEffect(() => { if (shown) onShown?.(shown.keys[name]); }, [shown]);
  const context = useMemo(() => shown && { name, keys: shown.keys }, [name, shown]);
  const title = titled && (shown ?? item).title;
  return <div ref={box}>{title && <h2 className="mb-2.5 text-lg font-semibold">{title}</h2>}
    {item.waiting ? <p className="text-sm text-muted-foreground">Waiting for a file to be written.</p> : !shown ? <Loading />
      : <OnScreen.Provider value={context}><Versions.Provider value={shown.components}><Draw kind={shown.kind} data={shown.data} title={shown.title} /></Versions.Provider></OnScreen.Provider>}
    {shown && !same(shown.components, item.components) && <Newer key={item.keys[name]} />}</div>;
});

/** Says that what is on screen is not the newest, unless that is over in a moment. */
function Newer() {
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 1000); return () => clearTimeout(t); }, []);
  return late && <p role="status" className="mt-3 text-sm text-muted-foreground">There is a newer version of this. It appears when you have finished typing here, or in a moment.</p>;
}
