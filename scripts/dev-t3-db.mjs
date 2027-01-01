import { pnpm, withPermissionDatabase } from './agent-permissions/suite-database.mjs'

await withPermissionDatabase('dev_t3', async ({ url }) => {
  const env = { ...process.env, DATABASE_URL: url('dev_t3') }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  pnpm(['--filter', '@nessie/mcp-manage', 'exec', 'node', '--test', '--import', 'tsx',
    'test/dev-t3-client.test.ts', 'test/dev-t3-background-tasks.test.ts', 'test/dev-t3-branch-threads.test.ts',
    'test/dev-t3-history.test.ts', 'test/dev-thread-group-state.test.ts',
    'test/dev-t3-delegation-history.test.ts'], env)
  pnpm(['--filter', '@nessie/knowledge', 'exec', 'node', '--test', '--import', 'tsx',
    'test/platform-skills.test.ts'], env)
  pnpm(['--filter', '@nessie/api', 'exec', 'node', '--test', '--test-concurrency=1', '--import', 'tsx',
    'test/mcp-platform-skills-db.test.ts', 'test/mcp-skills.test.ts',
    'test/dev-work-routes.test.ts', 'test/dev-t3-local-session-http.test.ts', 'test/ticket-start.test.ts',
    'test/t3-session-foundation.test.ts', 'test/t3-session-source-mapping.test.ts',
    'test/t3-environment-routes.test.ts'], env)
  pnpm(['--filter', '@nessie/executor-manage', 'exec', 'node', '--test', '--test-concurrency=1', '--import', 'tsx',
    'test/dev-machines-postgres.test.ts', 'test/dev-ticket-usage-postgres.test.ts', 'test/executor-owner-pause.test.ts',
    'test/t3-launch-reconciliation-postgres.test.ts'], env)
  pnpm(['--filter', '@nessie/worker', 'exec', 'node', '--test', '--test-concurrency=1', '--import', 'tsx',
    'test/db/dev-t3-threads.test.ts', 'test/db/ticket-work-rules.test.ts', 'test/db/ticket-work-session-merge.test.ts',
    'test/db/repository-feedback-routing.test.ts', 'test/db/repository-feedback-watch.test.ts',
    'test/db/ticket-work-session-reconciliation.test.ts',
    'test/db/ticket-work-reminders.test.ts', 'test/db/ticket-work-idle-review-reminders.test.ts',
    'test/db/project-autonomous-drive.test.ts', 'src/control/ticket-session-check.test.ts',
    'test/repository-feedback.test.ts', 'test/dev-ticket-publisher.test.ts'], env)
})
