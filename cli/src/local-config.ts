import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { ensurePrivateDirectory, loadInstallKeys, writePrivateFile, type InstallKeys } from './local-private-state.js'
import { assertExternalStorage } from './local-storage.js'
import { registerDiagnosticSecret } from './diagnostics.js'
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
  logsDir: string
  repoRoot: string
  stateDir: string
  stateFile: string
  workerRoot: string
}

export type DoctorSummary = {
  config: NessieConfig
  dockerAvailable: boolean
  env: NodeJS.ProcessEnv
  paths: LocalPaths
  postgresReady: boolean
  pnpmAvailable: boolean
}

export const API_PORT = 5454
export const ADMIN_PORT = 4173
export const LAN_BIND_HOST = '0.0.0.0'
export const DOCKER_POSTGRES_PORT = 55432
export const STATE_VERSION = 1 as const
export const DOCKER_DB_URL = `postgresql://nessie:nessie@127.0.0.1:${DOCKER_POSTGRES_PORT}/nessie`

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export const buildPaths = (): LocalPaths => {
  const stateDir = resolve(homedir(), '.nessie', 'launchers',
    createHash('sha256').update(repoRoot).digest('hex'))
  return {
    adminRoot: resolve(repoRoot, 'admin'),
    apiRoot: resolve(repoRoot, 'api'),
    composeFile: resolve(repoRoot, 'infrastructure', 'compose', 'docker-compose.yml'),
    configPath: resolve(stateDir, 'nessie.config.json'),
    logsDir: resolve(stateDir, 'logs'),
    repoRoot,
    stateDir,
    stateFile: resolve(stateDir, 'state.json'),
    workerRoot: resolve(repoRoot, 'worker'),
  }
}

export const paths = buildPaths()

export const loadDotEnv = (filePath: string): NodeJS.ProcessEnv => {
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

export const resolveEnv = (): NodeJS.ProcessEnv => {
  const env = { ...loadDotEnv(resolve(repoRoot, '.env')), ...process.env }
  for (const [key, value] of Object.entries(env)) {
    if (/DATABASE_URL|NESSIE_DB_URL|SECRET|PASSWORD|TOKEN|API_KEY/.test(key)) registerDiagnosticSecret(value)
  }
  return env
}

export const getLocalPostgresUser = (env: NodeJS.ProcessEnv): string =>
  env.PGUSER ??
  env.USER ??
  env.LOGNAME ??
  env.USERNAME ??
  'postgres'

export const getDefaultNoDockerDatabaseUrl = (env: NodeJS.ProcessEnv): string => {
  const user = encodeURIComponent(getLocalPostgresUser(env))
  const port = env.PGPORT ?? '5432'
  const host = env.PGHOST ?? '127.0.0.1'
  // Canonical local database name, matching @nessie/config's default and the
  // api migrate scripts so the app and migration tooling never diverge.
  return `postgresql://${user}@${host}:${port}/nessie`
}

export const ensureDirectories = (): void => {
  ensurePrivateDirectory(paths.stateDir)
  ensurePrivateDirectory(paths.logsDir)
}

export const readState = (): LocalState | null => {
  const file = existsSync(paths.stateFile) ? paths.stateFile : resolve(repoRoot, '.nessie', 'local', 'state.json')
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as LocalState
}

export const writeState = (state: LocalState): void => {
  writePrivateFile(paths.stateFile, JSON.stringify(state, null, 2))
}

export const removeState = (): void => {
  for (const file of [paths.stateFile, resolve(repoRoot, '.nessie', 'local', 'state.json')]) {
    if (existsSync(file)) rmSync(file, { force: true })
  }
}

export const createGeneratedConfig = (mode: LaunchMode, env: NodeJS.ProcessEnv): NessieConfig => {
  registerDiagnosticSecret(env.DATABASE_URL)
  registerDiagnosticSecret(env.NESSIE_DB_URL)
  const baseConfig = loadConfig({
    argv: [],
    cwd: repoRoot,
    env: {
      DATABASE_URL: env.DATABASE_URL ?? getDefaultNoDockerDatabaseUrl(env),
      ...env,
    },
  })

  const keys = loadInstallKeys(resolve(homedir(), '.nessie', 'local-keys'))
  const encryption = localEncryption(baseConfig, keys)
  const config: NessieConfig = {
    ...baseConfig,
    api: {
      ...baseConfig.api,
      host: LAN_BIND_HOST,
      port: API_PORT,
      trustedProxyHops: baseConfig.api.trustedProxyHops,
    },
    auth: {
      ...baseConfig.auth,
      autoRedirectToSso: false,
      secret: baseConfig.auth.secret ?? keys.signing,
      providers: [],
    },
    encryption,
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
      localPath: baseConfig.storage.localPath,
      provider: 'filesystem',
    },
  }

  if (config.auth.secret === 'nessie-local-dev-secret') {
    throw new Error('The former public signing key is not accepted. See docs/testing/cli-local-security.md.')
  }
  if (!config.storage.localPath) throw new Error('Local storage path is missing.')
  assertExternalStorage(config.storage.localPath, repoRoot)
  registerDiagnosticSecret(config.database.url)
  registerDiagnosticSecret(config.auth.secret)
  for (const key of Object.values(config.encryption.keys)) registerDiagnosticSecret(key)
  writePrivateFile(paths.configPath, JSON.stringify(config, null, 2))
  return config
}


export const localEncryption = (baseConfig: NessieConfig, keys: InstallKeys): NessieConfig['encryption'] => {
  // Retain explicit key rings unchanged. Legacy roots are never JWT verifiers.
  return baseConfig.encryption.activeKeyVersion ? baseConfig.encryption : {
    activeKeyVersion: 'local-install-v1',
    keys: {
      'local-install-v1': keys.encryption,
      'local-ephemeral': baseConfig.auth.secret ?? 'nessie-local-dev-secret',
    },
    legacyKey: baseConfig.encryption.legacyKey ?? baseConfig.auth.secret ?? 'nessie-local-dev-secret',
  }
}
