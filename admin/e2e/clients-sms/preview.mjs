import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { startSmsMockServer } from './server.mjs'

export const startReview = async () => {
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
  const ports = resolveDevPorts()
  process.env.VITE_SMS_UI_REVIEW = '1'
  const mock = await startSmsMockServer({ port: ports.api,
    publicOrigin: process.env.SMS_REVIEW_ORIGIN ?? 'http://localhost:' + ports.admin })
  try {
    const vite = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
      cacheDir: resolve(root, 'node_modules/.vite-sms-review'), server: { host: '0.0.0.0', port: ports.admin, strictPort: true } })
    await vite.listen()
    const health = await fetch('http://127.0.0.1:' + ports.api + '/health')
    const html = await (await fetch('http://127.0.0.1:' + ports.admin + '/')).text()
    if (!health.ok || !html.includes('@vite/client')) throw new Error('SMS Admin preview did not start correctly.')
    console.log('SMS Admin review: http://localhost:' + ports.admin + '/admin/phone-numbers')
    return { vite, mock, close: async () => { await vite.close(); mock.server.close() } }
  } catch (error) { mock.server.close(); throw error }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await startReview()
