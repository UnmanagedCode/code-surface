import { useContext, useEffect, useRef, useState } from 'react';
import { Gate, Loading, NotReady } from '@/runtime/host';
export const about = { description: 'A diagram from mermaid source.', example: { mermaid: 'graph LR; App-->Store; Store-->Disk', caption: 'Data flow' } };
export const check = (d: any) => (typeof d.mermaid === 'string' && d.mermaid.trim() ? null : '"mermaid" must hold the diagram source.');
let n = 0;
let queue: Promise<void> = Promise.resolve();
const isDark = () => document.documentElement.classList.contains('dark');
export default function Diagram({ data }: { data: any }) {
  const gate = useContext(Gate);
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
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
        if (!on) return;
        mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'neutral', suppressErrorRendering: true });
        const { svg } = await mermaid.render(id, data.mermaid);
        if (on && box.current) { box.current.innerHTML = svg; setState('ready'); }
        wait?.done();
      } catch (e) { document.getElementById(`d${id}`)?.remove(); if (on) { setState('failed'); gate?.fail(e); } }
    });
    return () => { on = false; };
  }, [data.mermaid, dark]);
  return <div>{state === 'loading' && <Loading />}{state === 'failed' && <NotReady />}
    <div className="diagram overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full" ref={box} hidden={state !== 'ready'} />
    {data.caption && <p className="mt-1 text-sm text-muted-foreground">{data.caption}</p>}</div>;
}
