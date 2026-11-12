import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { assertPlainPath } from './local-private-state.js'
import { migrateLegacyStorageOnce, migrateLocalStorage } from './local-storage.js'
import { deriveRuntimeCapabilities } from '@nessie/config'
import { API_PORT, ADMIN_PORT, LAN_BIND_HOST, DOCKER_POSTGRES_PORT, DOCKER_DB_URL,
  STATE_VERSION, paths, repoRoot, resolveEnv, ensureDirectories, readState,
  writeState, removeState, createGeneratedConfig,
  type LocalState, type DoctorSummary, type LaunchMode, type ServiceName } from './local-config.js'
import { getPnpmCommand, runChecked, isProcessAlive, stopProcessGroup, resolveLocalBin,
  spawnDetachedService, canReachTcpPort, waitForTcpPort, waitForHttp,
  waitForLogMatch, tailLogFile, streamCommandLogs } from './local-process.js'
import { canReachPostgresServer, parseDatabaseUrl, ensureLocalDatabase,
  waitForPostgresReady, databaseIdentity } from './local-database.js'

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

export const renderDoctor = (summary: DoctorSummary): void => {
  const capabilities = deriveRuntimeCapabilities(summary.config)

  console.log(`repo: ${summary.paths.repoRoot}`)
  console.log(`pnpm: ${summary.pnpmAvailable ? 'ok' : 'missing'}`)
  console.log(`docker: ${summary.dockerAvailable ? 'ok' : 'missing'}`)
  console.log(`postgres (${databaseIdentity(summary.config.database.url)}): ${summary.postgresReady ? 'ok' : 'not ready'}`)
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
    spawnSync(getPnpmCommand(), ['--version'], { stdio: 'ignore' }).status === 0
  const dockerAvailable =
    spawnSync(
      process.platform === 'win32' ? 'docker.exe' : 'docker',
      ['compose', 'version'],
      { stdio: 'ignore' },
    ).status === 0

  ensureDirectories()

  const config = createGeneratedConfig('no-docker', env)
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

  for (const [service, entry] of Object.entries(state.services) as Array<
    [ServiceName, LocalState['services'][ServiceName]]
  >) {
    console.log(
      `${service}: ${isProcessAlive(entry.pid) ? 'running' : 'stopped'} ` +
      `(pid ${entry.pid}, log ${entry.logFile})`,
    )
  }
}

