// Runs every spreadsheet suite that writes: the engine's, the service's and the routes', on disposable Postgres.
import { readdirSync } from 'node:fs'
import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

const suites = readdirSync(new URL('../packages/knowledge/test/', import.meta.url))
  .filter(name => /^spreadsheet-.*\.test\.ts$/.test(name)).map(name => 'test/' + name)

await withPermissionDatabase('spreadsheets', async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url('spreadsheets') }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  const failed = [
    ['--filter', '@nessie/spreadsheet', 'test'],
    ['--filter', '@nessie/knowledge', 'exec', 'node', '--test', '--import', 'tsx', ...suites],
    ['--filter', '@nessie/api', 'exec', 'node', '--test', '--import', 'tsx', 'test/spreadsheet-routes.test.ts'],
  ].filter(args => {
    try { pnpm(args, env) } catch { return true }
    return false
  })
  if (failed.length) throw new Error('Failed: ' + failed.map(args => args[1]).join(', '))
})
