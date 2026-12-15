import { spawnSync } from 'node:child_process'
import { CliExpectedError } from './expected-error.js'
import { runChecked } from './local-subprocess.js'

export const parseDatabaseUrl = (databaseUrl: string): { host: string; port: number } => {
  const url = new URL(databaseUrl)
  return {
    host: url.hostname || '127.0.0.1',
    port: Number(url.port || '5432'),
  }
}

export const ensureLocalDatabase = (databaseUrl: string): void => {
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

export const canReachPostgresServer = (databaseUrl: string): boolean => {
  const url = new URL(databaseUrl)
  url.pathname = '/postgres'

  return canAuthenticateToDatabase(url.toString())
}

export const waitForPostgresReady = async (
  databaseUrl: string,
  timeoutMs = 20_000,
): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (canAuthenticateToDatabase(databaseUrl)) {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, 500))
  }

  throw new CliExpectedError(`Timed out waiting for Postgres readiness at ${databaseUrl}`)
}

export const canReachTcpPort = async (host: string, port: number): Promise<boolean> => {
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

export const waitForTcpPort = async (
  host: string,
  port: number,
  timeoutMs = 20_000,
): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await canReachTcpPort(host, port)) {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, 500))
  }

  throw new CliExpectedError(`Timed out waiting for ${host}:${port}`)
}
