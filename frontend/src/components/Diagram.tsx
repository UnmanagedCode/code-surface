import { Maximize2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loading } from '@/runtime/host';
/** Resolves when this page is being painted: a hidden tab gets no frames, and a folded frame has no width. */
async function frame() {
  do await new Promise<void>((r) => { requestAnimationFrame(() => r()); }); while (!document.body.getBoundingClientRect().width && await new Promise((r) => setTimeout(() => r(true), 200)));
}
export const about = { description: 'A diagram from mermaid source.', example: { mermaid: 'graph LR; App-->Store; Store-->Disk', caption: 'Data flow' } };
export const fields = { mermaid: 'text', caption: 'text' };
export const check = (d: any) => (typeof d.mermaid === 'string' && d.mermaid.trim() ? null : '"mermaid" must hold the diagram source.');
/** A diagram that is wider than its card shrinks no further than this, so its text stays readable, and scrolls. */
const LEAST = 0.85;
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
let n = 0;
let queue: Promise<void> = Promise.resolve();
const isDark = () => document.documentElement.classList.contains('dark');
type Picture = { svg: string; width: number; height: number };
/** The diagram with each box that has one label marked as one thing for Point. A box with several, such as a class, keeps them apart. */
function marked(svg: string) {
  const box = document.createElement('div'); box.innerHTML = svg;
  for (const g of box.querySelectorAll('g.node')) if (g.querySelectorAll('text, foreignObject').length === 1) g.setAttribute('data-whole', '');
  return box.innerHTML;
}
const Svg = ({ p, width }: { p: Picture; width: string }) => <div className="mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:w-full [&>svg]:max-w-none!" style={{ width }} dangerouslySetInnerHTML={{ __html: p.svg }} />;
export default function Diagram({ data }: { data: any }) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [large, setLarge] = useState(false);
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    setDark(isDark());
    const o = new MutationObserver(() => setDark(isDark()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (dark === null) return undefined;
    let on = true;
    // One at a time: mermaid's configuration is global.
    queue = queue.then(async () => {
      const id = `mermaid-${++n}`;
      try {
        const { default: mermaid } = await import('mermaid');
        await frame(); // it measures text, which has no size in a folded page
        if (!on) return;
        mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'neutral', suppressErrorRendering: true });
        const { svg } = await mermaid.render(id, data.mermaid);
        if (on) { const [, w, h] = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)/.exec(svg) ?? []; setPicture({ svg: marked(svg), width: Number(w) || 600, height: Number(h) || 400 }); }
      } catch (e) { document.getElementById(`d${id}`)?.remove(); if (on) setError(e); }
    });
    return () => { on = false; };
  }, [data.mermaid, dark]);
  if (error) throw error; // to the boundary around it
  return <div>{!picture ? <Loading /> : <>
    <div className="diagram overflow-x-auto" tabIndex={0} role="group" aria-label={data.caption ?? 'Diagram'}><Svg p={picture} width={`clamp(${picture.width * LEAST}px, 100%, ${picture.width}px)`} /></div>
    <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => setLarge(true)}><Maximize2 aria-hidden />Enlarge</Button></>}
    {data.caption && <p className="mt-1 text-sm text-muted-foreground">{data.caption}</p>}
    {large && picture && <Large p={picture} name={data.caption ?? 'Diagram'} close={() => setLarge(false)} />}</div>;
}
function Large({ p, name, close }: { p: Picture; name: string; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null); const area = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  /** The zoom at which all of it is on the screen. */
  const fit = () => { const a = area.current!; const css = getComputedStyle(a); return Math.min((a.clientWidth - 2 * parseFloat(css.paddingLeft)) / p.width, (a.clientHeight - 2 * parseFloat(css.paddingTop)) / p.height, ZOOMS.at(-1)!); };
  useLayoutEffect(() => { box.current!.showModal(); const all = fit(); setZoom(all >= LEAST ? all : 1.5); }, []);
  const next = ZOOMS.find((z) => z > zoom + 0.01); const before = ZOOMS.findLast((z) => z < zoom - 0.01);
  return <dialog ref={box} onClose={close} data-ui aria-label={name} className="m-0 h-dvh max-h-none w-screen max-w-none bg-background text-foreground open:flex open:flex-col">
    <header className="flex items-center gap-2 border-b px-3 py-1.5"><strong className="min-w-0 flex-1 truncate text-sm">{name}</strong>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Smaller" disabled={!before} onClick={() => setZoom(before!)}>−</Button>
      <Button type="button" variant="outline" size="sm" title="Show all of it" onClick={() => setZoom(fit())}>Fit</Button>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Larger" disabled={!next} onClick={() => setZoom(next!)}>+</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => box.current!.close()}>Close</Button></header>
    <div ref={area} className="min-h-0 flex-1 overflow-auto p-4" tabIndex={0}><Svg p={p} width={`${p.width * zoom}px`} /></div></dialog>;
}
