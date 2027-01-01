import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

// Short-lived values for the disposable database only.
process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'vat-test'
process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ 'vat-test': randomBytes(32).toString('hex') })

const api = ['--filter', '@nessie/api', 'exec']
const files = [
  'test/finance-gb-vat.test.ts', 'test/finance-compliance-registers.test.ts', 'test/finance-country-28-proof.test.ts',
  'test/finance-hmrc-vat.test.ts', 'test/finance-cfo-sandbox.test.ts',
]
// Report independent failures in one pass, including driver types and the DB suite.
async function verify(label, run) {
  try {
    await run()
    console.log(label + ' passed')
  } catch (error) {
    process.exitCode = 1
    console.error(label + ' failed', error.message)
  }
}
await verify('Offline Finance', () =>
  pnpm([...api, 'node', '--import', 'tsx', '--test', ...files.filter(path => !path.includes('compliance'))]))
await verify('PostgreSQL calendar', () => withPermissionDatabase('uk_vat', async ({ url, sql }) => {
  const env = { ...process.env, DATABASE_URL: url('uk_vat'), TZ: 'UTC' }
  pnpm([...api, 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  const migration = readFileSync('api/prisma/migrations/20270101170000_uk_vat_weekend_deadlines/migration.sql', 'utf8')
  const deadlineProof = sql('uk_vat', 'postgres', `
    BEGIN;
    SET LOCAL TIME ZONE 'UTC';
    CREATE TEMP TABLE finance_entities AS
      SELECT 1 id, 'GB' country_code, 'Europe/London' reporting_timezone;
    CREATE TEMP TABLE finance_compliance_obligations AS
      SELECT id, 1 entity_id, 'gb_vat_mtd' obligation_code, '2093-Q4' period_key,
        '2093-10-01' period_start, '2093-12-31' period_end, '2094-02-08' statutory_due_date,
        '2094-02-08' due_date, CASE WHEN id=2 THEN 'manual' END adjusted_by,
        CASE WHEN id=3 THEN 'submitted' ELSE 'upcoming' END status,
        CASE WHEN id=4 THEN 'register' ELSE 'statutory_seed' END source,
        '[7,1]'::jsonb reminder_days_before, NULL::timestamptz submitted_at,
        NULL::timestamptz next_reminder_at, now() updated_at FROM generate_series(1,4) id;
    ${migration}
    ${migration}
    SELECT due_date, next_reminder_at FROM finance_compliance_obligations ORDER BY id;
    ROLLBACK;
  `)
  assert.deepEqual(deadlineProof.split(/\r?\n/), [
    '2094-02-07|2094-01-31 09:00:00+00', '2094-02-08|', '2094-02-08|', '2094-02-08|',
  ])
  pnpm([...api, 'node', '--import', 'tsx', '--test', 'test/finance-compliance-registers.test.ts'], env)
}))

for (const example of ['payment', 'repayment', 'nil']) {
  await verify(example, () => {
    const result = execFileSync(process.execPath, ['--import', 'tsx', 'test/finance-hmrc-sandbox.ts', '--demo', example],
      { cwd: 'api', encoding: 'utf8', input: '1\nSUBMIT TEST\n' })
    assert.match(result, /Simulated receipt/)
    assert.match(result, /No payment or refund was made/)
  })
}
await verify('Strict VAT types', () => pnpm([
  ...api, 'node', '--max-old-space-size=8192', '../node_modules/typescript/bin/tsc', '--noEmit',
  '--module', 'NodeNext', '--target', 'ES2022', '--lib', 'ES2022', '--strict', '--noUnusedLocals', '--skipLibCheck',
  '--noUncheckedIndexedAccess', '--types', 'node', 'test/finance-hmrc-sandbox.ts', 'test/finance-gb-vat.test.ts',
  'test/finance-hmrc-vat.test.ts', 'test/finance-compliance-registers.test.ts', 'test/finance-cfo-sandbox.test.ts',
]))
