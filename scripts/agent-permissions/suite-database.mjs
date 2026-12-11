import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const image = 'pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f'

export function pnpm(args, env = process.env) {
  // npm_execpath is set by pnpm scripts and avoids the Windows command shim.
  if (process.env.npm_execpath && /\.[cm]?js$/i.test(process.env.npm_execpath)) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { stdio: 'inherit', env })
  } else {
    execFileSync('pnpm', args, { stdio: 'inherit', env, shell: process.platform === 'win32' })
  }
}

export async function withPermissionDatabase(template, use) {
  const container = 'nessie-permissions-' + randomUUID()
  const docker = (args, input) => execFileSync('docker', args, {
    encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000,
  }).trim()
  docker(['run', '--detach', '--rm', '--cpus', '1', '--name', container, '-p', '127.0.0.1::5432',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=' + template, image,
    '-c', 'track_commit_timestamp=on', '-c', 'max_locks_per_transaction=256'])
  try {
    const port = docker(['port', container, '5432/tcp']).match(/^127\.0\.0\.1:(\d+)$/)?.[1]
    if (!port) throw new Error('Expected an ephemeral loopback PostgreSQL port')
    for (let attempt = 0; ; attempt++) {
      try {
        docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'])
        break
      } catch (error) {
        if (attempt === 60) throw error
        await delay(500)
      }
    }
    const url = (database, role = 'postgres') => {
      const address = new URL('postgresql://127.0.0.1:' + port)
      address.username = role
      address.pathname = '/' + database
      address.search = 'connection_limit=6&connect_timeout=45&pool_timeout=60'
      return address.href
    }
    const clone = database => docker(['exec', container, 'createdb', '-U', 'postgres', '-T', template, database])
    const sql = (database, role, query) => docker(['exec', '-i', container, 'psql', '-XqAt',
      '-v', 'ON_ERROR_STOP=1', '-U', role, '-d', database], query)
    return await use({ url, clone, sql, port })
  } finally {
    docker(['stop', container])
  }
}
