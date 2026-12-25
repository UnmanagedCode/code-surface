// The page's stylesheet and the compiled components it draws.
import * as host from '@/runtime/host';
import { post } from '@/state/api';

let css = 'styles.css';
/** Loads the new sheet beside the old one and only then drops the old one, so nothing is ever unstyled. */
export async function useSheet(surface: string, next: string | null) {
  const href = next ? `c/${next}` : 'styles.css';
  if (href === css) return;
  const old = document.querySelectorAll('link[data-surface]');
  const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
  link.dataset.surface = '';
  const ok = await new Promise((r) => { link.onload = () => r(true); link.onerror = () => r(false); old[old.length - 1].after(link); });
  if (!ok) { link.remove(); void post('note', { surface, message: `The stylesheet ${href} could not be loaded, so the page keeps the one before it.` }).catch(() => {}); return; }
  css = href;
  old.forEach((l) => l.remove());
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function load(name: string, hash: string) {
  for (let n = 0; ; n++) {
    // The browser remembers a module that failed to load; another address makes it try again.
    try { return host.provide(name, hash, await import(/* @vite-ignore */ new URL(`c/${name}.${hash}.js${n ? `?${n}` : ''}`, document.baseURI).href)); } catch (e: any) {
      // It came, but its own code failed: it fails in its place on the page, like any other error in a component.
      const fail = () => { throw e; };
      if (!/import/i.test(e.message)) return host.provide(name, hash, new Proxy({}, { get: (_, part) => (/^(default|[A-Z])/.test(String(part)) ? fail : undefined) }));
      if (n >= 3) throw e;
      await wait(300 * 2 ** n);
    }
  }
}
export const missing = (components: Record<string, string>) => Object.entries(components).filter(([n, h]) => !host.isLoaded(n, h));
export const loadAll = (components: Record<string, string>) => Promise.all(missing(components).map(([n, h]) => load(n, h)));
