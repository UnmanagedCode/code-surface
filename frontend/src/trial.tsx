// The workshop's side of the runtime: draws one item, part by part, and says what is wrong with it and what of it is not shown.
import { renderToString } from 'react-dom/server.browser';
import * as builtIns from '@/components/index';
import { Address, Gate, isLoaded, prepare, provide, Queue, register, Versions, type Module, type Spec } from '@/runtime/host';

register(builtIns as Record<string, Module>);
export { isLoaded, provide };
/** Component name → its description and example. */
export const abouts = Object.fromEntries(Object.entries(builtIns as Record<string, Module>).map(([n, m]) => [n, m.about]));

export type Problem = { at: string; message: string; stack?: string };
const MOST_PARTS = 2000;
const SUSPENDED = /suspended while (responding to synchronous input|rendering)/;

/** Draws the spec and every part inside it. `starting` is awaited before each, so that a hang can be told to its address. */
export async function draw(spec: Spec, address: string, versions: Record<string, string>, starting: (address: string) => Promise<void>, skip: string[] = [], strays: 'refuse' | 'note' = 'refuse'): Promise<{ problems: Problem[]; notes: Problem[] }> {
  const problems: Problem[] = []; const notes: Problem[] = [];
  const queue: [Spec, string][] = [[spec, address]];
  for (let n = 0; queue.length; n++) {
    const [next, at] = queue.shift()!;
    if (n >= MOST_PARTS) { problems.push({ at, message: 'It holds more parts than can be drawn: a component that draws itself never ends.' }); break; }
    if (skip.includes(at)) continue;
    await starting(at);
    try {
      const found = prepare(next, versions, strays);
      if ('problem' in found) { problems.push({ at, message: found.problem }); continue; }
      if (found.note) notes.push({ at, message: found.note });
      renderToString(<Address.Provider value={at}><Versions.Provider value={versions}><Gate.Provider value={null}><Queue.Provider value={(s, a) => queue.push([s, a])}>
        <found.View data={found.data} title={next.title} /></Queue.Provider></Gate.Provider></Versions.Provider></Address.Provider>);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (!SUSPENDED.test(err.message)) problems.push({ at, message: err.message, stack: err.stack });
    }
  }
  return { problems, notes };
}
