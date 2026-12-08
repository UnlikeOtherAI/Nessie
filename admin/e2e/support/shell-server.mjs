import { createServer } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const startShellFixtureServer = async () => {
  const server = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(root, 'node_modules/.vite-shell-fixture'),
    optimizeDeps: { entries: ['e2e/support/shell-entry.html'] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  console.log(`Shell fixture dev server: http://127.0.0.1:${ADMIN_PORT}`)
  return server
}
