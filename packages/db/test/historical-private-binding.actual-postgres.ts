import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { loadOfflineRegistry, readHistoricalSnapshot } from '../scripts/lineage/snapshot.js'
import { stageHistoricalPreview, applyHistoricalPreview } from '../scripts/lineage/activation.js'
import { sealOriginalAuditCheckpoint } from '../scripts/lineage/audit-v1.js'
import { historicalNativeError } from './helpers/historical-native-error.js'
import { createMaintenanceFixture, preparePrivateMaintenanceHome,
  type MaintenanceFixture } from './helpers/maintenance-fixture.js'

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const key = (id: string): string => `agent_bindings:${digest(JSON.stringify([id]))}`
const withoutState = (row: Record<string, unknown>) => {
  const retained = { ...row }
  delete retained.isolation_state; delete retained.active_reference_state
  return retained
}
const nativeStep = async (body: () => Promise<void>): Promise<void> => {
  try { await body() } catch (error) {
    const native = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {}
    if (typeof native.code !== 'string' || !/^[A-Z0-9]{5}$/.test(native.code)) throw error
    throw historicalNativeError(error)
  }
}
const originalPrivateHome = async (f: MaintenanceFixture, proof: number) => f.scoped(proof, async () => {
  const { human, team } = f.identity(proof)
  const project = await f.db.project.create({ data: { organizationId: f.org.id, name: 'Original private home' } })
  const agent = await f.db.agent.create({ data: { organizationId: f.org.id, projectId: project.id,
    ownerUserId: human.id, name: 'Original private specialist', visibility: 'private', surfacePolicy: 'shared' } })
  const channel = await f.db.channel.create({ data: { organizationId: f.org.id, teamId: team.id, projectId: project.id,
    label: 'Original private room', slug: randomUUID(), type: 'dm', visibility: 'private',
    dmKey: `agent:${f.org.id}:${human.id}:${agent.id}` } })
  await f.db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
  await f.db.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  return { project, agent, channel }
})

