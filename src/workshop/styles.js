// The one stylesheet of a page: the classes of the shipped UI and those of the components on it. A second sheet
// would come after the first and change the padding of what the first one styles.
import fs from 'node:fs/promises';
import path from 'node:path';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';

/** Every class the shipped UI may use. */
export const shipped = (srcDir) => new Scanner({ sources: [{ base: srcDir, pattern: '**/*', negated: false }] }).scan();

export async function sheet(srcDir, classes, sources = []) {
  const css = await fs.readFile(path.join(srcDir, 'index.css'), 'utf8');
  const compiler = await compile(css, { base: srcDir, onDependency() {} });
  const scanner = new Scanner({});
  return compiler.build([...classes, ...sources.flatMap((content) => scanner.getCandidatesWithPositions({ content, extension: 'tsx' }).map((c) => c.candidate))]);
}
