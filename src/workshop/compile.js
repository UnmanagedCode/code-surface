// TSX text → one ES module whose imports are addresses the caller chooses. Pure, apart from reading the built runtime once.
import fs from 'node:fs';
import path from 'node:path';
import { parseSync, transformSync } from 'rolldown/utils';
import { frame, positionOf } from './positions.js';

export class CompileError extends Error {
  constructor(message, at) { super(message); this.where = at.where; this.frame = at.frame; }
}
/** What a component may import, and the file of the runtime that holds it. */
export const FILES = { react: 'react', 'react/jsx-runtime': 'react-jsx-runtime', '@surface/ui': 'ui', '@surface/kit': 'kit' };
const COMPONENT = /^@surface\/components\/([A-Z][A-Za-z0-9]*)$/;

/** Import name → the names it exports, read from the built files so that they cannot differ from them. */
export function readRuntime(dir) {
  return Object.fromEntries(Object.entries(FILES).map(([spec, f]) => {
    const { module } = parseSync(`${f}.js`, fs.readFileSync(path.join(dir, 'runtime', `${f}.js`), 'utf8'));
    return [spec, new Set(module.staticExports.flatMap((e) => e.entries).map((e) => (e.exportName.kind === 'Default' ? 'default' : e.exportName.name)))];
  }));
}

/** `{map, emit}`; `emit(urlOf)` gives the code, with `urlOf(import name)` as the address of each import. */
export function compile(name, source, { runtime, known }) {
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
    if (!component && !runtime[spec]) fail(pos, `'${spec}' cannot be imported. A component can import ${Object.keys(FILES).filter((s) => s !== 'react/jsx-runtime').join(', ')} and @surface/components/<Name>, and load a library from the web with useLibrary.`);
    const names = component ? new Set(['default']) : runtime[spec];
    for (const e of i.entries) {
      const want = e.importName.kind === 'Default' ? 'default' : e.importName.kind === 'Name' ? e.importName.name : null;
      if (!want || names.has(want)) continue;
      const entry = written?.entries.find((o) => (o.importName.name ?? 'default') === want);
      fail(entry?.importName.start ?? pos, `'${spec}' has no export '${want}'. It has: ${[...names].join(', ')}.`);
    }
    edits.push([i.moduleRequest.start, i.moduleRequest.end, spec]);
  }
  for (const d of orig.dynamicImports) {
    if (!/^\s*["'`]https:\/\//.test(source.slice(d.moduleRequest.start, d.moduleRequest.end))) fail(d.start, 'import() takes an https address written out in full.');
  }
  if (module.staticExports.some((e) => e.entries.some((x) => x.moduleRequest))) fail(orig.staticExports[0]?.start ?? 0, 'A component file cannot export from another module.');
  if (!module.staticExports.some((e) => e.entries.some((x) => x.exportName.kind === 'Default'))) fail(0, 'The file needs a default export: the component.');
  return { map: out.map, emit(urlOf) {
    let { code } = out;
    for (const [s, e, spec] of edits.sort((a, b) => b[0] - a[0])) code = code.slice(0, s) + JSON.stringify(urlOf(spec)) + code.slice(e);
    return code;
  } };
}
export const componentIn = (spec) => COMPONENT.exec(spec)?.[1] ?? null;
