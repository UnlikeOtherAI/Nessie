import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { pnpm, withPermissionDatabase } from '../../../scripts/agent-permissions/suite-database.mjs'

/**
 * Runs `shell.mjs` against a disposable PostgreSQL (Docker) with the schema
 * migrated, on ports of its own so it never adopts a dev loop's servers.
 */
const here = dirname(fileURLToPath(import.meta.url))
const sparePort = () => new Promise((done, fail) => {
  const server = createServer()
  server.once('error', fail)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => done(String(port)))
  })
})

await withPermissionDatabase('nessie_deeptest', async ({ url }) => {
  const env = {
    ...process.env,
    DATABASE_URL: url('nessie_deeptest'),
    NAV_E2E_ADMIN_PORT: process.env.NAV_E2E_ADMIN_PORT ?? await sparePort(),
    NAV_E2E_API_PORT: process.env.NAV_E2E_API_PORT ?? await sparePort(),
  }
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
  execFileSync(process.execPath, [resolve(here, 'shell.mjs')], { env, stdio: 'inherit' })
})
