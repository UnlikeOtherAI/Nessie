import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsePort, resolveDevPorts } from '../../../scripts/dev-ports.mjs'

export const root = fileURLToPath(new URL('../../../', import.meta.url))
export const command = (bin, args, cwd = root) => new Promise((done, reject) => {
  const child = spawn(bin, args, { cwd, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? done(output.trim()) : reject(new Error(`${bin} exited ${code}\n${output}`)))
})
export const pnpm = (...args) => command(process.execPath, [process.env.npm_execpath, ...args])

export const prepare = async ({ build = true } = {}) => {
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('request-budget is local only; never run in CI')
  const concurrency = Number(process.env.TURBO_CONCURRENCY ?? 1)
  if (concurrency !== 1) throw new Error('Request-budget qualification requires TURBO_CONCURRENCY=1')
  const { api: apiPort, admin: adminPort } = resolveDevPorts()
  const postgresPort = parsePort(process.env.REQUEST_BUDGET_POSTGRES_PORT ?? '55871', 'REQUEST_BUDGET_POSTGRES_PORT')
  const externalUrl = process.env.REQUEST_BUDGET_DATABASE_URL?.trim()
  // Vite build selects production React when NODE_ENV is unset; inherited development doubles shell reads.
  delete process.env.NODE_ENV
  const scratch = await mkdtemp(join(tmpdir(), 'nessie-request-budget-'))
  const uploads = join(scratch, 'uploads')
  await mkdir(uploads)
  // No inherited developer credentials, remote DB or identity provider enter this install.
  for (const key of Object.keys(process.env)) {
    if (/^(UOA_|LEDGER_|REMEMBER_|NESSIE_)/.test(key)) delete process.env[key]
  }
  Object.assign(process.env, { TURBO_CONCURRENCY: String(concurrency),
    NESSIE_API_PORT: String(apiPort), NESSIE_ADMIN_PORT: String(adminPort),
    NAV_E2E_API_PORT: String(apiPort), NAV_E2E_ADMIN_PORT: String(adminPort), NAV_E2E_ADMIN_MODE: 'preview',
    NAV_E2E_HEADED: '0', NAV_E2E_SERVER_LOGS: '0',
    NESSIE_STORAGE_LOCAL_PATH: uploads, NESSIE_STORAGE_PROVIDER: 'filesystem',
    DATABASE_URL: externalUrl ?? `postgresql://nessie:request-budget-local@127.0.0.1:${postgresPort}/request_budget`,
    NODE_OPTIONS: '--max-old-space-size=5120' })
  const container = 'nessie-fast-g-pg'
  let containerId
  let externalDatabase
  const externalQuery = async (query) => {
    const { Client } = await import('pg')
    const client = new Client({ connectionString: externalUrl, connectionTimeoutMillis: 15000 })
    try { await client.connect(); return await client.query(query) } finally { await client.end() }
  }
  const cleanup = async () => {
    try {
      if (externalDatabase) await externalQuery(`DROP DATABASE "${externalDatabase}" WITH (FORCE)`)
      if (containerId) await command('docker', ['rm', '-f', '-v', containerId])
    } finally { await rm(uploads, { recursive: true, force: true }) }
  }
  try {
    if (externalUrl) {
      const database = new URL(externalUrl)
      const name = `request_budget_${randomUUID().replaceAll('-', '')}`
      await externalQuery(`CREATE DATABASE "${name}"`)
      externalDatabase = name
      database.pathname = `/${externalDatabase}`
      process.env.DATABASE_URL = database.href
    } else {
      const image = await command('docker', ['inspect', '--format', '{{.Config.Image}}', 'nessie-agents-speed-pg'])
      containerId = await command('docker', ['create', '--name', container, '--label', 'nessie.request-budget=true',
        '-e', 'POSTGRES_USER=nessie', '-e', 'POSTGRES_PASSWORD=request-budget-local',
        '-e', 'POSTGRES_DB=request_budget', '-p', `127.0.0.1:${postgresPort}:5432`, image])
      await command('docker', ['start', containerId])
      let ready = false
      for (let attempt = 0; attempt < 60; attempt++) {
        try { await command('docker', ['exec', container, 'pg_isready', '-U', 'nessie']); ready = true; break } catch {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
      }
      if (!ready) throw new Error('Postgres did not become ready')
    }
    console.log(`Preparing real-stack dependencies (${concurrency} Turbo tasks maximum)`)
    const require = createRequire(join(root, 'worker/package.json'))
    let generated = false
    try { generated = Boolean(require('@prisma/client').Prisma?.dmmf?.datamodel?.models.length) } catch {
      // An install with lifecycle scripts disabled has no generated client yet.
    }
    if (!generated) {
      console.log('Generating missing Prisma client')
      await writeFile(join(scratch, 'generate.log'), await pnpm('prisma:generate'))
    }
    console.log('Deploying throwaway database migrations')
    await writeFile(join(scratch, 'migrate.log'),
      await pnpm('--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy'))
    let privateExportsReady = true
    for (const name of ['@deep/agent', '@remember-ninja/learning']) {
      try { require.resolve(name) } catch { privateExportsReady = false }
    }
    if (!privateExportsReady) await command(process.execPath, ['scripts/prepare-private-git-packages.mjs'])
    if (build) {
      console.log('Building embedded worker and production admin')
      await writeFile(join(scratch, 'build.log'),
        await pnpm('exec', 'turbo', 'run', 'build', '--filter=@nessie/worker', '--filter=@nessie/admin',
          `--concurrency=${concurrency}`, '--no-daemon', '--env-mode=loose'))
    }
    const databaseTransport = process.env.REQUEST_BUDGET_DATABASE_TRANSPORT ??
      (externalUrl ? 'external PostgreSQL' : 'local Docker PostgreSQL')
    return { scratch: resolve(scratch), cleanup, databaseTransport }
  } catch (error) { await cleanup(); throw error }
}
