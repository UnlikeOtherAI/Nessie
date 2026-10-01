import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { Client } from 'pg'
import { DEEPCRM_CATALOG_ID, readPublicConnectorManifest } from '@nessie/config'
import { TeamScopeError } from '@nessie/db'
import { createPublicConnectorDescriptorSeeder } from '@nessie/runtime'
import { publicConnectorFixture, DEEPCRM_FIXTURE_URL } from '../helpers/public-connector-fixture.js'

const classes = [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
  ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
  ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const
const isDenied = (error: unknown) => error !== null && typeof error === 'object' && 'code' in error && error.code === '42501'

test('native public connectors require the complete original descriptor producer and deployment',
  { timeout: 180_000 }, async (t) => {
    const previous = process.env.NESSIE_DEEPCRM_MCP_URL
    process.env.NESSIE_DEEPCRM_MCP_URL = DEEPCRM_FIXTURE_URL
    const f = await publicConnectorFixture()
    const ids = readPublicConnectorManifest().connectors.map(({ id }) => id)
    const ownRows = () => f.offline.query<{ count: number }>(
      'SELECT count(*)::integer AS count FROM security.public_connector_sources WHERE catalog_entry_id=ANY($1::uuid[])', [ids])
    try {
      await t.test('all five real logins match their closed catalogue and refuse caller-installed deployment metadata', async () => {
        for (const [name, class_] of classes) {
          const client = new Client({ connectionString: process.env[name] })
          await client.connect()
          try {
            assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [class_])).rows[0].safe, true)
            await assert.rejects(client.query('SELECT security.install_public_connector_deployment($1)',
              [DEEPCRM_FIXTURE_URL]), isDenied)
            await assert.rejects(client.query('SELECT security.descriptor_install_public_connector_descriptors($1)', [{}]), isDenied)
          } finally { await client.end() }
        }
      })
      await t.test('copied runtimes and calls outside the original literal tick are refused', async () => {
        assert.throws(() => createPublicConnectorDescriptorSeeder({ ...f.runtime }), TeamScopeError)
        await assert.rejects(f.seeder(), TeamScopeError)
      })
      await t.test('missing or different approved deployment cannot publish any manifest member', async () => {
        assert.equal((await ownRows()).rows[0]!.count, 0, 'Use a fresh owned fixture for this native producer proof.')
        await assert.rejects(f.run(f.seeder))
        await f.approve()
        process.env.NESSIE_DEEPCRM_MCP_URL = 'https://93.184.216.35/mcp'
        try { await assert.rejects(f.run(f.seeder)) } finally {
          process.env.NESSIE_DEEPCRM_MCP_URL = DEEPCRM_FIXTURE_URL
        }
        assert.equal((await ownRows()).rows[0]!.count, 0)
      })
      await t.test('identical historical bytes with fabricated provenance cannot be adopted', async () => {
        const row = readPublicConnectorManifest().connectors[2]!
        row.default_transport_config = { transport: 'http', url: DEEPCRM_FIXTURE_URL, statelessMcp: true }
        await f.offline.query(`INSERT INTO public.mcp_catalog_entries
          SELECT (jsonb_populate_record(NULL::public.mcp_catalog_entries,$1::jsonb)).*`,
        [{ ...row, control_provenance_digest: 'a'.repeat(64), created_at: new Date(), updated_at: new Date() }])
        try {
          await assert.rejects(f.run(f.seeder))
          assert.equal((await ownRows()).rows[0]!.count, 0, 'A rejected full manifest must roll back earlier inserts.')
        } finally { await f.offline.query('DELETE FROM public.mcp_catalog_entries WHERE id=$1', [DEEPCRM_CATALOG_ID]) }
      })
      await t.test('the complete original manifest installs without a fabricated human and remains exactly idempotent', async () => {
        assert.deepEqual(await f.run(f.seeder), { seeded: 3 })
        assert.deepEqual(await f.run(f.seeder), { seeded: 3 })
        const rows = await f.offline.query(`SELECT id,created_by,owner_user_id,reviewed_by,
          control_provenance_digest,default_transport_config FROM public.mcp_catalog_entries WHERE id=ANY($1::uuid[])`, [ids])
        assert.equal(rows.rows.length, 3)
        for (const row of rows.rows) {
          assert.equal(row.created_by, '00000000-0000-0000-0000-000000000000')
          assert.equal(row.owner_user_id, null); assert.equal(row.reviewed_by, null)
          assert.match(row.control_provenance_digest, /^[0-9a-f]{64}$/)
        }
        assert.deepEqual(rows.rows.find((row) => row.id === DEEPCRM_CATALOG_ID).default_transport_config,
          { transport: 'http', url: DEEPCRM_FIXTURE_URL, statelessMcp: true })
      })
      await t.test('the native manifest supplies no read admission to an unadmitted runtime login', async () => {
        const client = new Client({ connectionString: process.env.DATABASE_URL })
        await client.connect()
        try {
          assert.equal((await client.query('SELECT id FROM public.mcp_catalog_entries WHERE id=ANY($1::uuid[])', [ids])).rows.length, 0)
          await assert.rejects(client.query('SELECT catalog_entry_id FROM security.public_connector_sources'), isDenied)
        } finally { await client.end() }
      })
      await t.test('forged reserved public names and changed native bytes are invisible to the restricted runtime', async () => {
        const forged = randomUUID()
        const row = readPublicConnectorManifest().connectors[2]!
        const client = new Client({ connectionString: process.env.DATABASE_URL })
        await client.connect()
        try {
          // Free the unique public name only inside this owned fixture. The
          // altered native bytes confer no visibility or replacement authority.
          await f.offline.query('UPDATE public.mcp_catalog_entries SET name=$2,slug=$2 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, `changed-native-${forged}`])
          await f.offline.query(`INSERT INTO public.mcp_catalog_entries
            SELECT (jsonb_populate_record(NULL::public.mcp_catalog_entries,$1::jsonb)).*`,
          [{ ...row, id: forged, control_provenance_digest: 'b'.repeat(64), created_at: new Date(), updated_at: new Date() }])
          assert.equal((await client.query('SELECT id FROM public.mcp_catalog_entries WHERE id=$1', [forged])).rows.length, 0)
          await f.offline.query('DELETE FROM public.mcp_catalog_entries WHERE id=$1', [forged])
          await f.offline.query('UPDATE public.mcp_catalog_entries SET name=$2,slug=$3 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, row.name, row.slug])
          await f.offline.query('UPDATE public.mcp_catalog_entries SET short_description=$2 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, 'REFUSED-CHANGED-DESCRIPTOR-BYTES'])
          assert.equal((await client.query('SELECT id FROM public.mcp_catalog_entries WHERE id=$1', [DEEPCRM_CATALOG_ID])).rows.length, 0)
        } finally {
          await client.end()
          await f.offline.query('DELETE FROM public.mcp_catalog_entries WHERE id=$1', [forged])
          await f.offline.query('UPDATE public.mcp_catalog_entries SET short_description=$2,name=$3,slug=$4 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, row.short_description, row.name, row.slug])
        }
      })
      await t.test('a lock wait cannot let an expired original tick commit additional effects', async () => {
        const blocker = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
        await blocker.connect()
        try {
          await blocker.query('BEGIN')
          await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:native-public-connectors:v1',0))")
          await f.offline.query("UPDATE security.control_tick_claims SET lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",
            [f.claim.receiptId])
          const pending = f.run(f.seeder), refused = assert.rejects(pending, isDenied)
          void refused.catch(() => {})
          let blocked = false
          for (let attempt = 0; attempt < 20; attempt += 1) {
            blocked = (await f.offline.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
              WHERE datname=current_database() AND wait_event='advisory'
              AND query LIKE '%descriptor_install_public_connector_descriptors%') AS blocked`)).rows[0].blocked
            if (blocked) break
            await delay(50)
          }
          assert.equal(blocked, true, 'The genuine native producer must actually wait on the held manifest lock.')
          await delay(2500)
          assert.equal((await f.offline.query(`SELECT lease_expires_at<=clock_timestamp() AS expired
            FROM security.control_tick_claims WHERE id=$1`, [f.claim.receiptId])).rows[0].expired, true)
          await blocker.query('COMMIT')
          await refused
          assert.equal((await ownRows()).rows[0]!.count, 3)
        } finally { await blocker.query('ROLLBACK'); await blocker.end() }
      })
    } finally {
      try { await f.close() } finally {
        if (previous === undefined) delete process.env.NESSIE_DEEPCRM_MCP_URL
        else process.env.NESSIE_DEEPCRM_MCP_URL = previous
      }
    }
  })
