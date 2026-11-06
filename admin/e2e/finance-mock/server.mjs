import { createServer } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const startFinanceMockServer = async () => {
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(root, 'node_modules/.vite-finance-mock'),
    optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  console.log(`Finance mock dev server: http://127.0.0.1:${ADMIN_PORT}`)
  return server
}
