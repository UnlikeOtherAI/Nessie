import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replaceDeploymentEnv } from './deployment-env.mjs'

const directory = dirname(fileURLToPath(import.meta.url))
const path = join(directory, '.env')
const name = 'NESSIE_SERVER_SENTRY_DSN'
let input = ''
for await (const chunk of process.stdin) {
  input += chunk
  if (input.length > 2048) throw new Error('Sentry DSN exceeds the input limit')
}
const value = input.replace(/\n$/, '')
if (value) {
  let valid = false
  try {
    const url = new URL(value)
    valid = url.protocol === 'https:' && Boolean(url.username) && !url.password
      && /^\/\d+$/.test(url.pathname) && !url.search && !url.hash && !/[\r\n$'"\\]/.test(value)
  } catch { /* Report validation failure without including the input. */ }
  if (!valid) throw new Error('Expected an HTTPS Sentry ingestion DSN')
}
replaceDeploymentEnv(path, { [name]: value })
console.log('Server Sentry configuration ' + (value ? 'installed' : 'removed'))
