// Draws components by name: built-in ones, and agent-made ones in the version that the item being drawn asks for.
// The page and the workshop's child process both use this file, so what one draws the other does.
import { Component, createContext, Suspense, useContext, type ComponentType, type ReactNode } from 'react';
import { componentOf, kindOf } from '../../../shared/names.js';
import { strayField, type Fields } from './fields';

export type Module = {
  default: ComponentType<any>;
  about?: { description: string; example: any };
  version?: number;
  /** Every field the data may have. The workshop refuses others, so that nothing sent goes missing unseen. */
  fields?: Fields;
  /** Something in the data that is not shown, though the rest is. */
  unshown?: (data: any) => string | null;
  check?: (data: any) => string | null | undefined;
  upgrade?: (data: any, from: number) => any;
};
export type Spec = { kind: string; version?: number; data?: any; title?: string };

/** The address of the element being drawn, such as "options" or "options/sqlite". */
export const Address = createContext('');
/** Component name → version hash, for the item being drawn. */
export const Versions = createContext<Record<string, string>>({});
/** The item around a component as it is on screen. `current`: this is the version that is open now. */
export const OnScreen = createContext<{ name: string; drawn: Spec & { components: Record<string, string> }; current: boolean } | null>(null);
/** What the item being drawn can tell the page that draws it. */
export type GateApi = {
  /** Drawing goes on once something has been downloaded. Await `go` before using it, and call `done` when it is drawn. */
  wait(): { go(): Promise<void>; done(): void };
  /** The item cannot be drawn. */
  fail(error: unknown): void;
  /** Something is wrong that leaves the item standing. */
  note(message: string): void;
};
export const Gate = createContext<GateApi | null>(null);
/** In the workshop, nested parts are queued here and drawn one by one, so each problem has its own address. */
export const Queue = createContext<((spec: Spec, address: string) => void) | null>(null);

const builtIn = new Map<string, Module>();
const made = new Map<string, Module>();
export const register = (modules: Record<string, Module>) => { for (const [name, m] of Object.entries(modules)) builtIn.set(name, m); };
export const provide = (name: string, hash: string, m: Module) => { made.set(`${name}.${hash}`, m); };
export const isLoaded = (name: string, hash: string) => made.has(`${name}.${hash}`);
const moduleOf = (name: string, versions: Record<string, string>) => (versions[name] ? made.get(`${name}.${versions[name]}`) : builtIn.get(name));

/** The component and data for a spec, or what is wrong with it. */
export function prepare({ kind, version = 1, data = {} }: Spec, versions: Record<string, string>, strict = false): { View: ComponentType<any>; data: any; note?: string | null } | { problem: string } {
  const m = typeof kind === 'string' && kindOf(componentOf(kind)) === kind.replace(/-(?=\d)/g, '') ? moduleOf(componentOf(kind), versions) : undefined;
  if (!m) return { problem: `There is no component called "${kind}".` };
  if (typeof m.default !== 'function' && typeof m.default !== 'object') return { problem: `"${kind}" has no component as its default export.` };
  const supported = m.version ?? 1;
  if (version > supported) return { problem: `This is version ${version} of "${kind}"; version ${supported} is the newest known here.` };
  const now = version < supported && m.upgrade ? m.upgrade(data, version) : data;
  const shipped = strict && !versions[componentOf(kind)];
  const problem = m.check?.(now) ?? (shipped && m.fields ? strayField(now, m.fields) : null);
  return problem ? { problem: String(problem) } : { View: m.default, data: now, note: shipped ? m.unshown?.(now) : null };
}

export const NotReady = () => <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">This part is not ready yet. The conductor has been told.</p>;
export const Loading = () => <p className="text-sm text-muted-foreground">Loading…</p>;

class Boundary extends Component<{ data: unknown; gate: GateApi | null; children: ReactNode }, { failed: boolean; data: unknown }> {
  state = { failed: false, data: this.props.data };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(p: { data: unknown }, s: { data: unknown }) { return p.data === s.data ? null : { failed: false, data: p.data }; }
  componentDidCatch(error: unknown) { if (this.props.gate) this.props.gate.fail(error); else console.error(error); }
  render() { return this.state.failed ? <NotReady /> : this.props.children; }
}
/** Reports like any other failure, through the boundary around it. */
function Refused({ problem }: { problem: string }): ReactNode { throw new Error(problem); }

/** Draws one `{kind, data}` with the component of that kind. */
export function Draw({ kind, version, data, title }: Spec) {
  const address = useContext(Address); const versions = useContext(Versions); const gate = useContext(Gate); const queue = useContext(Queue);
  if (queue) { queue({ kind, version, data, title }, address); return null; }
  let found: ReturnType<typeof prepare>;
  try { found = prepare({ kind, version, data }, versions); } catch (e) { found = { problem: e instanceof Error ? e.message : String(e) }; }
  return <Boundary data={data} gate={gate}>
    {'problem' in found ? <Refused problem={found.problem} /> : <Suspense fallback={<Loading />}><found.View data={found.data} title={title} /></Suspense>}
  </Boundary>;
}

const stands = new Map<string, ComponentType<any>>();
/** What importing another component gives: a stand-in that draws the version of it that the current item asks for. */
export function live(name: string) {
  let C = stands.get(name);
  if (!C) {
    C = function Live(props: object) {
      const m = moduleOf(name, useContext(Versions));
      if (!m) throw new Error(`There is no component named ${name}.`);
      return <m.default {...props} />;
    };
    stands.set(name, C);
  }
  return C;
}
