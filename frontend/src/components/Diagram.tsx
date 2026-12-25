import { Maximize2 } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { Button } from '@surface/ui';
import { Gate, Loading, NotReady } from '@/runtime/host';
import { frame } from '@/state/gate';
import { released } from '@/state/press';
export const about = { description: 'A diagram from mermaid source.', example: { mermaid: 'graph LR; App-->Store; Store-->Disk', caption: 'Data flow' } };
export const fields = { mermaid: 'text', caption: 'text' };
export const check = (d: any) => (typeof d.mermaid === 'string' && d.mermaid.trim() ? null : '"mermaid" must hold the diagram source.');
/** A diagram that is wider than its card shrinks no further than this, so its text stays readable, and scrolls. */
const LEAST = 0.85;
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
let n = 0;
let queue: Promise<void> = Promise.resolve();
const isDark = () => document.documentElement.classList.contains('dark');
type Picture = { svg: string; width: number };
const Svg = ({ p, width }: { p: Picture; width: string }) => <div className="mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:w-full [&>svg]:max-w-none!" style={{ width }} dangerouslySetInnerHTML={{ __html: p.svg }} />;
export default function Diagram({ data }: { data: any }) {
  const gate = useContext(Gate);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [failed, setFailed] = useState(false);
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
    const wait = gate?.wait();
    // One at a time: mermaid's configuration is global.
    queue = queue.then(async () => {
      const id = `mermaid-${++n}`;
      try {
        const { default: mermaid } = await import('mermaid');
        await wait?.go();
        await frame(); // it measures text, which has no size in a folded page
        if (!on) return;
        mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'neutral', suppressErrorRendering: true });
        const { svg } = await mermaid.render(id, data.mermaid);
        await released();
        if (on) { setPicture({ svg, width: Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1]) || 600 }); setFailed(false); }
        wait?.done();
      } catch (e) { document.getElementById(`d${id}`)?.remove(); if (on) { setFailed(true); gate?.fail(e); } }
    });
    return () => { on = false; };
  }, [data.mermaid, dark]);
  return <div>{failed ? <NotReady /> : !picture ? <Loading /> : <>
    <div className="diagram overflow-x-auto" tabIndex={0} role="group" aria-label={data.caption ?? 'Diagram'}><Svg p={picture} width={`clamp(${picture.width * LEAST}px, 100%, ${picture.width}px)`} /></div>
    <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => setLarge(true)}><Maximize2 aria-hidden />Enlarge</Button></>}
    {data.caption && <p className="mt-1 text-sm text-muted-foreground">{data.caption}</p>}
    {large && picture && <Large p={picture} name={data.caption ?? 'Diagram'} close={() => setLarge(false)} />}</div>;
}
function Large({ p, name, close }: { p: Picture; name: string; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(ZOOMS.indexOf(1.5));
  useEffect(() => { box.current!.showModal(); }, []);
  return <dialog ref={box} onClose={close} data-ui aria-label={name} className="m-0 h-dvh max-h-none w-screen max-w-none bg-background text-foreground open:flex open:flex-col">
    <header className="flex items-center gap-2 border-b px-3 py-1.5"><strong className="min-w-0 flex-1 truncate text-sm">{name}</strong>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Smaller" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>−</Button>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Larger" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>+</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => box.current!.close()}>Close</Button></header>
    <div className="min-h-0 flex-1 overflow-auto p-4" tabIndex={0}><Svg p={p} width={`${p.width * ZOOMS[zoom]}px`} /></div></dialog>;
}
