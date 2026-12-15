import { spawn, spawnSync } from 'node:child_process'
import { closeSync, openSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { deriveRuntimeCapabilities, type NessieConfig } from '@nessie/config'
import { CliExpectedError, isMissingExecutable } from './expected-error.js'
import {
  ADMIN_PORT, API_PORT, DOCKER_DB_URL, DOCKER_POSTGRES_PORT, LAN_BIND_HOST, STATE_VERSION,
  createGeneratedConfig, ensureDirectories, paths, readState, removeState, repoRoot, resolveEnv, writeState,
  type LaunchMode, type LocalPaths, type LocalState, type ServiceName,
} from './local-config.js'
import { tailLogFile, waitForLogMatch } from './local-logs.js'
import {
  canReachPostgresServer, canReachTcpPort, databaseAddress, ensureLocalDatabase, parseDatabaseUrl,
  waitForPostgresReady, waitForTcpPort,
} from './local-postgres.js'
import { getPnpmCommand, resolveLocalBin, runChecked, runDockerCompose } from './local-subprocess.js'

type DoctorSummary = {
  config: NessieConfig
  dockerAvailable: boolean
  env: NodeJS.ProcessEnv
  paths: LocalPaths
  postgresReady: boolean
  pnpmAvailable: boolean
}

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const wait = async (ms: number): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms)
  })

export const waitForHttp = async (url: string, timeoutMs = 20_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  for (let remaining = deadline - Date.now(); remaining > 0; remaining = deadline - Date.now()) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(remaining) })
      void response.body?.cancel().catch(() => {})
      if (response.ok || response.status === 401) {
        return
      }
    } catch {
      // Retry until timeout.
    }
    const delay = Math.min(500, deadline - Date.now())
    if (delay > 0) await wait(delay)
  }

  throw new CliExpectedError(`Timed out waiting for ${url}`)
}

const getServiceLogFile = (service: ServiceName): string =>
  resolve(paths.logsDir, `${service}.log`)

export const spawnDetachedService = async (
  service: ServiceName,
  logFile: string,
  cwd: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ logFile: string; pid: number }> => {
  rmSync(logFile, { force: true })
  const logHandle = openSync(logFile, 'w')
  try {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      env,
      windowsHide: true,
      stdio: ['ignore', logHandle, logHandle],
    })
    return await new Promise((resolve, reject) => {
      child.on('error', (error) => {
        reject(isMissingExecutable(error) ? new CliExpectedError(`Executable missing for ${service}`) : error)
      })
      child.once('spawn', () => {
        if (child.pid === undefined) {
          reject(new Error(`Failed to start ${service}`))
          return
        }
        child.unref()
        resolve({ logFile, pid: child.pid })
      })
    })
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
  const postgresAddress = databaseAddress(summary.config.database.url)

  console.log(`repo: ${summary.paths.repoRoot}`)
  console.log(`pnpm: ${summary.pnpmAvailable ? 'ok' : 'missing'}`)
  console.log(`docker: ${summary.dockerAvailable ? 'ok' : 'missing'}`)
  console.log(`postgres (${postgresAddress}): ${summary.postgresReady ? 'ok' : 'not ready'}`)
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
    throw new CliExpectedError('pnpm is required to start the local stack.')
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
  const capabilities = deriveRuntimeCapabilities(config)
  if (!capabilities.hasModelProvider) {
    throw new CliExpectedError('Model API key is missing. Run `nessie local doctor` for guidance.')
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: config.database.url,
    NESSIE_API_PORT: String(API_PORT),
    NESSIE_CONFIG_PATH: paths.configPath,
  }

  let dockerStarted = false
  const startedPids: number[] = []
  const startService = async (service: ServiceName, cwd: string, command: string, args: string[]) => {
    const result = await spawnDetachedService(service, getServiceLogFile(service), cwd, command, args, childEnv)
    startedPids.push(result.pid)
    return result
  }
  let services: LocalState['services']

  try {
    if (mode === 'docker') {
      if (!doctor.dockerAvailable) {
        throw new CliExpectedError('Docker Compose is not available.')
      }

      runDockerCompose(['up', '-d', 'postgres'], childEnv)
      dockerStarted = true
      await waitForTcpPort('127.0.0.1', DOCKER_POSTGRES_PORT)
      await waitForPostgresReady(DOCKER_DB_URL)
    } else {
      const { host, port } = parseDatabaseUrl(config.database.url)
      const postgresReachable = await canReachTcpPort(host, port)
      if (!postgresReachable) {
        throw new CliExpectedError(
          `Postgres is not reachable at ${host}:${port}. ` +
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

    services = {
      admin: await startService(
        'admin', paths.adminRoot, resolveLocalBin(paths.adminRoot, 'vite'),
        ['--host', LAN_BIND_HOST, '--port', String(ADMIN_PORT)],
      ),
      api: await startService('api', paths.apiRoot, resolveLocalBin(repoRoot, 'tsx'), ['src/index.ts']),
      worker: await startService('worker', paths.workerRoot, resolveLocalBin(repoRoot, 'tsx'), ['src/index.ts']),
    }
  } catch (error) {
    for (const pid of startedPids) stopProcessGroup(pid)
    if (dockerStarted) {
      runDockerCompose(['down', '--remove-orphans'], childEnv)
    }
    throw error
  }

  const state: LocalState = {
    adminUrl: `http://127.0.0.1:${ADMIN_PORT}`,
    apiUrl: `http://127.0.0.1:${API_PORT}`,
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

  writeState(state)

  try {
    await waitForHttp(`${state.apiUrl}/api/auth/providers`)
    await waitForHttp(`${state.adminUrl}/login`)
    const workerReady = await waitForLogMatch(
      state.services.worker.logFile,
      /"status": "ready"/,
    )
    if (!workerReady) {
      throw new CliExpectedError('Timed out waiting for worker readiness log entry.')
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
    throw new CliExpectedError('Reset is destructive. Re-run with `nessie local reset --yes`.')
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

  rmSync(paths.logsDir, { force: true, recursive: true })
  rmSync(paths.storageDir, { force: true, recursive: true })
  rmSync(paths.dockerDataDir, { force: true, recursive: true })
  rmSync(paths.configPath, { force: true })
  rmSync(paths.stateDir, { force: true, recursive: true })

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
        throw new CliExpectedError('Local Nessie stack is not running.')
      }

      const service = rest.find((arg) => !arg.startsWith('--')) ?? 'api'
      if (service !== 'api' && service !== 'worker' && service !== 'admin' && service !== 'postgres') {
        throw new CliExpectedError('Usage: nessie local logs [api|worker|admin|postgres] [--no-follow]')
      }
      const follow = !rest.includes('--no-follow')

      if (service === 'postgres') {
        if (state.mode !== 'docker') {
          throw new CliExpectedError('Postgres logs are only available when the local stack is running in docker mode.')
        }

        runDockerCompose(
          ['logs', ...(follow ? ['--follow'] : []), 'postgres'],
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
    case 'reset':
      await resetLocalData(rest)
      return
    default:
      throw new CliExpectedError(`Unknown local command: ${command ?? '(missing)'}`)
  }
}
