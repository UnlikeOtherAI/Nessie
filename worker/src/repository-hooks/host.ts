import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'
import { safeFetch } from '@nessie/runtime'
import type { RepositoryReply, RepositorySetup } from '@nessie/schemas'

export class HostFailure extends Error {
  constructor(readonly status: number) { super('Repository request failed') }
}

class MissingGitHubCli extends Error {}

export const repositoryRefusal = (error: unknown): RepositoryReply => {
  if (error instanceof MissingGitHubCli) return { kind: 'refused', reason: 'missingCli' }
  const status = error instanceof HostFailure ? error.status : 0
  return { kind: 'refused', reason: status === 401 ? 'signIn' : status === 403 ? 'rights'
    : status === 404 ? 'repository' : status === 409 ? 'conflict' : status === 422 ? 'pr' : 'uncertain' }
}

export type HostRequest = (path: string, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: object) => Promise<unknown>

// gh handles its own credential lookup. Writes go only to stdin. Never inherit a
// debugger or print the API response, even if the command fails.
export const githubRequest = (environment: NodeJS.ProcessEnv): HostRequest =>
  (path, method = 'GET', body) => new Promise((resolve, reject) => {
    const env = { ...environment, GH_PROMPT_DISABLED: '1', GH_DEBUG: '', GH_HOST: 'github.com' }
    const child = spawn('gh', ['api', '--hostname', 'github.com', '--method', method, path,
      ...(body ? ['--input', '-'] : []), ...(method === 'GET' ? [] : ['--silent'])],
    { env, stdio: 'pipe', timeout: 10_000, windowsHide: true })
    const chunks: Buffer[] = []
    let size = 0
    let diagnostic = ''
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(error.code === 'ENOENT' ? new MissingGitHubCli() : new HostFailure(0)))
    child.stderr.on('data', (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-4096) })
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 4_194_304) child.kill()
      else chunks.push(chunk)
    })
    child.on('close', (code, signal) => {
      let status = Number(/\(HTTP (\d{3})\)/.exec(diagnostic)?.[1] ?? 0)
      if (!signal && code && !status && path === '/user') status = 401
      if (code !== 0 || size > 4_194_304) return reject(new HostFailure(status))
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null) }
      catch { reject(new HostFailure(0)) }
    })
    // A rejecting CLI can close stdin before its HTTP diagnostic arrives.
    child.stdin.on('error', () => {})
    child.stdin.end(body ? JSON.stringify(body) : undefined)
  })

export const fjKeysPath = (platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string => {
  if (env.FJ_KEYS_FILE) return env.FJ_KEYS_FILE
  if (platform === 'win32') {
    return win32.join(env.APPDATA ?? win32.join(home, 'AppData', 'Roaming'),
      'forgejo-cli', 'forgejo-cli', 'data', 'keys.json')
  }
  return platform === 'darwin'
    ? join(home, 'Library', 'Application Support', 'forgejo-cli.forgejo-cli', 'keys.json')
    : join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'forgejo-cli', 'keys.json')
}

const fjToken = async (host: string): Promise<string> => {
  try {
    const keys = JSON.parse(await readFile(fjKeysPath(process.platform, homedir(), process.env), 'utf8')) as
      { hosts?: Record<string, { type?: unknown; token?: unknown }> }
    const entry = keys.hosts?.[host]
    if (entry?.type === 'Application' && typeof entry.token === 'string' && entry.token) return entry.token
  } catch { /* Credentials and file paths must never leave this process. */ }
  throw new HostFailure(401)
}

export const hostRequest = async (setup: RepositorySetup): Promise<HostRequest> => {
  if (setup.provider === 'github') {
    if (setup.host !== 'github.com') throw new HostFailure(404)
    return githubRequest(process.env)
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
