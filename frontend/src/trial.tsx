// The workshop's side of the runtime: draws one item, part by part, and says what is wrong with it.
import { renderToString } from 'react-dom/server.browser';
import * as builtIns from '@/components/index';
import { Address, prepare, provide, Queue, register, Versions, type Module, type Spec } from '@/runtime/host';

import type { Fields } from '@/runtime/fields';

export { badFields } from '@/runtime/fields';
register(builtIns as Record<string, Module>);
export { provide };
/** Component name → its description and example. */
export const abouts = Object.fromEntries(Object.entries(builtIns as Record<string, Module>).map(([n, m]) => [n, m.about]));

/** `takes`: the fields of the kind, where the data has others. */
export type Problem = { at: string; message: string; stack?: string; takes?: Fields };
const SUSPENDED = /suspended while (responding to synchronous input|rendering)/;

/** Draws the spec and every part inside it. `starting` is awaited before each, so that a hang can be told to its address. */
export async function draw(spec: Spec, address: string, versions: Record<string, string>, starting: (address: string) => Promise<void>, skip: string[] = [], lenient = false): Promise<Problem[]> {
  const problems: Problem[] = [];
  const queue: [Spec, string][] = [[spec, address]];
  while (queue.length) {
    const [next, at] = queue.shift()!;
    if (skip.includes(at)) continue;
    await starting(at);
    try {
      const found = prepare(next, versions, !lenient);
      if ('problem' in found) { problems.push({ at, message: found.problem, ...(found.takes ? { takes: found.takes } : {}) }); continue; }
      renderToString(<Address.Provider value={at}><Versions.Provider value={versions}><Queue.Provider value={(s, a) => queue.push([s, a])}>
        <found.View data={found.data} title={next.title} /></Queue.Provider></Versions.Provider></Address.Provider>);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (!SUSPENDED.test(err.message)) problems.push({ at, message: err.message, stack: err.stack });
    }
  }
  return problems;
}
