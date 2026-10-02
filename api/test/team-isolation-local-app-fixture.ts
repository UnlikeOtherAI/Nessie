import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { resolveAdminPort, resolveApiPort } from '../../scripts/dev-ports.mjs'

import { createConfidentialUoaSessionFixture } from './uoa-confidential-session-fixture.js'

type ProviderRequest = { type: 'uoa.request'; id: string; url: string; method: string;
  headers: [string, string][]; body?: string }

/** A real index/embedded-worker child never receives an offline database login. */
export const startOriginalLocalApplication = async () => {
  const f = await createConfidentialUoaSessionFixture({ authBaseUrl: 'https://example.com' })
  const occupied = await f.offline.query('SELECT EXISTS(SELECT 1 FROM public.users) AS occupied')
  if (occupied.rows[0].occupied) { await f.close(); throw new Error('The full-app fixture must be pristine.') }
  await f.offline.query('SELECT security.install_authentication_mode(false)')
  f.state.role = 'owner'
  const apiPort = resolveApiPort(), adminPort = resolveAdminPort()
  const apiUrl = `http://127.0.0.1:${apiPort}`, adminUrl = `http://localhost:${adminPort}`
  const parent = resolve(homedir(), '.local/share/nessie/team-isolation-full-app')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const output = await mkdtemp(resolve(parent, 'run-'))
  const configPath = resolve(output, 'config.json')
  await writeFile(configPath, JSON.stringify({ mode: 'local', auth: { providers: [f.provider] },
    model: { provider: 'openai', apiKey: 'unused-local-isolation-fixture',
      baseUrl: 'https://inference.fixture.invalid/v1' },
    database: { poolMax: 2, poolMin: 0 }, encryption: { activeKeyVersion: f.encryption.activeVersion,
      keys: f.encryption.keys }, storage: { provider: 'filesystem', localPath: resolve(output, 'storage') },
  }), { mode: 0o600 })
  const environment: NodeJS.ProcessEnv = { ...process.env, NESSIE_MODE: 'local', NESSIE_CONFIG_PATH: configPath,
    NESSIE_AUTH_SECRET: f.authSecret, NESSIE_ADMIN_ORIGIN: adminUrl,
    NESSIE_CORS_ORIGINS: `${adminUrl},https://${f.domain}`,
    NESSIE_API_PORT: String(apiPort), NESSIE_ADMIN_PORT: String(adminPort) }
  for (const key of Object.keys(environment)) {
    if (key === 'MIGRATION_DATABASE_URL' || key === 'NESSIE_TEST_ADMIN_DATABASE_URL'
      || key.startsWith('PG') || key.endsWith('TEST_FIXTURE_FILE')
      || key.endsWith('TEST_UOA_FIXTURE_FILE') || key.endsWith('TEST_LOCAL_FIXTURE_FILE')) delete environment[key]
  }
  assert.equal('MIGRATION_DATABASE_URL' in environment, false)
  const log = createWriteStream(resolve(output, 'api.log'), { mode: 0o600 })
  const child = fork(resolve(import.meta.dirname, 'team-isolation-local-app-server.ts'), [], {
    cwd: resolve(import.meta.dirname, '..'), env: environment, execArgv: ['--import', 'tsx'],
    detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  })
  child.stdout?.pipe(log, { end: false }); child.stderr?.pipe(log, { end: false })
  const exited = new Promise<void>((done) => child.once('close', () => done()))
  const transport = async (request: ProviderRequest): Promise<Response> => {
    const path = new URL(request.url).pathname
    if (f.teams.some((team) => path === `/org/organisations/${encodeURIComponent(f.org)}`
      + `/teams/${encodeURIComponent(team)}/members`)) {
      return Response.json({ data: [{ subject: f.subject, teamId: path.split('/').at(-2),
        teamRole: 'member', status: 'ACTIVE', identity: { displayName: 'Local isolation tester',
          email: 'isolation-tester@fixture.example' } }], meta: { hasMore: false } })
    }
    return f.deps.fetchImpl(request.url, { method: request.method, headers: request.headers, body: request.body })
  }
  child.on('message', (message: ProviderRequest) => {
    if (message?.type !== 'uoa.request') return
    void transport(message).then(async (response) => {
      const body = await response.text()
      if (child.connected) child.send({ type: 'uoa.reply', id: message.id, status: response.status,
        headers: Array.from(response.headers.entries()), body })
    }).catch(() => {
      if (child.connected) child.send({ type: 'uoa.reply', id: message.id, status: 503, headers: [], body: '' })
    })
  })
  const stop = async () => {
    const kill = (signal: NodeJS.Signals) => {
      if (process.platform === 'win32' || !child.pid) { child.kill(signal); return }
      try { process.kill(-child.pid, signal) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    if (child.exitCode === null && child.signalCode === null) {
      kill('SIGTERM')
      let timer: NodeJS.Timeout | undefined
      await Promise.race([exited, new Promise<void>((done) => {
        timer = setTimeout(() => { kill('SIGKILL'); done() }, 8_000)
      })])
      clearTimeout(timer)
      await exited
    }
    await new Promise<void>((done) => log.end(done))
    await f.close()
  }
  try {
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('Actual local API startup did not complete.')), 60_000)
      child.once('exit', () => { clearTimeout(timer); fail(new Error('Actual local API startup refused.')) })
      child.on('message', (message: { type: string }) => {
        if (message?.type === 'api.ready') { clearTimeout(timer); done() }
        if (message?.type === 'api.refused') { clearTimeout(timer); fail(new Error('Actual local API startup refused.')) }
      })
    })
    assert.equal((await fetch(`${apiUrl}/api/health`)).status, 200)
    return { ...f, output, stop, child, apiUrl, adminUrl }
  } catch (error) { await stop(); console.error(`Private full-app diagnostics: ${output}`); throw error }
}
