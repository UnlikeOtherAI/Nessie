import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replaceDeploymentEnv } from './deployment-env.mjs'

// The deploy sends two lines over SSH stdin, never command arguments or logs.
// Both missing disables GitHub; a partial or malformed pair preserves the file.
const directory = dirname(fileURLToPath(import.meta.url))
const envFile = join(directory, '.env')
const names = ['NESSIE_BOARD_GITHUB_CLIENT_ID', 'NESSIE_BOARD_GITHUB_CLIENT_SECRET']
let input = ''
for await (const chunk of process.stdin) {
  input += chunk
  if (input.length > 1024) throw new Error('GitHub board credentials exceed the input limit')
}
const lines = input.replace(/\n$/, '').split('\n')
if (lines.length !== 2) throw new Error('Expected exactly two GitHub board credential lines')
const [clientId, clientSecret] = lines
const enabled = Boolean(clientId || clientSecret)
if (enabled && (!/^[A-Za-z0-9_-]{8,256}$/.test(clientId)
  || !/^[A-Za-z0-9_-]{32,256}$/.test(clientSecret))) {
  throw new Error('GitHub board credentials must be a complete, URL-safe client ID and secret pair')
}

replaceDeploymentEnv(envFile, { [names[0]]: clientId, [names[1]]: clientSecret })
console.log(`GitHub board source: credentials ${enabled ? 'installed' : 'removed'}`)
