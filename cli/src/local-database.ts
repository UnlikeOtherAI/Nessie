import { spawnSync } from 'node:child_process'
import { registerDiagnosticSecret } from './diagnostics.js'
import { wait } from './local-process.js'

export const databaseUrl = (value: string): URL => {
  registerDiagnosticSecret(value)
  try {
    const url = new URL(value)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error()
    decodeURIComponent(url.pathname)
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
    return url
  } catch {
    throw Object.assign(new Error('Invalid Postgres connection URL. Check DATABASE_URL.'), { code: 'INVALID_DATABASE_URL' })
  }
}

export const databaseIdentity = (value: string): string => {
  try {
    const url = databaseUrl(value)
    return `${url.hostname}:${url.port || '5432'}${url.pathname}`
  } catch { return '(invalid database URL)' }
}

export const parseDatabaseUrl = (value: string): { host: string; port: number } => {
  const url = databaseUrl(value)
  return { host: url.hostname, port: Number(url.port || '5432') }
}

/** libpq accepts a connection URI in PGDATABASE; no credentials enter argv. */
export const postgresEnvironment = (value: string): NodeJS.ProcessEnv => {
  databaseUrl(value)
  return { ...process.env, PGDATABASE: value, PGCONNECT_TIMEOUT: '5' }
}

const psql = (value: string, sql: string, args: string[] = []) => spawnSync(
  process.platform === 'win32' ? 'psql.exe' : 'psql',
  ['-X', '-w', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args],
  { input: sql, encoding: 'utf8', env: postgresEnvironment(value), stdio: 'pipe', windowsHide: true },
)

export const canAuthenticateToDatabase = (value: string): boolean => {
  const result = psql(value, 'select 1;\n')
  return result.status === 0 && result.stdout.trim() === '1'
}

export const canReachPostgresServer = (value: string): boolean => {
  const url = databaseUrl(value)
  url.pathname = '/postgres'
  return canAuthenticateToDatabase(url.toString())
}

export const ensureLocalDatabase = (value: string): void => {
  const url = databaseUrl(value)
  const name = decodeURIComponent(url.pathname.slice(1))
  if (!name || name.includes('\0')) throw new Error('A database name is required.')
  url.pathname = '/postgres'
  // psql literal interpolation and PostgreSQL format(%I) handle arbitrary names.
  // stdin (not -c) enables variables; ON_ERROR_STOP refuses query failures.
  const result = psql(url.toString(),
    "SELECT format('CREATE DATABASE %I', :'dbname') WHERE NOT EXISTS "
      + "(SELECT FROM pg_database WHERE datname = :'dbname') \\gexec\n",
    ['-v', `dbname=${name}`],
  )
  if (result.status === 0 || canAuthenticateToDatabase(value)) return
  throw Object.assign(new Error(`Could not prepare Postgres database ${databaseIdentity(value)}.`), {
    code: (result.error as NodeJS.ErrnoException | undefined)?.code ?? 'DATABASE_PREPARATION_FAILED',
    status: result.status,
  })
}

export const waitForPostgresReady = async (value: string, timeoutMs = 20_000): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (canAuthenticateToDatabase(value)) return
    await wait(500)
  }
  throw Object.assign(new Error(`Timed out waiting for Postgres readiness at ${databaseIdentity(value)}.`), {
    code: 'DATABASE_READINESS_TIMEOUT',
  })
}
