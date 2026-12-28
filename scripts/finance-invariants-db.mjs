import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

await withPermissionDatabase('finance_invariants', async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url('finance_invariants') }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  pnpm(['--filter', '@nessie/api', 'exec', 'node', '--test', '--test-concurrency=1', '--import', 'tsx',
    'test/finance-exact-decimal-invariants.test.ts',
    'test/finance-ledger-capacity-invariants.test.ts',
    'test/finance-currency-precision-db.test.ts',
    'test/finance-money.test.ts',
    'test/finance-money-credit.test.ts',
    'test/finance-money-settlement.test.ts',
    'test/finance-cfo-sandbox.test.ts',
    'test/finance-country-28-proof.test.ts',
    'test/finance-reporting.test.ts',
    'test/finance-native-allocation.test.ts',
    'test/finance-native-allocation-db.test.ts',
    'test/finance-general-ledger-db.test.ts',
    'test/finance-general-ledger-statements.test.ts',
  ], env)
})
