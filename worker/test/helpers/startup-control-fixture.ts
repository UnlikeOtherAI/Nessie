import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Pool } from 'pg'
import { disconnectControlPools } from '@nessie/db'
import { createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime } from '@nessie/runtime'

/** Genuine process boots on one protected isolated fixture, with no product-content or identity seed. */
export const startupControlFixture = async () => {
  const prefix = process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX
  const connection = process.env.MIGRATION_DATABASE_URL
  if (!prefix || !connection) throw new Error('The protected original startup fixture is required.')
  const target = new URL(connection)
  if (!target.pathname.startsWith('/nessie_team_isolation_db_')
    || !decodeURIComponent(target.username).startsWith(prefix)) {
    throw new Error('Startup proof requires its owned isolated database.')
  }
  for (const name of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
    'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
    const source = process.env[name]
    if (!source) throw new Error(`Missing protected fixture ${name}.`)
    const catalogue = new URL(source)
    if (catalogue.pathname !== target.pathname || !decodeURIComponent(catalogue.username).startsWith(prefix)) {
      throw new Error('The original startup catalogues must name the same owned fixture.')
    }
  }
  const offline = new Pool({ connectionString: connection, max: 1 })
  const runtimes: Awaited<ReturnType<typeof createWorkerDispatchRuntime>>[] = []
  const bootIds: string[] = []
  const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
  return {
    createDispatch: async () => {
      const workerInstanceId = randomUUID()
      const runtime = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
      runtimes.push(runtime)
      const registered = await offline.query<{ id: string }>(`SELECT id FROM security.worker_boot_receipts
        WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
      assert.equal(registered.rows.length, 1)
      bootIds.push(registered.rows[0]!.id)
      return runtime
    },
    close: async () => {
      try {
        await Promise.all(runtimes.map((runtime) => runtime.close()))
        await offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=ANY($1::uuid[])', [bootIds])
        await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [bootIds])
      } finally {
        await offline.end()
        await disconnectControlPools()
      }
    },
  }
}
