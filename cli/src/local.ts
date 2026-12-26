import { recoverLocalUploads } from './local-storage-recovery.js'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { CliExpectedError } from './expected-error.js'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deriveRuntimeCapabilities, loadConfig, type NessieConfig } from '@nessie/config'
import {
  LAN_BIND_HOST,
  LOOPBACK_BIND_HOST,
  resolveBindHost,
  resolveLanAddresses,
} from './local-config.js'

type LaunchMode = 'docker' | 'no-docker'
type ServiceName = 'admin' | 'api' | 'worker'

type ServiceEntry = { logFile: string; pid: number }

type LocalState = {
  adminUrl: string
  apiUrl: string
  bindHost?: string
  composeFile: string
  configPath: string
  databaseUrl: string
  logsDir: string
  mode: LaunchMode
  services: Record<'api' | 'admin', ServiceEntry> & { worker?: ServiceEntry }
  startedAt: string
  stateDir: string
  version: 1
}

type LocalPaths = {
  adminRoot: string
  apiRoot: string
  composeFile: string
  configPath: string
  logsDir: string
  repoRoot: string
  stateDir: string
  stateFile: string
  storageDir: string
}

type DoctorSummary = {
  config: NessieConfig
  dockerAvailable: boolean
  env: NodeJS.ProcessEnv
  paths: LocalPaths
  postgresReady: boolean
  pnpmAvailable: boolean
}

const API_PORT = 5454
const ADMIN_PORT = 4173
const DOCKER_POSTGRES_PORT = 55432
const STATE_VERSION = 1 as const
const DOCKER_DB_URL = `postgresql://nessie:nessie@127.0.0.1:${DOCKER_POSTGRES_PORT}/nessie`
const LOG_TAIL_BYTES = 16_384

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

const buildPaths = (): LocalPaths => {
  const stateDir = resolve(repoRoot, '.nessie', 'local')
  return {
    adminRoot: resolve(repoRoot, 'admin'),
    apiRoot: resolve(repoRoot, 'api'),
    composeFile: resolve(repoRoot, 'infrastructure', 'compose', 'docker-compose.yml'),
    configPath: resolve(stateDir, 'nessie.config.json'),
    logsDir: resolve(stateDir, 'logs'),
    repoRoot,
    stateDir,
    stateFile: resolve(stateDir, 'state.json'),
    storageDir: resolve(repoRoot, '.nessie', 'storage'),
  }
}

const paths = buildPaths()
const lastLaunchFile = resolve(paths.stateDir, 'last-launch.json')

const loadDotEnv = (filePath: string): NodeJS.ProcessEnv => {
  if (!existsSync(filePath)) {
    return {}
  }

  const env: NodeJS.ProcessEnv = {}
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }

    const equalsIndex = line.indexOf('=')
    if (equalsIndex <= 0) {
      continue
    }

    const key = line.slice(0, equalsIndex).trim()
    let value = line.slice(equalsIndex + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    env[key] = value
  }

  return env
}

const resolveEnv = (): NodeJS.ProcessEnv => ({
  ...loadDotEnv(resolve(repoRoot, '.env')),
  ...process.env,
})

const getLocalPostgresUser = (env: NodeJS.ProcessEnv): string =>
  env.PGUSER ??
  env.USER ??
  env.LOGNAME ??
  env.USERNAME ??
  'postgres'

const getDefaultNoDockerDatabaseUrl = (env: NodeJS.ProcessEnv): string => {
  const user = encodeURIComponent(getLocalPostgresUser(env))
  const port = env.PGPORT ?? '5432'
  const host = env.PGHOST ?? '127.0.0.1'
  // Canonical local database name, matching @nessie/config's default and the
  // api migrate scripts so the app and migration tooling never diverge.
  return `postgresql://${user}@${host}:${port}/nessie`
}

const ensureDirectories = (): void => {
  mkdirSync(paths.logsDir, { recursive: true })
}

const readState = (): LocalState | null => {
  if (!existsSync(paths.stateFile)) {
    return null
  }

  return JSON.parse(readFileSync(paths.stateFile, 'utf8')) as LocalState
}

