import assert from 'node:assert/strict'

import { Client } from 'pg'
import { createPublicConnectorDescriptorSeeder } from '@nessie/runtime'
// The actual factory above resolves the built runtime. Its private claim registry
// must be that same module instance, never a second source-module brand.
import { dispatchQueue } from '../../../packages/runtime/dist/worker-dispatch-state.js'
import { startupControlFixture } from './startup-control-fixture.js'

export const DEEPCRM_FIXTURE_URL = 'https://93.184.216.34/mcp'

/** Actual BOOT/tick and five restricted logins; offline material stays inside this explicit test parent. */
export const publicConnectorFixture = async () => {
  const control = await startupControlFixture()
  const offline = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  try {
    await offline.connect()
    const runtime = await control.createDispatch()
    await control.completeLocalInstallation(runtime)
    const seeder = createPublicConnectorDescriptorSeeder(runtime)
    const operations = dispatchQueue(runtime)
    const claim = await operations.claimTick('core_code_descriptor_seed')
    assert.ok(claim, 'The owned native fixture must acquire its actual original tick.')
    return { runtime, offline, seeder, claim,
      run: <T>(body: () => Promise<T>) => operations.runTick(claim, body),
      approve: () => offline.query('SELECT security.install_public_connector_deployment($1)', [DEEPCRM_FIXTURE_URL]),
      close: async () => {
        try { await control.close() } finally { await offline.end() }
      } }
  } catch (error) {
    await control.close().catch(() => {})
    await offline.end().catch(() => {})
    throw error
  }
}

/** Idempotence requires a genuine new boot/tick, never an ordinary serving upsert or copied provenance. */
export const installFixturePublicConnectors = async () => {
  const f = await publicConnectorFixture()
  try { await f.approve(); assert.deepEqual(await f.run(f.seeder), { seeded: 3 }) } finally { await f.close() }
}
