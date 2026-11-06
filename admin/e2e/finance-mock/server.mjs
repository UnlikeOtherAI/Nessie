import { createServer } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
  cacheDir: resolve(root, '../.finance-mock-vite-cache'),
  server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
})
await server.listen()
console.log(`Finance mock dev server: http://127.0.0.1:${ADMIN_PORT}`)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void server.close().then(() => process.exit(0)) })
