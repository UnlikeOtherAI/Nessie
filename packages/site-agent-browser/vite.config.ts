import { defineConfig } from 'vite'

export default defineConfig({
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
