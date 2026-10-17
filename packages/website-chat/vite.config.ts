import { defineConfig } from 'vite'

/*
 * `dist/chat.js`: the loader and the widget as one IIFE, no CSS file, no
 * source map. The API serves it at `/widget/v1/chat.js` with a long cache.
 */
export default defineConfig({
  build: {
    lib: {
      entry: 'src/loader.ts',
      name: 'NessieChat',
      formats: ['iife'],
      fileName: () => 'chat.js',
    },
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
  },
})
