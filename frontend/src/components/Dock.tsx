// Puts content in the row above or below the part of a surface that scrolls, or in the layer over all of it (pages/Surface.tsx).
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OnScreen } from '@/runtime/host';
import { useSurface } from '@/state/page';

export type Edge = 'top' | 'bottom' | 'over';
/** The two rows and the layer. Without them, in the workshop and in the example of an offer, docked content is drawn where it stands. */
export const Rows = createContext<Record<Edge, Element> | null>(null);
/** Where the content around is docked. */
export const Docked = createContext<Edge | null>(null);

/** What lies under the topmost content of the layer takes no input: neither the page nor content below it. `leaving` is on its way out. */
function cover(layer: Element, leaving?: Element | null) {
  const over = [...layer.children].filter((e) => e !== leaving);
  for (const e of [...layer.parentElement!.children, ...over]) if (e !== layer) (e as HTMLElement).inert = over.length > 0 && e !== over.at(-1);
}

export function Dock({ edge = 'bottom', children }: { edge?: Edge; children?: ReactNode }) {
  const row = useContext(Rows)?.[edge]; const name = useContext(OnScreen)?.name ?? '';
  const title = useSurface((s) => s.items[name]?.title);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (edge !== 'over' || !row) return undefined;
    const own = box.current; cover(row);
    return () => cover(row, own);
  }, [edge, row]);
  if (!row) return <>{children}</>;
  // The place is outside of the item, so the content names it again for Point.
  return createPortal(<div ref={box} className="contents" data-ref={name} data-label={title ?? name}><Docked.Provider value={edge}>{children}</Docked.Provider></div>, row);
}