const writeState = (state: LocalState): void => {
  mkdirSync(paths.stateDir, { recursive: true })
  writeFileSync(paths.stateFile, JSON.stringify(state, null, 2), { mode: 0o600 })
}

const removeState = (): void => {
  if (existsSync(paths.stateFile)) {
    rmSync(paths.stateFile, { force: true })
  }
}

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const resolvePackageBin = (root: string, name: 'vite' | 'prisma'): string => {
  const localRequire = createRequire(resolve(root, 'package.json'))
  const manifest = localRequire.resolve(`${name}/package.json`)
  const { bin } = localRequire(manifest) as { bin: string | Record<string, string> }
  return resolve(dirname(manifest), typeof bin === 'string' ? bin : bin[name]!)
}

const runChecked = (
  command: string,
  args: string[],
  input: {
    env?: NodeJS.ProcessEnv
    stdio?: 'ignore' | 'inherit' | 'pipe'
  } = {},
): void => {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: input.env ?? process.env,
    stdio: input.stdio ?? 'inherit',
  })

  if (result.status === 0) {
    return
  }

  const stderr = result.stderr?.toString().trim()
  const stdout = result.stdout?.toString().trim()
  throw new Error(stderr || stdout || `${command} ${args.join(' ')} failed`)
}

const parseDatabaseUrl = (databaseUrl: string): { host: string; port: number } => {
  const url = new URL(databaseUrl)
  return {
    host: url.hostname || '127.0.0.1',
    port: Number(url.port || '5432'),
  }
}

const ensureLocalDatabase = (databaseUrl: string): void => {
  const url = new URL(databaseUrl)
  const databaseName = url.pathname.replace(/^\//, '')
  const host = url.hostname || '127.0.0.1'
  const port = url.port || '5432'
  const username = decodeURIComponent(url.username || '')

  const connectionArgs = ['-h', host, '-p', port]
  if (username) {
    connectionArgs.push('-U', username)
  }

  const query = `select 1 from pg_database where datname = '${databaseName}'`
  const result = spawnSync(
    process.platform === 'win32' ? 'psql.exe' : 'psql',
    [...connectionArgs, '-d', 'postgres', '-Atqc', query],
    {
      encoding: 'utf8',
      env: process.env,
      stdio: 'pipe',
    },
  )

  if (result.status === 0 && result.stdout.trim() === '1') {
    return
  }

  runChecked(
    process.platform === 'win32' ? 'createdb.exe' : 'createdb',
    [...connectionArgs, databaseName],
    { stdio: 'ignore' },
  )
}

const canAuthenticateToDatabase = (databaseUrl: string): boolean => {
  const result = spawnSync(
    process.platform === 'win32' ? 'psql.exe' : 'psql',
    [databaseUrl, '-Atqc', 'select 1'],
    {
      encoding: 'utf8',
      env: process.env,
      stdio: 'pipe',
    },
  )

  return result.status === 0 && result.stdout.trim() === '1'
}

const canReachPostgresServer = (databaseUrl: string): boolean => {
  const url = new URL(databaseUrl)
  url.pathname = '/postgres'

  return canAuthenticateToDatabase(url.toString())
}

const wait = async (ms: number): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms)
  })

const canReachTcpPort = async (host: string, port: number): Promise<boolean> => {
  const net = await import('node:net')

  return new Promise((resolvePromise) => {
    const socket = net.createConnection({ host, port })
    const finish = (result: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolvePromise(result)
    }

    socket.setTimeout(1_500)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

const waitForTcpPort = async (
  host: string,
  port: number,
  timeoutMs = 20_000,
): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await canReachTcpPort(host, port)) {
      return
    }

    await wait(500)
  }

  throw new Error(`Timed out waiting for ${host}:${port}`)
}

export const waitForHttp = async (url: string, service?: ServiceEntry, timeoutMs = 180_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  for (let remaining = deadline - Date.now(); remaining > 0; remaining = deadline - Date.now()) {
    if (service && !isProcessAlive(service.pid)) throw new CliExpectedError(`Service exited during startup. See ${service.logFile}`)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(remaining) })
      if (response.ok || response.status === 401) {
        return
      }
    } catch {
      // Retry until timeout.
    }
    const sleepFor = Math.min(500, deadline - Date.now())
    if (sleepFor > 0) await wait(sleepFor)
  }

  throw new CliExpectedError(`Timed out waiting for ${url}`)
}