test('original offline binding permits preserve active private homes and seal only staged unchanged rows', async (t) => {
  const f = await createMaintenanceFixture()
  const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  const other = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  await client.connect(); await other.connect()
  try {
    const homes = [await originalPrivateHome(f, 0), await originalPrivateHome(f, 2)]
    const unrootedPa = await preparePrivateMaintenanceHome(f, 0)
    assert.equal(unrootedPa.agent.projectId, null)
    const unrootedBinding = (await client.query<{ id: string }>(`SELECT id FROM public.agent_bindings
      WHERE agent_id=$1 AND channel_id=$2`, [unrootedPa.agent.id, unrootedPa.channel.id])).rows[0]!
    const bindings: Array<Record<string, unknown>> = []
    for (const home of homes) {
      const result = await client.query<{ row: Record<string, unknown> }>(`SELECT to_jsonb(b) AS row
        FROM public.agent_bindings b WHERE b.agent_id=$1 AND b.channel_id=$2`, [home.agent.id, home.channel.id])
      assert.equal(result.rowCount, 1)
      bindings.push(result.rows[0]!.row)
    }
    assert.ok(bindings.every((row) => row.isolation_state === 'active' && row.active_reference_state === 'active'))
    const registry = await loadOfflineRegistry()
    const batch = (await client.query('SELECT security.offline_begin_activation($1,$1) AS id',
      [digest(`independent owned private binding:${randomUUID()}`)])).rows[0]!.id as string
    assert.equal((await client.query('SELECT security.offline_bind_team($1,$2,$3,$4,NULL,NULL,$5) AS ok',
      [batch, f.org.id, f.teams[0]!.id, 'explicit_local_installation', digest('actual owned unbound fixture Team')]))
      .rows[0]!.ok, true)
    assert.match(await sealOriginalAuditCheckpoint(client, batch, f.org.id), /^[0-9a-f]{64}$/)
    const preview = await stageHistoricalPreview(client, batch, await readHistoricalSnapshot(client, batch, registry))
    const ownKey = key(String(bindings[0]!.id)), closedKey = key(String(bindings[1]!.id))
    assert.equal(preview.decisions.find((row) => row.key === ownKey)?.disposition, 'eligible')
    assert.equal(preview.decisions.find((row) => row.key === closedKey)?.disposition, 'quarantine')
    assert.equal(preview.decisions.find((row) => row.key === key(unrootedBinding.id))?.disposition, 'quarantine')
    const allowed = async (db: Client, previous: Record<string, unknown>, proposed: Record<string, unknown>) =>
      (await db.query('SELECT security.offline_private_binding_permitted($1::jsonb,$2::jsonb) AS ok',
        [JSON.stringify(previous), JSON.stringify(proposed)])).rows[0]!.ok as boolean
    const own = { ...bindings[0], active_reference_state: null }
    const closed = { ...bindings[1], isolation_state: 'sealed', active_reference_state: null }

    await t.test('copied original rows cannot supply a missing row permit or another backend transaction', () => nativeStep(async () => {
      assert.equal(await allowed(client, bindings[0]!, own), false)
      await client.query('BEGIN')
      try {
        assert.equal((await client.query('SELECT security.offline_begin_reviewed_application($1,$2) AS ok',
          [batch, preview.previewDigest])).rows[0]!.ok, true)
        assert.equal(await allowed(client, bindings[0]!, own), false)
        // Exercise the existing producer's private row cursor with the actual
        // original reviewed permit; no session, source or preview is fabricated.
        await client.query(`UPDATE security.offline_activation_permits SET row_key=$2 WHERE batch_id=$1
          AND backend_pid=pg_backend_pid() AND transaction_id=txid_current() AND preview_digest=$3`,
        [batch, ownKey, preview.previewDigest])
        assert.equal(await allowed(client, bindings[0]!, own), true)
        assert.equal(await allowed(other, bindings[0]!, own), false)
        assert.equal(await allowed(client, bindings[1]!, closed), false)
        for (const changed of [
          { ...own, agent_id: randomUUID() }, { ...own, channel_id: homes[1]!.channel.id },
          { ...own, principal_user_id: f.humans[1]!.id }, { ...own, active_reference_state: 'active' },
        ]) assert.equal(await allowed(client, bindings[0]!, changed), false)
        assert.equal(await allowed(client, { ...bindings[0], created_at: null }, own), false)
        await client.query(`UPDATE security.offline_activation_permits SET row_key=$2 WHERE batch_id=$1
          AND backend_pid=pg_backend_pid() AND transaction_id=txid_current()`, [batch, closedKey])
        assert.equal(await allowed(client, bindings[1]!, closed), true)
        for (const changed of [{ ...closed, isolation_state: 'active' }, { ...closed, team_id: f.teams[0]!.id },
          { ...closed, organization_id: randomUUID() }, { ...closed, principal_user_id: f.humans[1]!.id },
          { ...closed, channel_id: homes[0]!.channel.id },
        ]) assert.equal(await allowed(client, bindings[1]!, changed), false)
      } finally { await client.query('ROLLBACK') }
      assert.equal(await allowed(client, bindings[0]!, own), false)
    }))

    await t.test('the fixed operator preserves native active bytes and quarantines exact unchanged sibling lineage', () => nativeStep(async () => {
      await applyHistoricalPreview(client, preview, preview.previewDigest)
      await applyHistoricalPreview(client, preview, preview.previewDigest)
      for (const [index, previous] of bindings.entries()) {
        const actual = (await client.query<{ row: Record<string, unknown> }>(
          'SELECT to_jsonb(b) AS row FROM public.agent_bindings b WHERE b.id=$1', [previous.id])).rows[0]!.row
        assert.deepEqual(withoutState(actual), withoutState(previous))
        assert.equal(actual.isolation_state, index === 0 ? 'active' : 'sealed')
        assert.equal(actual.active_reference_state, index === 0 ? 'active' : null)
      }
      assert.equal(await allowed(client, bindings[1]!, closed), false)
      await f.scoped(0, async () => {
        assert.equal((await f.db.agentBinding.findFirst({ where: { agentId: homes[0]!.agent.id } }))?.channelId,
          homes[0]!.channel.id)
      })
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.agentBinding.findFirst({ where: { agentId: homes[0]!.agent.id } }), null)
      })
      await f.scoped(2, async () => {
        assert.equal(await f.db.agentBinding.findFirst({ where: { agentId: homes[1]!.agent.id } }), null)
      })
    }))
  } finally {
    await other.end(); await client.end(); await f.close()
  }
})
