// The names a surface uses, shared by the backend, the workshop and the page.
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const COMPONENT_RE = /^[A-Z][A-Za-z0-9]{0,63}$/;
export const BUILT_IN = ['Compare', 'Idea', 'Plan', 'Page', 'Text', 'Image', 'Diagram', 'Choice', 'Table', 'Comment', 'Html', 'SessionDialog'];

/** The component that draws a kind: `price-chart` is `PriceChart`. */
export const componentOf = (kind) => String(kind).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
/** The kind a component draws: `PriceChart` is `price-chart`. */
export const kindOf = (name) => String(name).replace(/(?!^)([A-Z])/g, '-$1').toLowerCase();
export const isBuiltIn = (name) => BUILT_IN.includes(name);
/** The name a new component collides with: a built-in's, or one that differs only in case. */
export const taken = (name, others) => [...BUILT_IN, ...others].find((n) => n.toLowerCase() === name.toLowerCase() && (n !== name || isBuiltIn(n))) ?? null;
/** Components a source uses: those it imports, and those whose kind it names. */
export function usesOf(source) {
  const imports = [...source.matchAll(/@surface\/components\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
  const kinds = [...source.matchAll(/\bkind\s*[=:]\s*\{?\s*["']([a-z0-9][a-z0-9-]*)["']/g)].map((m) => componentOf(m[1]));
  return [...new Set([...imports, ...kinds])];
}
