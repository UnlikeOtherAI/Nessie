// Bring up the two servers the suite drives: the API on 5454 and the admin
// on 5455. On macOS and Linux both are started as their own process group so
// a kill takes the whole tree down; Windows stops the tree with taskkill /t.
// Both are waited on by polling a real URL rather than by sleeping.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ADMIN_PORT,
  ADMIN_ROOT,
  ADMIN_URL,
  API_PORT,
  API_URL,
  REPO_ROOT,
  adminMode,
  databaseUrl,
} from './config.mjs'

const nodeBin = process.execPath
const nodeModuleBin = (packageName, binPath) =>
  resolve(REPO_ROOT, 'node_modules', packageName, binPath)

export const waitForUrl = async (url, { label, timeoutMs = 120_000, child }) => {
  const deadline = Date.now() + timeoutMs
  let lastError = 'no attempt made'
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(`${label} exited before becoming ready (${child.signalCode ?? child.exitCode})`)
    }
    try {
      const response = await fetch(url, { redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, Math.min(5_000, deadline - Date.now()))),
      })
      if (response.status < 500) {
        await response.arrayBuffer()
        return
      }
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((done) => { setTimeout(done, 250) })
  }
  throw new Error(`${label} never became ready at ${url} (${lastError})`)
}

const startProcess = ({ args, command, cwd, env, label }) => {
  if (!existsSync(command)) {
    throw new Error(`${label} cannot start: ${command} is missing — run pnpm install first`)
  }
  const child = spawn(command, args, {
    cwd,
    // A detached Windows child has no console at all, so any console program
    // it starts without windowsHide gets a visible one — Vite's `net use`
    // probe opened a terminal window on the desktop for every suite run.
    detached: process.platform !== 'win32',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const log = []
  const record = (chunk) => {
    const text = String(chunk)
    log.push(text)
    if (process.env.NAV_E2E_SERVER_LOGS === '1') process.stdout.write(`[${label}] ${text}`)
  }
  child.stdout.on('data', record)
  child.stderr.on('data', record)
  const exited = new Promise((done) => { child.on('exit', (code) => done(code)) })
  return { child, exited, label, log, output: () => log.join('') }
}

// A server already answering on its port is used as-is. That is the local
// `pnpm dev` case, and it keeps the suite from fighting the dev loop for
// 5454/5455 (both are strict-port by policy).
const alreadyRunning = async (url) => {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2_000) })
    await response.arrayBuffer()
    return response.status < 500
  } catch {
    return false
  }
}

// Suites that validate source-sensitive data must run their own checkout's
// servers. Checking both fixed ports before a fixture writes prevents a local
// dev loop from turning the evaluation into a false proof.
export const assertFreshServersAvailable = async () => {
  const [apiInUse, adminInUse] = await Promise.all([
    alreadyRunning(`${API_URL}/api/health`),
    alreadyRunning(ADMIN_URL),
  ])
  if (apiInUse || adminInUse) {
    const occupied = [apiInUse && `API ${API_PORT}`, adminInUse && `admin ${ADMIN_PORT}`]
      .filter(Boolean)
      .join(', ')
    throw new Error(`Disclosure evaluation refuses to adopt an existing server (${occupied})`)
  }
}

const adopted = (label) => ({
  child: { exitCode: null, pid: null },
  exited: Promise.resolve(0),
  label,
  log: [],
  output: () => '',
})

const stopWindowsProcessTree = async (pid) => new Promise((done) => {
  const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
    stdio: 'ignore',
    windowsHide: true,
  })
  killer.once('error', done)
  killer.once('exit', done)
})

export const stopProcess = async (server) => {
  if (!server?.child.pid || server.child.exitCode !== null) return
  if (process.platform === 'win32') {
    await stopWindowsProcessTree(server.child.pid)
    await Promise.race([
      server.exited,
      new Promise((done) => { setTimeout(done, 5_000) }),
    ])
    return
  }
  try {
    process.kill(-server.child.pid, 'SIGTERM')
  } catch {
    try { server.child.kill('SIGTERM') } catch { /* already gone */ }
  }
  await Promise.race([
    server.exited,
    new Promise((done) => { setTimeout(done, 5_000) }),
  ])
  try { process.kill(-server.child.pid, 'SIGKILL') } catch { /* already gone */ }
}

