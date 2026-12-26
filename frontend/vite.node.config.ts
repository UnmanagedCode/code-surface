// The same runtime for the workshop's child process: React's development build, whose errors are written out in full.
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { alias, define, here, RUNTIME, shims } from './build.ts';

export default defineConfig({
  root: here, plugins: [shims('development'), react()], publicDir: false,
  resolve: { alias },
  define: { ...define, 'process.env.NODE_ENV': '"development"' },
  ssr: { noExternal: true, external: ['mermaid'] },
  build: {
    ssr: true, outDir: path.join(here, 'dist-node'), emptyOutDir: true, minify: false,
    rolldownOptions: {
      preserveEntrySignatures: 'strict',
      input: { trial: path.join(here, 'src/trial.tsx'), ...RUNTIME },
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
});
