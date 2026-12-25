import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

await withPermissionDatabase('platform_skills', async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url('platform_skills') }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  pnpm(['--filter', '@nessie/knowledge', 'test:platform-skills'], env)
  pnpm(['--filter', '@nessie/worker', 'exec', 'node', '--test', '--import', 'tsx',
    'src/control/catalog-content-review.test.ts'], env)
})
