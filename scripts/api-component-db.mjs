import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

const component = process.argv[2]
if (!['mcp-integrations', 't3-sessions'].includes(component)) throw new Error('Unknown database suite')
const database = component.replaceAll('-', '_')
await withPermissionDatabase(database, async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url(database), CI_API_DB_CONCURRENCY: '2' }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  pnpm(['--filter', '@nessie/api', 'exec', 'node', 'scripts/run-api-component.mjs', component], env)
})