const waitForLogMatch = async (
  logFile: string,
  pattern: RegExp,
  timeoutMs = 20_000,
): Promise<string | null> => {
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  )

  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(logFile)) {
      const text = readFileSync(logFile, 'utf8')
      const matches = Array.from(text.matchAll(globalPattern))
      const lastMatch = matches.at(-1)
      if (lastMatch?.[0]) {
        return lastMatch[0]
      }
    }
    await wait(500)
  }

  return null
}

const waitForPostgresReady = async (
  databaseUrl: string,
  timeoutMs = 20_000,
): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (canAuthenticateToDatabase(databaseUrl)) {
      return
    }

    await wait(500)
  }

  throw new Error(`Timed out waiting for Postgres readiness at ${new URL(databaseUrl).host}`)
}

const LEGACY_LOCAL_DEV_SECRET = 'nessie-local-dev-secret'

export interface LocalAuthResolution {
  secret: string
  encryption?: NessieConfig['encryption']
}

export const resolveLocalAuthConfig = (
  configuredSecret: string | undefined,
  configuredEncryption: NessieConfig['encryption'],
  configPath: string,
): LocalAuthResolution => {
  const trimmed = configuredSecret?.trim()
  let existingSecret: string | undefined
  let existingEncryption: NessieConfig['encryption'] | undefined
  if (existsSync(configPath)) {
    try {
      const existing = JSON.parse(readFileSync(configPath, 'utf8')) as {
        auth?: { secret?: unknown }
        encryption?: NessieConfig['encryption']
      }
      if (typeof existing.auth?.secret === 'string') existingSecret = existing.auth.secret
      if (existing.encryption?.activeKeyVersion && existing.encryption.keys) {
        existingEncryption = existing.encryption
      }
    } catch {
      // Unreadable or malformed config file — generate a fresh secret below.
    }
  }

  const secret = trimmed && trimmed !== LEGACY_LOCAL_DEV_SECRET
    ? trimmed
    : existingSecret && existingSecret.length >= 16 && existingSecret !== LEGACY_LOCAL_DEV_SECRET
      ? existingSecret
      : randomBytes(32).toString('base64url')

  const rotatedFromLegacy =
    trimmed === LEGACY_LOCAL_DEV_SECRET || existingSecret === LEGACY_LOCAL_DEV_SECRET
  if (configuredEncryption.activeKeyVersion) {
    return { secret, encryption: configuredEncryption }
  }
  if (existingEncryption?.activeKeyVersion) {
    return { secret, encryption: existingEncryption }
  }
  if (rotatedFromLegacy) {
    // Preserve decryption of durable local DB secrets written under the old
    // default while encrypting all newly written credentials with the fresh key.
    return {
      secret,
      encryption: {
        activeKeyVersion: 'local-v2',
        keys: {
          'local-ephemeral': LEGACY_LOCAL_DEV_SECRET,
          'local-v2': secret,
        },
        legacyKey: LEGACY_LOCAL_DEV_SECRET,
      },
    }
  }
  return { secret }
}

export const resolveLocalAuthSecret = (
  configuredSecret: string | undefined,
  configPath: string,
): string => resolveLocalAuthConfig(configuredSecret, { keys: {} }, configPath).secret

const buildLocalConfig = (
  mode: LaunchMode,
  env: NodeJS.ProcessEnv,
  bindHost: string = LOOPBACK_BIND_HOST,
): NessieConfig => {
  const baseConfig = loadConfig({
    argv: [],
    cwd: repoRoot,
    env: {
      DATABASE_URL: env.DATABASE_URL ?? getDefaultNoDockerDatabaseUrl(env),
      ...env,
    },
  })
  const resolvedAuth = resolveLocalAuthConfig(
    baseConfig.auth.secret,
    baseConfig.encryption,
    paths.configPath,
  )

  const config: NessieConfig = {
    ...baseConfig,
    api: {
      ...baseConfig.api,
      host: bindHost,
      port: API_PORT,
      trustedProxyHops: baseConfig.api.trustedProxyHops,
    },
    auth: {
      ...baseConfig.auth,
      autoRedirectToSso: false,
      secret: resolvedAuth.secret,
      providers: [],
    },
    ...(resolvedAuth.encryption ? { encryption: resolvedAuth.encryption } : {}),
    database: {
      ...baseConfig.database,
      url: mode === 'docker' ? DOCKER_DB_URL : baseConfig.database.url,
    },
    mode: 'local',
    queue: {
      provider: 'local',
    },
  }

  return config
}

