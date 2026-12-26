// TSX text → one ES module whose imports are addresses the caller chooses.
import { parseSync, transformSync } from 'rolldown/utils';
import { componentOf, NAME_RE } from '../../shared/names.js';
import { frame, positionOf } from './positions.js';

export class CompileError extends Error {
  constructor(message, at) { super(message); this.where = at.where; this.frame = at.frame; }
}
/** What a component may import, and the file of the runtime that holds it. */
const FILES = { react: 'react', 'react/jsx-runtime': 'react-jsx-runtime', 'react-dom': 'react-dom', 'radix-ui': 'radix-ui', 'class-variance-authority': 'cva', '@surface/ui': 'ui', '@surface/kit': 'kit' };
const COMPONENT = /^@surface\/components\/([A-Z][A-Za-z0-9]*)$/;

const PART = /^[A-Z]\w*$/;

/** `{map, emit}`; `emit(urlOf)` gives the code, with `urlOf(file)` as the address of a file of the runtime. What it imports from another
 *  component becomes stand-ins, `live` in runtime/host.tsx: which version draws is known only when an item is drawn. */
export function compile(name, source, known) {
  const file = `${name}.tsx`;
  const fail = (pos, message) => { const { line, column } = positionOf(source, pos); throw new CompileError(message, { where: `${file}:${line}:${column}`, frame: frame(source, line, column) }); };
  const out = transformSync(file, source, { jsx: { runtime: 'automatic', development: false }, sourcemap: true });
  if (out.errors.length) {
    const e = out.errors[0];
    const message = e.message.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0];
    if (!e.loc) throw new CompileError(message, { where: file, frame: e.frame });
    throw new CompileError(message, { where: `${file}:${e.loc.line}:${e.loc.column + 1}`, frame: frame(source, e.loc.line, e.loc.column + 1) });
  }
  const { module } = parseSync(`${name}.js`, out.code);
  const orig = parseSync(file, source).module;
  const edits = [];
  for (const i of module.staticImports) {
    const spec = i.moduleRequest.value;
    const written = orig.staticImports.find((o) => o.moduleRequest.value === spec);
    const pos = written?.moduleRequest.start ?? 0;
    const component = COMPONENT.exec(spec)?.[1];
    if (/^https?:/.test(spec)) fail(pos, `Load a library with useLibrary('${spec}') from @surface/kit: a download that fails then shows in this component only.`);
    if (component && !known(component)) fail(pos, `There is no component named ${component}.`);
    if (!component && !FILES[spec]) fail(pos, `'${spec}' cannot be imported. A component can import ${Object.keys(FILES).filter((s) => s !== 'react/jsx-runtime').join(', ')} and @surface/components/<Name>, and load a library from the web with useLibrary.`);
    if (!component) { edits.push([i.moduleRequest.start, i.moduleRequest.end, (urlOf) => JSON.stringify(urlOf(FILES[spec]))]); continue; }
    const live = `live$${i.start}`;
    const parts = i.entries.map(({ importName: { kind, name: part }, localName }) => {
      if (kind !== 'Default' && !PART.test(part)) fail(pos, `Import the components of ${component} by name, such as { Tabs, TabsList }: a component gives others only its components, whose names start with a capital.`);
      return `const ${localName.value} = ${live}(${JSON.stringify(component)}, ${JSON.stringify(part ?? 'default')});`;
    });
    edits.push([i.start, i.end, (urlOf) => `import { live as ${live} } from ${JSON.stringify(urlOf('host'))}; ${parts.join(' ')}`]);
  }
  if (module.staticExports.some((e) => e.entries.some((x) => x.moduleRequest))) fail(orig.staticExports[0]?.start ?? 0, 'A component file cannot export from another module.');
  return { map: out.map, emit(urlOf) {
    let { code } = out;
    for (const [s, e, text] of edits.sort((a, b) => b[0] - a[0])) code = code.slice(0, s) + text(urlOf) + code.slice(e);
    return code;
  } };
}
const componentIn = (spec) => COMPONENT.exec(spec)?.[1] ?? null;
/** The names that a source exports, with "default" for its default export. */
export const exportsOf = (source) => parseSync('source.tsx', source).module.staticExports.flatMap((e) => e.entries.map((x) => x.exportName.name ?? 'default'));
/** The values of `kind` that are written as a string in a `<Draw>` of the kit. */
function drawnIn({ program, module }) {
  const names = new Set(module.staticImports.filter((i) => i.moduleRequest.value === '@surface/kit').flatMap((i) => i.entries.filter((e) => e.importName.name === 'Draw').map((e) => e.localName.value)));
  const kinds = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (node.type === 'JSXOpeningElement' && names.has(node.name.name)) for (const a of node.attributes) {
      const value = a.value?.type === 'JSXExpressionContainer' ? a.value.expression : a.value;
      if (a.name?.name === 'kind' && typeof value?.value === 'string') kinds.push(value.value);
    }
    Object.values(node).forEach(walk);
  };
  if (names.size) walk(program);
  return kinds;
}
/** The components that a source imports, or draws by a kind written in it. */
export function usesOf(source) {
  const parsed = parseSync('source.tsx', source);
  return [...new Set([...parsed.module.staticImports.map((i) => componentIn(i.moduleRequest.value)).filter(Boolean), ...drawnIn(parsed).filter((k) => NAME_RE.test(k)).map(componentOf)])];
}
