import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, type NessieConfig } from '@nessie/config'

export type LaunchMode = 'docker' | 'no-docker'
export type ServiceName = 'admin' | 'api' | 'worker'

export type LocalState = {
  adminUrl: string
  apiUrl: string
  composeFile: string
  configPath: string
  databaseUrl: string
  logsDir: string
  mode: LaunchMode
  services: Record<
    ServiceName,
    {
      logFile: string
      pid: number
    }
  >
  startedAt: string
  stateDir: string
  version: 1
}

export type LocalPaths = {
  adminRoot: string
  apiRoot: string
  composeFile: string
  configPath: string
  dockerDataDir: string
  logsDir: string
  repoRoot: string
  stateDir: string
  stateFile: string
  storageDir: string
  workerRoot: string
}

export const API_PORT = 5454
export const ADMIN_PORT = 4173
export const LOOPBACK_BIND_HOST = '127.0.0.1'
export const LAN_BIND_HOST = '0.0.0.0'
export const DOCKER_POSTGRES_PORT = 55432

export const resolveBindHost = (args: string[]): string =>
  args.includes('--lan') ? LAN_BIND_HOST : LOOPBACK_BIND_HOST

export const resolveLanAddresses = (
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string[] => {
  const addresses: string[] = []
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) {
        addresses.push(entry.address)
      }
    }
  }
  return Array.from(new Set(addresses)).sort()
}
export const STATE_VERSION = 1 as const
export const DOCKER_DB_URL = `postgresql://nessie:nessie@127.0.0.1:${DOCKER_POSTGRES_PORT}/nessie`

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

const buildPaths = (): LocalPaths => {
  const stateDir = resolve(repoRoot, '.nessie', 'local')
  return {
    adminRoot: resolve(repoRoot, 'admin'),
    apiRoot: resolve(repoRoot, 'api'),
    composeFile: resolve(repoRoot, 'infrastructure', 'compose', 'docker-compose.yml'),
    configPath: resolve(stateDir, 'nessie.config.json'),
    dockerDataDir: resolve(repoRoot, '.nessie', 'docker', 'postgres'),
    logsDir: resolve(stateDir, 'logs'),
    repoRoot,
    stateDir,
    stateFile: resolve(stateDir, 'state.json'),
    storageDir: resolve(repoRoot, '.nessie', 'storage'),
    workerRoot: resolve(repoRoot, 'worker'),
  }
}

export const paths = buildPaths()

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

export const resolveEnv = (): NodeJS.ProcessEnv => ({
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

export const ensureDirectories = (): void => {
  mkdirSync(paths.logsDir, { recursive: true })
  mkdirSync(paths.storageDir, { recursive: true })
  mkdirSync(paths.dockerDataDir, { recursive: true })
}

export const readState = (): LocalState | null => {
  if (!existsSync(paths.stateFile)) {
    return null
  }

  return JSON.parse(readFileSync(paths.stateFile, 'utf8')) as LocalState
}

export const writeState = (state: LocalState): void => {
  mkdirSync(paths.stateDir, { recursive: true })
  writeFileSync(paths.stateFile, JSON.stringify(state, null, 2))
}

export const removeState = (): void => {
  if (existsSync(paths.stateFile)) {
    rmSync(paths.stateFile, { force: true })
  }
}

export const createGeneratedConfig = (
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
      secret: baseConfig.auth.secret ?? randomBytes(32).toString('base64url'),
      providers: [],
    },
    database: {
      ...baseConfig.database,
      url: mode === 'docker' ? DOCKER_DB_URL : baseConfig.database.url,
    },
    mode: 'local',
    queue: {
      provider: 'local',
    },
    storage: {
      ...baseConfig.storage,
      bucket: undefined,
      localPath: paths.storageDir,
      provider: 'filesystem',
    },
  }

  writeFileSync(paths.configPath, JSON.stringify(config, null, 2))
  return config
}