// The API is started directly through tsx rather than through its `dev`
// script: nodemon's `--env-file=../.env` requires a .env that CI does not
// have. Local mode keeps the embedded worker and the localhost dev-login
// route, which is one of the suite's two ways in.
export const startApi = async ({ reuseExisting = true, readyTimeoutMs = 180_000, entry, modelProvider = 'openai' } = {}) => {
  if (await alreadyRunning(`${API_URL}/api/health`)) {
    if (!reuseExisting) {
      throw new Error(
        `API port ${API_PORT} is already in use; this evaluation requires a fresh API from its own worktree`,
      )
    }
    console.log(`navigation e2e: using the API already listening on ${API_URL}`)
    return adopted('api')
  }
  const database = databaseUrl()
  const server = startProcess({
    args: entry ? [entry] : [
      nodeModuleBin('tsx', 'dist/cli.mjs'),
      resolve(REPO_ROOT, 'api', 'src', 'index.ts'),
    ],
    command: nodeBin,
    cwd: resolve(REPO_ROOT, 'api'),
    env: {
      DATABASE_URL: database,
      // The admin this suite drives is the one local mode trusts as an origin
      // and returns people to (api/src/lib/local-admin.ts).
      NESSIE_ADMIN_PORT: String(ADMIN_PORT),
      NESSIE_API_PORT: String(API_PORT),
      NESSIE_AUTH_SECRET: process.env.NESSIE_AUTH_SECRET ?? 'navigation-e2e-secret-navigation-e2e',
      NESSIE_DB_URL: database,
      NESSIE_MODE: 'local',
      NESSIE_MODEL_API_KEY: 'navigation-e2e',
      // Navigation cases normally leave inference unreachable. Full-pipeline
      // browser evaluations may supply their own deterministic mock endpoint.
      NESSIE_MODEL_BASE_URL: process.env.NESSIE_MODEL_BASE_URL ?? 'http://127.0.0.1:1/v1',
      NESSIE_MODEL_PROVIDER: modelProvider,
      NESSIE_STORAGE_BACKEND: 'filesystem',
    },
    label: 'api',
  })
  try {
    await waitForUrl(`${API_URL}/api/health`, { label: 'API', timeoutMs: readyTimeoutMs, child: server.child })
  } catch (error) {
    await stopProcess(server)
    throw new Error(`${error.message}\n--- api output ---\n${server.output().replace(/(bootstrap\?token=)[\da-f-]+/gi, '$1[redacted]').slice(-4000)}`)
  }
  return server
}

export const startAdmin = async ({ reuseExisting = true, env = {}, configFile, readyTimeoutMs = 180_000 } = {}) => {
  if (await alreadyRunning(ADMIN_URL)) {
    if (!reuseExisting) {
      throw new Error(
        `Admin port ${ADMIN_PORT} is already in use; this evaluation requires a fresh admin from its own worktree`,
      )
    }
    console.log(`navigation e2e: using the admin already listening on ${ADMIN_URL}`)
    return adopted('admin')
  }
  const mode = adminMode()
  const previewDirectory = resolve(ADMIN_ROOT, process.env.NAV_E2E_ADMIN_DIST ?? 'dist')
  if (mode === 'preview' && !existsSync(resolve(previewDirectory, 'index.html'))) {
    throw new Error(`Admin preview needs a built index.html in ${previewDirectory}`)
  }
  const server = startProcess({
    args: [
      nodeModuleBin('vite', 'bin/vite.js'),
      mode === 'preview' ? 'preview' : '',
      ...(mode === 'preview' ? ['--outDir', previewDirectory] : []),
      ...(configFile ? ['--config', configFile] : []),
      '--port',
      String(ADMIN_PORT),
      '--strictPort',
    ].filter(Boolean),
    command: nodeBin,
    cwd: ADMIN_ROOT,
    env: { ...env, NESSIE_API_PORT: String(API_PORT) },
    label: 'admin',
  })
  try {
    await waitForUrl(ADMIN_URL, { label: 'Admin', timeoutMs: readyTimeoutMs, child: server.child })
  } catch (error) {
    await stopProcess(server)
    throw new Error(`${error.message}\n--- admin output ---\n${server.output().slice(-4000)}`)
  }
  return server
}

// The API prints the one-time owner bootstrap URL on a fresh database. It is
// absent once any user exists, and the caller falls back to dev-login then.
export const readBootstrapToken = (server) => {
  const match = /\/bootstrap\?token=([0-9a-f-]{36})/.exec(server.output())
  return match?.[1] ?? null
}
