import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { safeFetch } from '@nessie/runtime'
import type { RepositoryReply, RepositorySetup } from '@nessie/schemas'

export class HostFailure extends Error {
  constructor(readonly status: number) { super('Repository request failed') }
}

export const repositoryRefusal = (error: unknown): RepositoryReply => {
  const status = error instanceof HostFailure ? error.status : 0
  return { kind: 'refused', reason: status === 401 ? 'signIn' : status === 403 ? 'rights'
    : status === 404 ? 'repository' : status === 409 ? 'conflict' : status === 422 ? 'pr' : 'uncertain' }
}

export type HostRequest = (path: string, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: object) => Promise<unknown>

// gh handles its own credential lookup. Writes go only to stdin. Never inherit a
// debugger or print the API response, even if the command fails.
const github: HostRequest = (path, method = 'GET', body) => new Promise((resolve, reject) => {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_DEBUG: '', GH_HOST: 'github.com' }
  const child = spawn('gh', ['api', '--hostname', 'github.com', '--method', method, path,
    ...(body ? ['--input', '-'] : []), ...(method === 'GET' ? [] : ['--silent'])],
  { env, stdio: 'pipe', timeout: 10_000, windowsHide: true })
  const chunks: Buffer[] = []
  let size = 0
  let status = 0
  child.on('error', () => reject(new HostFailure(401)))
  child.stderr.on('data', (chunk: Buffer) => {
    const code = /\(HTTP (\d{3})\)/.exec(chunk.toString())
    if (code) status = Number(code[1])
  })
  child.stdout.on('data', (chunk: Buffer) => {
    size += chunk.length
    if (size > 4_194_304) child.kill()
    else chunks.push(chunk)
  })
  child.on('close', (code, signal) => {
    if (!signal && code && !status && path === '/user') status = 401
    if (code !== 0 || size > 4_194_304) return reject(new HostFailure(status))
    try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null) }
    catch { reject(new HostFailure(0)) }
  })
  child.stdin.on('error', () => reject(new HostFailure(0)))
  child.stdin.end(body ? JSON.stringify(body) : undefined)
})

const fjToken = async (host: string): Promise<string> => {
  const directory = process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'forgejo-cli.forgejo-cli')
    : process.platform === 'win32'
      ? join(process.env.APPDATA ?? homedir(), 'forgejo-cli', 'forgejo-cli', 'config')
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'forgejo-cli')
  try {
    const keys = JSON.parse(await readFile(process.env.FJ_KEYS_FILE ?? join(directory, 'keys.json'), 'utf8')) as
      { hosts?: Record<string, { token?: unknown }> }
    const token = keys.hosts?.[host]?.token
    if (typeof token === 'string' && token) return token
  } catch { /* Credentials and file paths must never leave this process. */ }
  throw new HostFailure(401)
}

export const hostRequest = async (setup: RepositorySetup): Promise<HostRequest> => {
  if (setup.provider === 'github') {
    if (setup.host !== 'github.com') throw new HostFailure(404)
    return github
  }
  const token = await fjToken(setup.host)
  return async (path, method = 'GET', body) => {
    const response = await safeFetch('https://' + setup.host + '/api/v1' + path, {
      headers: { Authorization: 'token ' + token, 'Content-Type': 'application/json' },
      method, signal: AbortSignal.timeout(10_000), ...(body ? { body: JSON.stringify(body) } : {}),
    }, { credentialsPresent: true, redirectPolicy: 'none' })
    if (!response.ok || method !== 'GET') {
      await response.body?.cancel()
      if (!response.ok) throw new HostFailure(response.status)
      return null
    }
    return response.json()
  }
}
