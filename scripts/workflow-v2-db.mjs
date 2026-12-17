import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

await withPermissionDatabase('workflow_v2', async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url('workflow_v2') }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  pnpm(['--filter', '@nessie/worker', 'exec', 'node', '--test', '--import', 'tsx',
    'test/db/workflow-v2.test.ts'], env)
  pnpm(['--filter', '@nessie/api', 'exec', 'node', '--test', '--import', 'tsx',
    'test/workflow-v2-parity.test.mjs'], env)
})
