import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Default Vite config used for dev inspection; production MV3 multi-entry build runs via scripts/build.mjs
export default defineConfig({
  resolve: {
    alias: {
      '@core': resolve(__dirname, 'src/core'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    minify: 'esbuild',
    target: 'chrome120',
  },
});