const getServiceLogFile = (service: ServiceName): string =>
  resolve(paths.logsDir, `${service}.log`)

export const spawnDetachedService = async (
  service: ServiceName,
  cwd: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  logFile = getServiceLogFile(service),
): Promise<ServiceEntry> => {
  rmSync(logFile, { force: true })
  const logHandle = openSync(logFile, 'w')
  try {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      env,
      stdio: ['ignore', logHandle, logHandle],
    })
    await once(child, 'spawn')
    if (!child.pid) throw new CliExpectedError(`Failed to start ${service}`)
    child.unref()
    return { logFile, pid: child.pid }
  } catch (error) {
    if (error instanceof CliExpectedError) throw error
    throw new CliExpectedError(`Failed to start ${service}`, { cause: error })
  } finally {
    closeSync(logHandle)
  }
}

const stopProcessGroup = (pid: number): void => {
  if (!isProcessAlive(pid)) {
    return
  }

  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    process.kill(pid, 'SIGTERM')
  }
}

const runDockerCompose = (
  args: string[],
  env: NodeJS.ProcessEnv,
  stdio: 'ignore' | 'inherit' | 'pipe' = 'inherit',
): void => {
  runChecked(
    process.platform === 'win32' ? 'docker.exe' : 'docker',
    ['compose', '-f', paths.composeFile, '-p', 'nessie-local', ...args],
    { env, stdio },
  )
}

const resolveLaunchMode = (
  args: string[],
  dockerAvailable: boolean,
): LaunchMode => {
  if (args.includes('--docker')) {
    return 'docker'
  }

  if (args.includes('--no-docker')) {
    return 'no-docker'
  }

  return dockerAvailable ? 'docker' : 'no-docker'
}

const renderDoctor = (summary: DoctorSummary): void => {
  const capabilities = deriveRuntimeCapabilities(summary.config)

  console.log(`repo: ${summary.paths.repoRoot}`)
  console.log(`pnpm: ${summary.pnpmAvailable ? 'ok' : 'missing'}`)
  console.log(`docker: ${summary.dockerAvailable ? 'ok' : 'missing'}`)
  console.log(`postgres (${new URL(summary.config.database.url).host}): ${summary.postgresReady ? 'ok' : 'not ready'}`)
  console.log(`model provider: ${capabilities.hasModelProvider ? 'ok' : 'missing api key'}`)
  console.log(`object storage: ${summary.config.storage.provider}`)
  console.log(`recommended mode: ${summary.dockerAvailable ? 'docker' : 'no-docker'}`)

  if (!summary.postgresReady) {
    console.log(
      'guidance: start Postgres with access for the current user, set DATABASE_URL, or use `nessie local up --docker`.',
    )
  }

  if (!capabilities.hasModelProvider) {
    console.log('guidance: set OPENAI_CHAT_API_KEY, OPENAI_API_KEY, or MINIMAX_API_KEY.')
  }
}

const collectDoctorSummary = async (): Promise<DoctorSummary> => {
  const env = resolveEnv()
  const pnpmAvailable =
    (process.platform === 'win32'
      ? spawnSync('where.exe', ['pnpm.cmd'], { stdio: 'ignore' })
      : spawnSync('pnpm', ['--version'], { stdio: 'ignore' })).status === 0
  const dockerAvailable =
    spawnSync(
      process.platform === 'win32' ? 'docker.exe' : 'docker',
      ['compose', 'version'],
      { stdio: 'ignore' },
    ).status === 0

  const config = buildLocalConfig('no-docker', env)
  const postgresReady = canReachPostgresServer(config.database.url)

  return {
    config,
    dockerAvailable,
    env,
    paths,
    postgresReady,
    pnpmAvailable,
  }
}

