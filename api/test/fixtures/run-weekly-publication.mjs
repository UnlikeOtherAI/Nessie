import { execFileSync } from 'node:child_process'
import { pnpm, withPermissionDatabase } from '../../../scripts/agent-permissions/suite-database.mjs'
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

const dbName = 'weekly_projection_test'
await withPermissionDatabase(dbName, async db => {
  process.env.DATABASE_URL = db.url(dbName)
  pnpm(['install', '--frozen-lockfile'])
  pnpm(['--filter', '@nessie/api', 'prisma:generate'])
  pnpm(['--filter', '@nessie/api', 'prisma:migrate:deploy'])
  for (const { database } of cases) db.clone(database)
  pnpm(['exec', 'turbo', 'run', 'build', '--filter=@nessie/api...', '--filter=!@nessie/api', '--concurrency=1'])
  if (matrixOnly) process.env.NESSIE_WEEKLY_MATRIX = quoteOnly ? 'quotes' : '1'
  if (destinationOnly) process.env.NESSIE_WEEKLY_DESTINATION = '1'
  if (destinationOnly || calendarSourceOnly || stableSubjectOnly) execFileSync(process.execPath, ['--require', './scripts/agent-permissions/loopback-only.cjs',
    '--test', 'scripts/agent-permissions/loopback-only.test.mjs'], { stdio: 'inherit' })
  pnpm(['--filter', '@nessie/api', 'exec', 'node',
    ...(matrixOnly || destinationOnly || calendarSourceOnly || stableSubjectOnly ? ['--require', '../scripts/agent-permissions/loopback-only.cjs'] : []), '--import', 'tsx', '--test',
    ...(testPattern ? ['--test-name-pattern', testPattern] : []),
    stableSubjectOnly ? 'test/fixtures/weekly-stable-subject.test.mjs' : calendarSourceOnly ? 'test/fixtures/weekly-publication-calendar-source.test.mjs' : 'test/fixtures/weekly-publication.product.test.mjs'])
})
