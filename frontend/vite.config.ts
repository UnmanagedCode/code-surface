// The page, and beside it the modules that agent-made components import, at fixed names.
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { alias, define, here, RUNTIME, shims } from './build.ts';

export default defineConfig({
  root: here, base: './', plugins: [shims('production'), react()],
  resolve: { alias }, define,
  build: {
    outDir: path.join(here, 'dist'), emptyOutDir: true, modulePreload: false, chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      preserveEntrySignatures: 'strict',
      input: { main: path.join(here, 'index.html'), ...RUNTIME },
      output: { entryFileNames: (c) => (c.name.startsWith('runtime/') ? '[name].js' : 'assets/[name]-[hash].js') },
    },
  },
});
