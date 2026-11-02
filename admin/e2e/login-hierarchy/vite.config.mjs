import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'
const directory = fileURLToPath(new URL('.', import.meta.url))
export default defineConfig({
  root: directory,
  publicDir: resolve(directory, '../../public'),
  plugins: [react()],
  optimizeDeps: { entries: ['fixture.html'] },
  server: {
    port: resolveAdminPort(), strictPort: true, watch: { usePolling: true },
    fs: { allow: [resolve(directory, '../../..')] },
  },
})