const downLocalStack = (
  state: LocalState | null,
  env: NodeJS.ProcessEnv,
  keepState = false,
): void => {
  if (state) {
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

const upLocalStack = async (args: string[]): Promise<void> => {
  const doctor = await collectDoctorSummary()
  if (!doctor.pnpmAvailable) {
    throw new Error('pnpm is required to start the local stack.')
  }

  const mode = resolveLaunchMode(args, doctor.dockerAvailable)
  const env = resolveEnv()
  const existingState = pruneStaleState(readState())
  if (existingState) {
    printStatus(existingState)
    return
  }

  ensureDirectories()
  const config = createGeneratedConfig(mode, env)
  const legacyStorage = resolve(repoRoot, '.nessie', 'storage')
  if (existsSync(legacyStorage) && readdirSync(legacyStorage).length > 0) {
    console.log(`Uploads copied: ${migrateLegacyStorageOnce(legacyStorage, config.storage.localPath!)}`)
  }
  const capabilities = deriveRuntimeCapabilities(config)
  if (!capabilities.hasModelProvider) {
    throw new Error('Model API key is missing. Run `nessie local doctor` for guidance.')
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: config.database.url,
    NESSIE_API_PORT: String(API_PORT),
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
          `Postgres is not reachable at ${databaseIdentity(config.database.url)}. ` +
          'Start Postgres or use `nessie local up --docker`.',
        )
      }

      ensureLocalDatabase(config.database.url)
    }

    runChecked(
      getPnpmCommand(),
      ['--filter', '@nessie/api', 'prisma:migrate:deploy'],
      { env: childEnv },
    )
  } catch (error) {
    if (dockerStarted) {
      runDockerCompose(['down', '--remove-orphans'], childEnv)
    }
    throw error
  }

  const services: LocalState['services'] = {
    admin: spawnDetachedService(
      'admin',
      paths.adminRoot,
      resolveLocalBin(paths.adminRoot, 'vite'),
      ['--host', LAN_BIND_HOST, '--port', String(ADMIN_PORT)],
      childEnv,
    ),
    api: spawnDetachedService(
      'api',
      paths.apiRoot,
      resolveLocalBin(repoRoot, 'tsx'),
      ['src/index.ts'],
      childEnv,
    ),
    worker: spawnDetachedService(
      'worker',
      paths.workerRoot,
      resolveLocalBin(repoRoot, 'tsx'),
      ['src/index.ts'],
      childEnv,
    ),
  }

  const state: LocalState = {
    adminUrl: `http://127.0.0.1:${ADMIN_PORT}`,
    apiUrl: `http://127.0.0.1:${API_PORT}`,
    composeFile: paths.composeFile,
    configPath: paths.configPath,
    logsDir: paths.logsDir,
    mode,
    services,
    startedAt: new Date().toISOString(),
    stateDir: paths.stateDir,
    version: STATE_VERSION,
  }

  writeState(state)

  try {
    await waitForHttp(`${state.apiUrl}/api/auth/providers`)
    await waitForHttp(`${state.adminUrl}/login`)
    const workerReady = await waitForLogMatch(
      state.services.worker.logFile,
      /"status": "ready"/,
    )
    if (!workerReady) {
      throw new Error('Timed out waiting for worker readiness log entry.')
    }
  } catch (error) {
    downLocalStack(state, childEnv)
    throw error
  }

  console.log(`api: ${state.apiUrl}`)
  console.log(`admin: ${state.adminUrl}`)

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

  const mode = state?.mode ?? 'no-docker'
  const config = createGeneratedConfig(mode, env)
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: config.database.url,
    NESSIE_CONFIG_PATH: paths.configPath,
  }

  if (mode === 'no-docker') {
    runChecked(
      getPnpmCommand(),
      [
        '--filter',
        '@nessie/api',
        'exec',
        'prisma',
        'migrate',
        'reset',
        '--force',
        '--skip-generate',
        '--schema',
        'prisma/schema.prisma',
      ],
      { env: childEnv },
    )
  } else {
    runDockerCompose(['down', '--remove-orphans', '--volumes'], childEnv)
  }

  assertPlainPath(paths.stateDir)
  rmSync(paths.logsDir, { force: true, recursive: true })
  rmSync(paths.configPath, { force: true })
  rmSync(paths.stateDir, { force: true, recursive: true })

  console.log('Local Nessie database and launcher state reset. Shared uploads and install keys were preserved.')
}

export const runLocalCommand = async (args: string[]): Promise<void> => {
  resolveEnv() // Register .env secrets before any diagnostic or log output.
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

        await streamCommandLogs(
          process.platform === 'win32' ? 'docker.exe' : 'docker',
          ['compose', '-f', paths.composeFile, '-p', 'nessie-local',
            'logs', ...(follow ? ['--follow'] : []), 'postgres'],
          resolveEnv(),
        )
        return
      }

      await tailLogFile(state.services[service].logFile, follow)
      return
    }
    case 'doctor':
      renderDoctor(await collectDoctorSummary())
      return
    case 'migrate-storage': {
      const config = createGeneratedConfig('no-docker', resolveEnv())
      const source = rest[0] ?? resolve(repoRoot, '.nessie', 'storage')
      console.log(`Uploads copied: ${migrateLocalStorage(source, config.storage.localPath!)}`)
      return
    }
    case 'reset':
      await resetLocalData(rest)
      return
    default:
      throw new Error(`Unknown local command: ${command ?? '(missing)'}`)
  }
}
