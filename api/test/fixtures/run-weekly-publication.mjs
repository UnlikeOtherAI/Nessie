import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout } from 'node:timers/promises'
import {
  weeklyCadenceCases, weeklyDestinationCase, weeklyMatrixCase, weeklyOrderCases, weeklyPublicationCases, weeklyRecipientCases, weeklyRetirementCase,
  weeklySignOutCase,
} from './weekly-publication-cases.mjs'

const stableSubjectOnly = process.argv.includes('--stable-subject-only')
const orderOnly = process.argv.includes('--order-only')
const recipientOnly = process.argv.includes('--recipient-only')
const quoteOnly = process.argv.includes('--matrix-quote-only')
const matrixOnly = quoteOnly || process.argv.includes('--matrix-only')
const signOutOnly = process.argv.includes('--signout-only')
const cadenceOnly = process.argv.includes('--cadence-only')
const destinationOnly = process.argv.includes('--destination-only')
const calendarSourceOnly = process.argv.includes('--calendar-source-only')
const retirementOnly = process.argv.includes('--retirement-only')
if ([stableSubjectOnly, calendarSourceOnly, orderOnly, recipientOnly, matrixOnly, signOutOnly, retirementOnly, cadenceOnly, destinationOnly].filter(Boolean).length > 1) {
  throw new Error('Choose one weekly fixture selection')
}
const cases = stableSubjectOnly || calendarSourceOnly ? [] : destinationOnly ? [weeklyDestinationCase] : orderOnly ? weeklyOrderCases : recipientOnly ? weeklyRecipientCases
  : matrixOnly ? [weeklyMatrixCase] : signOutOnly ? [weeklySignOutCase]
    : retirementOnly ? [weeklyRetirementCase] : cadenceOnly ? weeklyCadenceCases : [...weeklyPublicationCases, ...weeklyOrderCases]
const testPattern = destinationOnly ? weeklyDestinationCase.variant : orderOnly ? 'withdrawal|without contention'
  : recipientOnly ? weeklyRecipientCases.map(({ variant }) => variant).join('|')
    : signOutOnly ? weeklySignOutCase.variant : retirementOnly ? weeklyRetirementCase.variant
      : cadenceOnly ? weeklyCadenceCases.map(({ variant }) => variant).join('|') : null

const container = 'weekly-projection-' + randomUUID()
const dbName = 'weekly_projection_test'
function exec(command, args, capture = false) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit',
    shell: process.platform === 'win32' && command === 'pnpm' })
}
exec('docker', ['run', '--detach', '--rm', '--cpus', '1', '--name', container, '-p', '127.0.0.1::5432',
  '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=' + dbName,
  'pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f',
  '-c', 'track_commit_timestamp=on'])
try {
  const port = exec('docker', ['port', container, '5432/tcp'], true).trim().match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  if (!port) throw new Error('Expected an ephemeral loopback database port')
  const address = new URL('postgresql://postgres@127.0.0.1:' + port + '/' + dbName)
  address.search = new URLSearchParams({ connection_limit: '6', connect_timeout: '45', pool_timeout: '60' }).toString()
  process.env.DATABASE_URL = address.href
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
  for (const { database } of cases) {
    exec('docker', ['exec', container, 'createdb', '-U', 'postgres', '-T', dbName, database])
  }
  exec('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@nessie/api...', '--filter=!@nessie/api', '--concurrency=1'])
  if (matrixOnly) process.env.NESSIE_WEEKLY_MATRIX = quoteOnly ? 'quotes' : '1'
  if (destinationOnly) process.env.NESSIE_WEEKLY_DESTINATION = '1'
  if (destinationOnly || calendarSourceOnly || stableSubjectOnly) exec('node', ['--require', './scripts/agent-permissions/loopback-only.cjs',
    '--test', 'scripts/agent-permissions/loopback-only.test.mjs'])
  exec('pnpm', ['--filter', '@nessie/api', 'exec', 'node',
    ...(matrixOnly || destinationOnly || calendarSourceOnly || stableSubjectOnly ? ['--require', '../scripts/agent-permissions/loopback-only.cjs'] : []), '--import', 'tsx', '--test',
    ...(testPattern ? ['--test-name-pattern', testPattern] : []),
    stableSubjectOnly ? 'test/fixtures/weekly-stable-subject.test.mjs' : calendarSourceOnly ? 'test/fixtures/weekly-publication-calendar-source.test.mjs' : 'test/fixtures/weekly-publication.product.test.mjs'])
} finally {
  exec('docker', ['stop', container])
}
