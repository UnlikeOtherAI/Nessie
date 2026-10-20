import { defineConfig } from 'vite'

export default defineConfig({
  // A classic one-tag script inherits the host document's charset unless its server supplies one.
  esbuild: { charset: 'ascii' },
  build: {
    lib: {
      entry: 'src/loader.ts',
      name: 'NessieSiteAgent',
      formats: ['iife'],
      fileName: () => 'site-agent.js',
    },
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
  },
})
