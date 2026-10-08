import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'

// An explicitly enabled design fixture, never an input to the production app.
export default defineConfig(() => {
  if (process.env.NESSIE_SMS_E2E_FIXTURE !== '1') throw new Error('Set NESSIE_SMS_E2E_FIXTURE=1 for the SMS design preview.')
  return {
    root: fileURLToPath(new URL('../..', import.meta.url)),
    cacheDir: '.vite-sms-preview',
    plugins: [react(), tailwindcss()],
    server: { host: '0.0.0.0', port: resolveAdminPort(), strictPort: true, watch: { usePolling: true } },
  }
})
