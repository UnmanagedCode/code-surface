// Where in a component's TSX source something went wrong. Needs no compiler, so the backend can use it directly.
import fs from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';

export const frame = (src, line, column) => src.split('\n').map((t, i) => [i + 1, t]).filter(([n]) => Math.abs(n - line) <= 1)
  .map(([n, t]) => `${n}: ${t}${n === line ? `\n${' '.repeat(String(n).length + 1 + column)}^` : ''}`).join('\n');
export const positionOf = (src, pos) => { const pre = src.slice(0, pos).split('\n'); return { line: pre.length, column: pre.at(-1).length + 1 }; };

const COMPILED = /\b([A-Z][A-Za-z0-9]*)\.([0-9a-f]{12})\.m?js(?:\?[^:]*)?:(\d+):(\d+)/;
/** The first compiled component in a stack of any engine: `{name, hash, line, column}` in the compiled file. */
export function compiledIn(stack) {
  const m = COMPILED.exec(stack ?? '');
  return m && { name: m[1], hash: m[2], line: Number(m[3]), column: Number(m[4]) };
}
/** That place in the TSX source: `{where, frame}`, or `{where}` with only the file when the map does not know it. */
export function inSource(at, map, source) {
  const e = new SourceMap(typeof map === 'string' ? JSON.parse(map) : map).findEntry(at.line - 1, at.column - 1);
  if (e?.originalLine === undefined) return { where: `${at.name}.tsx` };
  const line = e.originalLine + 1; const column = e.originalColumn + 1;
  return { where: `${at.name}.tsx:${line}:${column}`, frame: frame(source, line, column) };
}
/** The same for a stack from a browser: `{where, frame}`, or `{}` when no component is in it. `sourceOf(name, hash)` gives a TSX source. */
export function placeIn(cacheDir, sourceOf, stack) {
  const at = compiledIn(stack); const source = at && sourceOf(at.name, at.hash);
  if (!source) return {};
  try { return inSource(at, fs.readFileSync(path.join(cacheDir, `${at.name}.${at.hash}.map`), 'utf8'), source); } catch { return { where: `${at.name}.tsx` }; }
}
