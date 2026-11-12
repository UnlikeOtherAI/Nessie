import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerDiagnosticSecret } from './diagnostics.js'
import { wait } from './local-process.js'
import { ensurePrivateDirectory } from './local-private-state.js'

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

/** PGDATABASE is a name, not a URI parser. Keep credentials out of argv. */
export const postgresEnvironment = (value: string): NodeJS.ProcessEnv => {
  const url = databaseUrl(value)
  const env: NodeJS.ProcessEnv = { ...process.env, PGHOST: url.hostname.replace(/^\[|\]$/g, ''), PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGCONNECT_TIMEOUT: '5' }
  delete env.PGSERVICE
  delete env.PGSERVICEFILE
  delete env.PGHOSTADDR
  if (url.username) env.PGUSER = decodeURIComponent(url.username)
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password)
  return env
}

const psql = (value: string, sql: string, args: string[] = []) => {
  const env = postgresEnvironment(value)
  const parameters = [...databaseUrl(value).searchParams].filter(([key]) =>
    !['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size'].includes(key))
  // libpq options without environment equivalents (for example sslpassword)
  // use its standard owner-protected service file, removed after the child exits.
  for (const [key, parameter] of parameters) {
    if (!/^[a-z_]+$/.test(key) || /[\r\n\0]/.test(parameter) || parameter !== parameter.trim()) {
      throw new Error('Invalid Postgres connection option. Check DATABASE_URL.')
    }
  }
  const directory = parameters.length ? mkdtempSync(join(tmpdir(), 'nessie-postgres-')) : null
  let serviceFile: string | null = null
  try {
    if (directory) {
      ensurePrivateDirectory(directory)
      serviceFile = join(directory, 'connection.conf')
      writeFileSync(serviceFile, '[nessie]\n' + parameters.map(([key, parameter]) => `${key}=${parameter}`).join('\n')
        + '\nconnect_timeout=5\n', { mode: 0o600, flag: 'wx' })
      env.PGSERVICEFILE = serviceFile
      env.PGSERVICE = 'nessie'
    }
    return spawnSync(process.platform === 'win32' ? 'psql.exe' : 'psql',
      ['-X', '-w', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args],
      { input: sql, encoding: 'utf8', env, stdio: 'pipe', windowsHide: true, timeout: 10_000 })
  } finally {
    if (serviceFile && existsSync(serviceFile)) unlinkSync(serviceFile)
    if (directory) rmdirSync(directory)
  }
}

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
