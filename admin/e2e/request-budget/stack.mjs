import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

export const prepare = async () => {
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('request-budget is local only; never run in CI')
  const scratch = await mkdtemp(join(tmpdir(), 'nessie-request-budget-'))
  const uploads = join(scratch, 'uploads')
  await mkdir(uploads)
  // No inherited developer credentials, remote DB or identity provider enter this install.
  for (const key of Object.keys(process.env)) {
    if (/^(UOA_|LEDGER_|REMEMBER_|NESSIE_)/.test(key)) delete process.env[key]
  }
  Object.assign(process.env, { TURBO_CONCURRENCY: '2', NESSIE_API_PORT: '5671', NESSIE_ADMIN_PORT: '5672',
    NAV_E2E_API_PORT: '5671', NAV_E2E_ADMIN_PORT: '5672', NAV_E2E_ADMIN_MODE: 'preview',
    NESSIE_STORAGE_LOCAL_PATH: uploads, NESSIE_STORAGE_PROVIDER: 'filesystem',
    DATABASE_URL: 'postgresql://nessie:request-budget-local@127.0.0.1:55871/request_budget',
    NODE_OPTIONS: '--max-old-space-size=5120' })
  const container = 'nessie-fast-g-pg'
  let created = false
  const cleanup = async () => {
    if (created) await command('docker', ['rm', '-f', '-v', container])
    await rm(uploads, { recursive: true, force: true })
  }
  try {
    const image = await command('docker', ['inspect', '--format', '{{.Config.Image}}', 'nessie-agents-speed-pg'])
    await command('docker', ['run', '--name', container, '--label', 'nessie.request-budget=true', '-d',
      '-e', 'POSTGRES_USER=nessie', '-e', 'POSTGRES_PASSWORD=request-budget-local',
      '-e', 'POSTGRES_DB=request_budget', '-p', '127.0.0.1:55871:5432', image])
    created = true
    let ready = false
    for (let attempt = 0; attempt < 60; attempt++) {
      try { await command('docker', ['exec', container, 'pg_isready', '-U', 'nessie']); ready = true; break } catch {
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    }
    if (!ready) throw new Error('Postgres did not become ready')
    console.log('Preparing generated client and real-stack dependencies (two Turbo tasks maximum)')
    await pnpm('prisma:generate')
    await pnpm('--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy')
    await pnpm('exec', 'turbo', 'run', 'build', '--filter=@nessie/worker', '--filter=@nessie/admin',
      '--concurrency=2', '--no-daemon', '--env-mode=loose')
    return { scratch: resolve(scratch), cleanup }
  } catch (error) { await cleanup(); throw error }
}
