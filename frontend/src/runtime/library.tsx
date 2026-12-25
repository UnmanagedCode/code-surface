// Loads a JavaScript library from the web for one component. A download that fails shows in that component and nowhere else.
import { useContext, useEffect, useReducer, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Gate } from '@/runtime/host';
import { released } from '@/state/press';

type Options = { global?: string; styles?: string | string[] };
type Entry = { state: 'loading' | 'ready' | 'failed'; lib?: any; done: Promise<void> };
const entries = new Map<string, Entry>();
const sheets = new Map<string, Promise<void>>();

const element = (make: () => HTMLElement) => new Promise<void>((resolve, reject) => {
  const el = make();
  el.onload = () => resolve();
  el.onerror = () => { el.remove(); reject(new Error('it could not be downloaded')); };
  document.head.append(el);
});
function sheet(href: string) {
  let p = sheets.get(href);
  if (!p) { p = element(() => Object.assign(document.createElement('link'), { rel: 'stylesheet', href })); sheets.set(href, p); p.catch(() => sheets.delete(href)); }
  return p;
}
function start(key: string, url: string, { global, styles }: Options, attempt: number) {
  const e: Entry = { state: 'loading', done: Promise.resolve() };
  const script = async () => {
    // A browser may remember a failed module; a fragment makes the next attempt a new one.
    if (!global) return import(/* @vite-ignore */ attempt ? `${url}#${attempt}` : url);
    await element(() => Object.assign(document.createElement('script'), { src: url }));
    const lib = (window as any)[global];
    if (lib === undefined) throw new Error(`it does not define "${global}"`);
    return lib;
  };
  e.done = Promise.all([script(), ...[styles ?? []].flat().map(sheet)]).then(([lib]) => { e.lib = lib; e.state = 'ready'; }, (err) => { e.state = 'failed'; throw err; });
  e.done.catch(() => {});
  entries.set(key, e);
  return e;
}

/**
 * `{lib, status}`. `lib` is null until the library is there: the module's exports, or `window[global]` for a script that
 * sets one. `status` is what to show meanwhile, and says so when the download failed; it is null once `lib` is there.
 */
export function useLibrary<T = any>(url: string, options: Options = {}): { lib: T | null; status: ReactNode } {
  const gate = useContext(Gate);
  const key = JSON.stringify([url, options.global, options.styles]);
  const [attempt, again] = useReducer((n: number) => n + 1, 0);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let on = true;
    let e = entries.get(key);
    if (e?.state === 'ready') return undefined;
    if (!e || e.state === 'failed') { e = start(key, url, options, attempt); draw(); }
    const wait = gate?.wait();
    const arrived = async () => { await released(); await wait?.go(); if (on) draw(); wait?.done(); };
    e.done.then(arrived, (err) => {
      gate?.note(`${url} could not be loaded: ${err instanceof Error ? err.message : err}`);
      return arrived(); // without the library it is still a drawing that works
    });
    return () => { on = false; };
  }, [key, attempt]);
  const e = entries.get(key);
  if (e?.state === 'ready') return { lib: e.lib, status: null };
  const failed = e?.state === 'failed';
  return {
    lib: null,
    status: failed
      ? <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">Something this part needs could not be downloaded.<Button type="button" variant="outline" size="sm" onClick={again}>Try again</Button></div>
      : <p role="status" className="text-sm text-muted-foreground">Loading…</p>,
  };
}
