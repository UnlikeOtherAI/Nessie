import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout } from 'node:timers/promises'

const container = 'weekly-projection-' + randomUUID()
const dbName = 'weekly_projection_test'
function exec(command, args, capture = false) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit',
    shell: process.platform === 'win32' && command === 'pnpm' })
}
exec('docker', ['run', '--detach', '--rm', '--name', container, '-p', '127.0.0.1::5432',
  '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=' + dbName, 'pgvector/pgvector:pg16'])
try {
  const port = exec('docker', ['port', container, '5432/tcp'], true).trim().match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  if (!port) throw new Error('Expected an ephemeral loopback database port')
  process.env.DATABASE_URL = 'postgresql://postgres@127.0.0.1:' + port + '/' + dbName
  for (let attempt = 0; ; attempt++) {
    try {
      exec('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], true)
      break
    } catch (error) {
      if (attempt === 60) throw error
      await setTimeout(500)
    }
  }
  exec('pnpm', ['install', '--frozen-lockfile'])
  exec('pnpm', ['--filter', '@nessie/api', 'prisma:generate'])
  exec('pnpm', ['--filter', '@nessie/api', 'prisma:migrate:deploy'])
  exec('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@nessie/api...', '--filter=!@nessie/api', '--concurrency=1'])
  exec('pnpm', ['--filter', '@nessie/api', 'exec', 'node', '--import', 'tsx', '--test',
    'test/fixtures/weekly-publication.product.test.mjs'])
} finally {
  exec('docker', ['stop', container])
}
