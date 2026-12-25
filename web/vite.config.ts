import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.NESSIE_LICENCE': JSON.stringify(readFileSync(new URL('../LICENSE', import.meta.url), 'utf8')),
  },
  // The prerender reads the manifest to preload each language's catalogs.
  build: { manifest: true, sourcemap: 'hidden' },
})
