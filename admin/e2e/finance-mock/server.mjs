import { createServer } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const startFinanceMockServer = async () => {
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(root, '../.finance-mock-vite-cache'),
    optimizeDeps: { noDiscovery: true, entries: [], include: [
      'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react-router-dom',
      'react-i18next', 'i18next', 'lucide-react', '@tanstack/react-query',
      '@fortawesome/react-fontawesome', '@fortawesome/free-solid-svg-icons',
    ] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  console.log(`Finance mock dev server: http://127.0.0.1:${ADMIN_PORT}`)
  return server
}