const openBrowser = (url: string): void => {
  if (process.env.CI) {
    return
  }

  const commands: Array<[string, string[]]> =
    process.platform === 'darwin'
      ? [['open', [url]]]
      : process.platform === 'win32'
        ? [['cmd', ['/c', 'start', '', url]]]
        : [['xdg-open', [url]]]

  for (const [command, args] of commands) {
    const result = spawnSync(command, args, {
      stdio: 'ignore',
    })
    if (result.status === 0) {
      return
    }
  }
}

const printStatus = (state: LocalState): void => {
  console.log(`mode: ${state.mode}`)
  console.log(`started: ${state.startedAt}`)
  console.log(`api: ${state.apiUrl}`)
  console.log(`admin: ${state.adminUrl}`)
  if (state.bindHost === LAN_BIND_HOST) {
    for (const address of resolveLanAddresses()) {
      console.log(`lan api: http://${address}:${API_PORT}`)
      console.log(`lan admin: http://${address}:${ADMIN_PORT}`)
    }
  }

  for (const [service, entry] of Object.entries(state.services)) {
    console.log(
      `${service}: ${isProcessAlive(entry.pid) ? 'running' : 'stopped'} ` +
      `(pid ${entry.pid}, log ${entry.logFile})`,
    )
  }
  if (!state.services.worker) console.log(`worker: embedded in api (pid ${state.services.api.pid})`)
}

const downLocalStack = (
  state: LocalState | null,
  env: NodeJS.ProcessEnv,
  keepState = false,
): void => {
  if (state) {
    writeFileSync(lastLaunchFile, JSON.stringify({ mode: state.mode, databaseUrl: state.databaseUrl }), { mode: 0o600 })
    for (const service of Object.values(state.services)) {
      stopProcessGroup(service.pid)
    }
  }

  const mode = state?.mode
  if (mode === 'docker') {
    runDockerCompose(['down', '--remove-orphans'], env)
  }

  if (!keepState) {
    removeState()
  }
}

const pruneStaleState = (state: LocalState | null): LocalState | null => {
  if (!state) {
    return null
  }

  const statuses = Object.values(state.services).map((service) =>
    isProcessAlive(service.pid),
  )

  if (statuses.every(Boolean)) {
    return state
  }

  if (statuses.some(Boolean)) {
    downLocalStack(state, resolveEnv(), true)
  }

  removeState()
  return null
}

const tailLogFile = async (filePath: string, follow: boolean): Promise<void> => {
  if (!existsSync(filePath)) {
    throw new Error(`Log file not found: ${filePath}`)
  }

  const initialSize = statSync(filePath).size
  const startOffset = Math.max(0, initialSize - LOG_TAIL_BYTES)
  const initialContents = readFileSync(filePath, 'utf8').slice(startOffset)
  process.stdout.write(initialContents)

  if (!follow) {
    return
  }

  let offset = initialSize
  await new Promise<void>((resolvePromise) => {
    const watcher = watch(filePath, () => {
      const nextSize = statSync(filePath).size
      if (nextSize <= offset) {
        return
      }

      const contents = readFileSync(filePath, 'utf8')
      process.stdout.write(contents.slice(offset))
      offset = nextSize
    })

    const shutdown = () => {
      watcher.close()
      resolvePromise()
    }

    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  })
}

