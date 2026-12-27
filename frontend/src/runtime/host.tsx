// Draws components by name: built-in ones, and agent-made ones in the version that the item being drawn asks for.
// The page and the workshop's child process both use this file, so what one draws the other does.
import { Component, createContext, Suspense, useContext, useMemo, type ComponentType, type ContextType, type ReactNode } from 'react';
import { askedBy, componentOf, noComponent } from '../../../shared/names.js';
import { post } from '@/state/api';
import { strayFields, type Fields } from './fields';

export type Module = {
  /** What draws the kind. A file that only gives its components to others has none. */
  default?: ComponentType<any>;
  about?: { description: string; example: any };
  /** Every field the data may have. The workshop refuses others, so that nothing sent goes missing unseen. */
  fields?: Fields;
  check?: (data: any) => string | null | undefined;
  /** A built-in kind that is drawn without a card around it. */
  bare?: boolean;
};
/** The components that come with the plugin as files (`build.ts`). */
declare const __SHIPPED__: string[];
export type Spec = { kind: string; data?: any; title?: string };

/** The address of the element being drawn, such as "options" or "options/sqlite". */
export const Address = createContext('');
/** The nearest entry of `parts`, which has its frame already: a title, if it gives one, and a comment button. A `Card` that would only repeat it draws none. */
export const Framed = createContext<{ ref: string; title?: string } | null>(null);
/** Whether what is drawn here has its ready-made marks: the nearest `Card` or `Part` around it says so. With none around, a `Card` or `Part` that an agent
 *  writes has them, and nothing else: not a text, nor a built-in kind. */
export const Marked = createContext<boolean | undefined>(undefined);
export const useMarked = () => useContext(Marked) === true;
/** Around a built-in kind: what it is made of does not ask for marks itself. */
function BuiltIn({ children }: { children: ReactNode }) { return <Marked.Provider value={useMarked()}>{children}</Marked.Provider>; }
/** Component name → version hash, for the item being drawn. */
export const Versions = createContext<Record<string, string>>({});
/** The item around a component, in the version that is on screen: its surface, name and content keys. */
export const OnScreen = createContext<{ surface: string; name: string; keys: Record<string, string>; entries: Record<string, string> } | null>(null);
/** In the workshop, nested parts are queued here and drawn one by one, so each problem has its own address. */
export const Queue = createContext<((spec: Spec, address: string) => void) | null>(null);

const builtIn = new Map<string, Module>();
const made = new Map<string, Module>();
export const register = (modules: Record<string, Module>) => { for (const [name, m] of Object.entries(modules)) builtIn.set(name, m); };
export const provide = (name: string, hash: string, m: Module) => { made.set(`${name}.${hash}`, m); };
export const isLoaded = (name: string, hash: string) => made.has(`${name}.${hash}`);
const moduleOf = (name: string, versions: Record<string, string>) => (versions[name] ? made.get(`${name}.${versions[name]}`) : builtIn.get(name));

/** Whether the page puts a card around an item: only around built-in kinds, and what will be one once its file is there. */
export const isFramed = (kind?: string) => { const m = kind && builtIn.get(componentOf(kind)); return m ? !m.bare : !kind; };

/** Whether it is a built-in kind that is drawn without a card. */
export const isBare = (kind?: string) => !!kind && !!builtIn.get(componentOf(kind))?.bare;

/** The component and data for a spec, or what is wrong with it. `strict`: a field that the kind does not list in its `fields` is wrong too, and then `takes` gives those fields. */
export function prepare({ kind, data = {} }: Spec, versions: Record<string, string>, strict = false): { View: ComponentType<any>; data: any } | { problem: string; takes?: Fields } {
  const name = askedBy(kind);
  const m = name ? moduleOf(name, versions) : undefined;
  if (!m) return { problem: `${noComponent(kind)}${name && __SHIPPED__.includes(name) ? ` If you Draw it with a computed kind, import it: import '@surface/components/${name}';` : ''}` };
  if (typeof m.default !== 'function' && typeof m.default !== 'object') return { problem: `"${kind}" has no component as its default export, so it draws nothing by itself. Import the parts it exports from '@surface/components/${componentOf(kind)}' in a component of your own.` };
  const problem = m.check?.(data);
  if (problem) return { problem: String(problem) };
  const stray = strict && m.fields ? strayFields(data, m.fields).join(' ') : '';
  return stray ? { problem: stray, takes: m.fields } : { View: m.default, data };
}

const Broken = () => <p role="note" className="stand-in rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">This part doesn't work right now. The conductor has been told.</p>;
export const Loading = () => <p className="stand-in text-sm text-muted-foreground">Loading…</p>;

/** Tells the conductor, as `Broken` says: while the plugin cannot be reached, it is tried again. */
async function report(what: { surface: string; at: string; key: string; message: string; stack?: string }) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 30_000)) {
    try { await post('failed', what); return; } catch (e: any) { if (['NO_SURFACE', 'INVALID', 'ERROR'].includes(e.code)) return; }
    await new Promise((r) => setTimeout(r, wait));
  }
}
/** A part that fails is replaced by a notice, until its data or component changes; the conductor hears of it. */
class Boundary extends Component<{ of: unknown; at: string; children: ReactNode }, { failed: boolean; of: unknown }> {
  static contextType = OnScreen;
  declare context: ContextType<typeof OnScreen>;
  state = { failed: false, of: this.props.of };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(p: { of: unknown }, s: { of: unknown }) { return p.of === s.of ? null : { failed: false, of: p.of }; }
  componentDidCatch(error: unknown) {
    const e = error instanceof Error ? error : new Error(String(error));
    if (this.context) void report({ surface: this.context.surface, at: this.props.at, key: this.context.keys[this.context.name], message: e.message, stack: e.stack });
  }
  render() { return this.state.failed ? <Broken /> : this.props.children; }
}
/** Reports like any other failure, through the boundary around it. */
function Refused({ problem }: { problem: string }): ReactNode { throw new Error(problem); }

/** Draws one `{kind, data}` with the component of that kind. */
export function Draw({ kind, data, title }: Spec) {
  const address = useContext(Address); const versions = useContext(Versions); const queue = useContext(Queue); const on = useContext(OnScreen);
  if (queue) { queue({ kind, data, title }, address); return null; }
  // Kept while the data is the same, so that an effect that depends on it runs once.
  const found = useMemo<ReturnType<typeof prepare>>(() => { try { return prepare({ kind, data }, versions); } catch (e) { return { problem: e instanceof Error ? e.message : String(e) }; } }, [kind, data, versions]);
  const view = 'problem' in found ? <Refused problem={found.problem} /> : <Suspense fallback={<Loading />}><found.View data={found.data} title={title} /></Suspense>;
  return <Boundary of={found} at={address || on?.name || ''}>{versions[componentOf(kind)] ? view : <BuiltIn>{view}</BuiltIn>}</Boundary>;
}

const stands = new Map<string, ComponentType<any>>();
/** What importing a component of another file gives: a stand-in that draws the version of it that the current item asks for. */
export function live(name: string, part: string) {
  const key = `${name}.${part}`;
  let C = stands.get(key);
  if (!C) {
    C = function Live(props: object) {
      const versions = useContext(Versions); const m = moduleOf(name, versions);
      if (!m) throw new Error(`There is no component named ${name}.`);
      const View = (m as any)[part];
      if (!View) throw new Error(`The component ${name} has no ${part === 'default' ? 'default export' : `export named "${part}"`}.`);
      return versions[name] ? <View {...props} /> : <BuiltIn><View {...props} /></BuiltIn>;
    };
    stands.set(key, C);
  }
  return C;
}
