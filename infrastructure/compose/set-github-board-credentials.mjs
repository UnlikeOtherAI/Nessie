import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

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

let existing
try {
  existing = await readFile(envFile, 'utf8')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  if (!enabled) {
    console.log('GitHub board source: no credentials configured')
    process.exit(0)
  }
  existing = ''
}
const kept = existing.split('\n').filter(line => !names.some(name => line.startsWith(`${name}=`)))
let content = kept.join('\n')
if (content && !content.endsWith('\n')) content += '\n'
if (enabled) content += `${names[0]}=${clientId}\n${names[1]}=${clientSecret}\n`
const temporary = join(directory, `.env.tmp.${randomUUID()}`)
try {
  await writeFile(temporary, content, { flag: 'wx', mode: 0o600 })
  await rename(temporary, envFile)
} finally {
  await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
}
console.log(`GitHub board source: credentials ${enabled ? 'installed' : 'removed'}`)
