import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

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
let existing = ''
try { existing = await readFile(path, 'utf8') } catch (error) {
  if (error.code !== 'ENOENT') throw error
  if (!value) process.exit(0)
}
let content = existing.split('\n').filter(line => !line.startsWith(name + '=')).join('\n')
if (content && !content.endsWith('\n')) content += '\n'
if (value) content += name + '=' + value + '\n'
const temporary = join(directory, '.env.tmp.' + randomUUID())
try {
  await writeFile(temporary, content, { flag: 'wx', mode: 0o600 })
  await rename(temporary, path)
} finally {
  await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
}
console.log('Server Sentry configuration ' + (value ? 'installed' : 'removed'))
