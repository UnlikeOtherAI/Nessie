import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // The prerender reads the manifest to preload each language's catalogs.
  build: { manifest: true, sourcemap: 'hidden' },
})