const upLocalStack = async (args: string[]): Promise<void> => {
  const doctor = await collectDoctorSummary()
  if (!doctor.pnpmAvailable) {
    throw new Error('pnpm is required to start the local stack.')
  }

  const mode = resolveLaunchMode(args, doctor.dockerAvailable)
  const bindHost = resolveBindHost(args)
  const env = resolveEnv()
  const existingState = pruneStaleState(readState())
  if (existingState) {
    printStatus(existingState)
    return
  }

  ensureDirectories()
  const config = buildLocalConfig(mode, env, bindHost)
  const capabilities = deriveRuntimeCapabilities(config)
  if (!capabilities.hasModelProvider) {
    throw new Error('Model API key is missing. Run `nessie local doctor` for guidance.')
  }

  if (config.storage.provider === 'filesystem' && config.storage.localPath) {
    await recoverLocalUploads(paths.storageDir, resolve(repoRoot, config.storage.localPath))
    config.storage.localPath = resolve(repoRoot, config.storage.localPath)
  }
  writeFileSync(paths.configPath, JSON.stringify(config, null, 2), { mode: 0o600 })

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: config.database.url,
    ...(config.storage.provider === 'filesystem' ? { NESSIE_STORAGE_LOCAL_PATH: config.storage.localPath } : {}),
    NESSIE_API_PORT: String(API_PORT),
    NESSIE_ADMIN_PORT: String(ADMIN_PORT),
    NESSIE_CONFIG_PATH: paths.configPath,
  }

  let dockerStarted = false

  try {
    if (mode === 'docker') {
      if (!doctor.dockerAvailable) {
        throw new Error('Docker Compose is not available.')
      }

      runDockerCompose(['up', '-d', 'postgres'], childEnv)
      dockerStarted = true
      await waitForTcpPort('127.0.0.1', DOCKER_POSTGRES_PORT)
      await waitForPostgresReady(DOCKER_DB_URL)
    } else {
      const { host, port } = parseDatabaseUrl(config.database.url)
      const postgresReachable = await canReachTcpPort(host, port)
      if (!postgresReachable) {
        throw new Error(
          `Postgres is not reachable at ${new URL(config.database.url).host}. ` +
          'Start Postgres or use `nessie local up --docker`.',
        )
      }

      ensureLocalDatabase(config.database.url)
    }

    runChecked(
      process.execPath,
      [resolvePackageBin(paths.apiRoot, 'prisma'), 'migrate', 'deploy', '--schema', resolve(paths.apiRoot, 'prisma/schema.prisma')],
      { env: childEnv },
    )
  } catch (error) {
    if (dockerStarted) {
      runDockerCompose(['down', '--remove-orphans'], childEnv)
    }
    throw error
  }

  let services: LocalState['services']
  let admin: ServiceEntry | undefined
  try {
    admin = await spawnDetachedService(
      'admin',
      paths.adminRoot,
      process.execPath,
      [resolvePackageBin(paths.adminRoot, 'vite'), '--host', bindHost, '--port', String(ADMIN_PORT), '--strictPort'],
      childEnv,
    )
    const api = await spawnDetachedService(
      'api',
      paths.apiRoot,
      process.execPath,
      ['--import', 'tsx', 'src/index.ts'],
      childEnv,
    )
    services = { admin, api }
  } catch (error) {
    if (admin) stopProcessGroup(admin.pid)
    if (dockerStarted) runDockerCompose(['down', '--remove-orphans'], childEnv)
    throw error
  }

  const state: LocalState = {
    adminUrl: `http://127.0.0.1:${ADMIN_PORT}`,
    apiUrl: `http://127.0.0.1:${API_PORT}`,
    bindHost,
    composeFile: paths.composeFile,
    configPath: paths.configPath,
    databaseUrl: config.database.url,
    logsDir: paths.logsDir,
    mode,
    services,
    startedAt: new Date().toISOString(),
    stateDir: paths.stateDir,
    version: STATE_VERSION,
  }

  try {
    writeState(state)
    await waitForHttp(`${state.apiUrl}/api/auth/providers`, state.services.api)
    await waitForHttp(`${state.adminUrl}/login`, state.services.admin)
  } catch (error) {
    downLocalStack(state, childEnv)
    throw error
  }

  console.log(`api: ${state.apiUrl}`)
  console.log(`admin: ${state.adminUrl}`)
  if (state.bindHost === LAN_BIND_HOST) {
    for (const address of resolveLanAddresses()) {
      console.log(`lan api: http://${address}:${API_PORT}`)
      console.log(`lan admin: http://${address}:${ADMIN_PORT}`)
    }
  }

  const bootstrapUrl = await waitForLogMatch(
    state.services.api.logFile,
    /http:\/\/[^\s]+\/admin\/bootstrap\?token=[^\s]+/,
    5_000,
  )
  if (bootstrapUrl) {
    console.log('bootstrap:')
    console.log(bootstrapUrl)
  }

  if (!args.includes('--no-open')) {
    openBrowser(state.adminUrl)
  }
}

