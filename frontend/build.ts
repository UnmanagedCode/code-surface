// What both builds share: the names a component may import, and React's own names as modules of this plugin.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export const here = path.dirname(fileURLToPath(import.meta.url));
const src = (p: string) => path.join(here, 'src', p);
export const alias = { '@surface/kit': src('runtime/kit.tsx'), '@surface/ui': src('runtime/ui.ts'), '@': path.join(here, 'src') };
export const define = { __SHIPPED__: JSON.stringify(fs.readdirSync(path.join(here, '../library/components'))) };
export const RUNTIME = {
  'runtime/react': 'shim:react', 'runtime/react-jsx-runtime': 'shim:react/jsx-runtime', 'runtime/react-dom': 'shim:react-dom', 'runtime/react-dom-client': 'shim:react-dom/client',
  'runtime/radix-ui': src('runtime/radix-ui.ts'), 'runtime/cva': 'class-variance-authority',
  'runtime/ui': src('runtime/ui.ts'), 'runtime/kit': src('runtime/kit.tsx'), 'runtime/host': src('runtime/host.tsx'),
};

/** React is CommonJS, so the names each module re-exports must be listed; they come from the package itself. */
export function shims(mode: 'production' | 'development'): Plugin {
  process.env.NODE_ENV = mode;
  const require = createRequire(import.meta.url);
  return {
    name: 'react-shims', enforce: 'pre',
    resolveId: (id) => (id.startsWith('shim:') ? `\0${id}` : null),
    load(id) {
      if (!id.startsWith('\0shim:')) return null;
      const pkg = id.slice('\0shim:'.length);
      const names = Object.keys(require(pkg)).filter((n) => /^[A-Za-z]\w*$/.test(n) && n !== 'default');
      return `import * as m from '${pkg}';\n${pkg === 'react/jsx-runtime' ? '' : `export { default } from '${pkg}';\n`}export const { ${names.join(', ')} } = m;`;
    },
  };
}
