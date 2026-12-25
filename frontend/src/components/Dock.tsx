// Puts content in the row above or below the part of a surface that scrolls (pages/Surface.tsx).
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OnScreen } from '@/runtime/host';
import { useSurface } from '@/state/page';

/** The two rows. Without them, in the workshop and in the example of an offer, docked content is drawn where it stands. */
export const Rows = createContext<{ top: Element; bottom: Element } | null>(null);
export const Docked = createContext(false);

export function Dock({ edge = 'bottom', children }: { edge?: 'top' | 'bottom'; children?: ReactNode }) {
  const row = useContext(Rows)?.[edge]; const name = useContext(OnScreen)?.name ?? '';
  const title = useSurface((s) => s.items[name]?.title);
  if (!row) return <>{children}</>;
  // The row is outside of the item, so the content names it again for Point.
  return createPortal(<div className="contents" data-ref={name} data-label={title ?? name}><Docked.Provider value>{children}</Docked.Provider></div>, row);
}