const resetLocalData = async (args: string[]): Promise<void> => {
  if (!args.includes('--yes')) {
    throw new Error('Reset is destructive. Re-run with `nessie local reset --yes`.')
  }

  const env = resolveEnv()
  const state = readState()
  downLocalStack(state, env)

  // Down removes PIDs. Keep the database it actually ran, even if a later
  // shell points DATABASE_URL at a different installation.
  const lastLaunch = state ?? (existsSync(lastLaunchFile)
    ? JSON.parse(readFileSync(lastLaunchFile, 'utf8')) as Pick<LocalState, 'mode' | 'databaseUrl'> : null)
  const previousConfig = !lastLaunch && existsSync(paths.configPath)
    ? JSON.parse(readFileSync(paths.configPath, 'utf8')) as NessieConfig : null
  const mode = lastLaunch?.mode ?? (previousConfig?.database.url === DOCKER_DB_URL ? 'docker' : 'no-docker')
  const databaseUrl = lastLaunch?.databaseUrl ?? previousConfig?.database.url
    ?? buildLocalConfig(mode, env).database.url
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: databaseUrl,
    NESSIE_CONFIG_PATH: paths.configPath,
  }

  if (mode === 'no-docker') {
    runChecked(
      process.execPath,
      [
        resolvePackageBin(paths.apiRoot, 'prisma'),
        'migrate',
        'reset',
        '--force',
        '--skip-generate',
        '--schema',
        resolve(paths.apiRoot, 'prisma/schema.prisma'),
      ],
      { env: childEnv },
    )
  } else {
    runDockerCompose(['down', '--remove-orphans', '--volumes'], childEnv)
  }

  // A shared or explicitly configured blob store may contain another installation's files.
  for (const service of ['admin', 'api', 'worker'] as const) {
    rmSync(getServiceLogFile(service), { force: true })
  }
  rmSync(lastLaunchFile, { force: true })
  rmSync(paths.configPath, { force: true })
  removeState()

  console.log('Local Nessie state reset.')
}

export const runLocalCommand = async (args: string[]): Promise<void> => {
  const [command, ...rest] = args

  switch (command) {
    case 'up':
      await upLocalStack(rest)
      return
    case 'down': {
      const env = resolveEnv()
      downLocalStack(readState(), env)
      console.log('Local Nessie stack stopped.')
      return
    }
    case 'status': {
      const state = readState()
      if (!state) {
        console.log('Local Nessie stack is stopped.')
        return
      }

      printStatus(state)
      return
    }
    case 'logs': {
      const state = readState()
      if (!state) {
        throw new Error('Local Nessie stack is not running.')
      }

      const service = (rest.find((arg) => !arg.startsWith('--')) ?? 'api') as
        | ServiceName
        | 'postgres'
      const follow = !rest.includes('--no-follow')

      if (service === 'postgres') {
        if (state.mode !== 'docker') {
          throw new Error('Postgres logs are only available when the local stack is running in docker mode.')
        }

        runDockerCompose(
          ['logs', ...(follow ? ['--follow'] : []), 'postgres'],
          resolveEnv(),
        )
        return
      }

      const entry = state.services[service] ?? (service === 'worker' ? state.services.api : undefined)
      if (!entry) throw new Error('Unknown local service.')
      await tailLogFile(entry.logFile, follow)
      return
    }
    case 'doctor':
      renderDoctor(await collectDoctorSummary())
      return
    case 'recover-uploads': {
      if (rest.length !== 1 || !rest[0]) throw new Error('Usage: nessie local recover-uploads <legacy-storage-directory>')
      const config = buildLocalConfig('no-docker', resolveEnv())
      if (config.storage.provider !== 'filesystem' || !config.storage.localPath) {
        throw new Error('Upload recovery requires a configured local filesystem store.')
      }
      if (!existsSync(rest[0])) throw new Error('The legacy upload directory does not exist.')
      await recoverLocalUploads(resolve(rest[0]), resolve(repoRoot, config.storage.localPath))
      console.log('Local upload recovery complete.')
      return
    }
    case 'reset':
      await resetLocalData(rest)
      return
    default:
      throw new Error(`Unknown local command: ${command ?? '(missing)'}`)
  }
}
