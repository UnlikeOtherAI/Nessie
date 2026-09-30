import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { getDispatchControl } from '@nessie/db'

import { createWorkerMechanicalServices } from '../src/worker-mechanical-services.js'
import { consumeOriginalSweep } from '../src/worker-sweep-authority.js'
import { createQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('original fixed replay expiry preserves both Team histories and physical BIGINT keys', async (t) => {
  const f = await createQueueTeamFixture()
  const offline = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  const retained = new Map<string, bigint[]>(), expired = new Set<string>()
  try {
    await offline.connect()
    for (const [index, team] of f.teams.entries()) {
      const owner = { organizationId: f.organization.id, teamId: team.id, isolationState: 'active' }
      const ids: bigint[] = []
      for (const [age, id] of [['25 hours', 9007199254740993n + BigInt(index)],
        ['23 hours', 9007199254741003n + BigInt(index)]] as const) {
        const row = await f.offlineFixture.realtimeEvent.create({ data: { ...owner, id,
          channelId: f.products[index]!.channel.id, eventType: 'test.replay',
          payload: { sentinel: `private-${index}-${randomUUID()}` },
        } })
        await offline.query('UPDATE realtime_events SET created_at=clock_timestamp()-$1::interval WHERE id=$2 AND organization_id=$3',
          [age, row.id, f.organization.id])
        if (age === '25 hours') expired.add(row.id.toString())
        else ids.push(row.id)
        const stream = await f.offlineFixture.threadStreamEvent.create({ data: { ...owner,
          threadId: f.products[index]!.thread.id, eventName: 'stream.done', data: { private: index },
        } })
        await offline.query('UPDATE thread_stream_events SET created_at=clock_timestamp()-$1::interval WHERE id=$2 AND organization_id=$3',
          [age, stream.id, f.organization.id])
        if (age === '25 hours') expired.add(`stream:${stream.id}`)
      }
      const transient = await f.offlineFixture.realtimeEvent.create({ data: { ...owner,
        channelId: f.products[index]!.channel.id, eventType: 'test.transient', payload: { private: index },
        deliveryKind: 'thinking', replayable: false,
      } })
      await offline.query('UPDATE realtime_events SET expires_at=clock_timestamp()-interval \'1 second\' WHERE id=$1 AND organization_id=$2',
        [transient.id, f.organization.id])
      expired.add(transient.id.toString()); retained.set(team.id, ids)
    }
    const dispatch = await f.createDispatch(), peer = await f.createDispatch()
    const mechanical = createWorkerMechanicalServices(dispatch)
    await t.test('the serving roles and fixed eraser cannot select event content', async () => {
      const columns = await offline.query(`SELECT has_column_privilege('nessie_replay_erasure_owner',
        'public.realtime_events','payload','SELECT') payload,
        has_column_privilege('nessie_replay_erasure_owner','public.thread_stream_events','data','SELECT') data`)
      assert.deepEqual(columns.rows, [{ payload: false, data: false }])
      for (const [name, role] of [['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'],
        ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const) {
        const client = new Client({ connectionString: process.env[name] })
        await client.connect()
        try {
          assert.deepEqual(await client.query('SELECT security.check_closed_catalogue($1) safe', [role])
            .then((r) => r.rows), [{ safe: true }])
          await assert.rejects(client.query('SELECT payload FROM public.realtime_events'), { code: '42501' })
        }
        finally { await client.end() }
      }
      await assert.rejects(f.scopedPool.query('SELECT payload FROM public.realtime_events'))
      const unscoped = new Client({ connectionString: process.env.DATABASE_URL })
      await unscoped.connect()
      try {
        assert.deepEqual(await unscoped.query('SELECT security.check_runtime_catalogue() safe')
          .then((r) => r.rows), [{ safe: true }])
        assert.deepEqual(await unscoped.query('SELECT payload FROM public.realtime_events').then((r) => r.rows), [])
      }
      finally { await unscoped.end() }
      assert.throws(() => createWorkerMechanicalServices({ ...dispatch }))
      await assert.rejects(mechanical.deleteClaimedExpiredEvent())
    })
    await t.test('both logs expire only under their original tick and exact Team receipt', async () => {
      const actual = new Set<string>()
      let checkedPeer = false
      await dispatch.runTeamSweep('realtime_replay_prune', async (target) => {
        assert.ok(f.teams.some((team) => team.id === target.teamId))
        const key = target.sourceVariant === 'thread_stream_event' ? `stream:${target.id}` : target.id
        assert.ok(expired.has(key), 'a live row cannot enter the expired batch')
        assert.equal(actual.has(key), false)
        assert.deepEqual(await f.db.realtimeEvent.findMany(), [])
        assert.deepEqual(await f.db.threadStreamEvent.findMany(), [])
        await consumeOriginalSweep(dispatch, 'realtime_replay_prune', async (cap, proof) => {
          const broker = getDispatchControl()
          await assert.rejects(broker.deleteClaimedExpiredEvent(cap, { ...proof, rowId: target.id }))
          await assert.rejects(broker.deleteClaimedExpiredEvent(cap, { ...proof,
            teamId: f.teams.find((team) => team.id !== target.teamId)!.id }))
        })
        if (!checkedPeer) {
          checkedPeer = true
          await peer.runTeamSweep('realtime_replay_prune', async () => assert.fail('An already claimed row ran twice.'))
        }
        assert.deepEqual(await mechanical.deleteClaimedExpiredEvent(), { changed: true })
        actual.add(key)
      })
      assert.deepEqual(actual, expired)
    })
    await t.test('same human in both Teams can replay only the selected Team retained log', async () => {
      for (const [index, team] of f.teams.entries()) {
        const rows = await f.runTeam(index, () => f.db.realtimeEvent.findMany())
        assert.deepEqual(rows.map((row) => row.id).sort(), retained.get(team.id)!.sort())
        const streams = await f.runTeam(index, () => f.db.threadStreamEvent.findMany())
        assert.equal(streams.length, 1)
        assert.equal(streams[0]!.teamId, team.id)
      }
    })
  } finally { await offline.end(); await f.close() }
})

test('original replay tick expiry while DELETE waits rolls back the deletion', async () => {
  const f = await createQueueTeamFixture()
  const holder = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  const observer = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  let locking = false
  let witnessedSqlBlock = false
  try {
    await observer.connect()
    const event = await f.offlineFixture.realtimeEvent.create({ data: {
      organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active',
      channelId: f.products[0]!.channel.id, eventType: 'test.held-expiry', payload: { sentinel: randomUUID() },
    } })
    await observer.query('UPDATE realtime_events SET created_at=clock_timestamp()-interval \'25 hours\' WHERE id=$1 AND organization_id=$2',
      [event.id, f.organization.id])
    const dispatch = await f.createDispatch(), mechanical = createWorkerMechanicalServices(dispatch)
    await holder.connect()
    await holder.query('BEGIN'); locking = true
    await holder.query('SELECT id FROM realtime_events WHERE id=$1 AND organization_id=$2 FOR UPDATE',
      [event.id, f.organization.id])
    await assert.rejects(dispatch.runTeamSweep('realtime_replay_prune', async (target) => {
      assert.equal(target.id, event.id.toString())
      const shortened = await observer.query(`UPDATE security.control_tick_claims t
        SET lease_expires_at=clock_timestamp()+interval '1 second' FROM security.sweep_claim_receipts r
        WHERE r.id=$1 AND r.organization_id=$2 AND r.replay_tick_receipt_id=t.id AND t.worker_boot_id=r.worker_boot_id`,
      [target.receiptId, f.organization.id])
      assert.equal(shortened.rowCount, 1)
      const deletion = mechanical.deleteClaimedExpiredEvent()
      void deletion.catch(() => undefined)
      // Observe this owned database's actual blocked reducer, then let its real
      // DB-clock lease expire. This does not replace the genuine tick or source.
      let blocked = false
      for (let attempt = 0; attempt < 100; attempt++) {
        const active = await observer.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND query LIKE '%SELECT security.dispatch_delete_claimed_expired_event%'`)
        if (active.rowCount) { blocked = true; break }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(blocked, true, 'no held SQL effect was observed')
      witnessedSqlBlock = true
      await observer.query('SELECT pg_sleep(1.1)')
      await holder.query('COMMIT'); locking = false
      await assert.rejects(deletion, { code: '42501' })
    }))
    assert.equal(witnessedSqlBlock, true, 'the original captured deletion never reached the real row-lock wait')
    const retained = await observer.query('SELECT id FROM realtime_events WHERE id=$1 AND organization_id=$2',
      [event.id, f.organization.id])
    assert.equal(retained.rowCount, 1)
  } finally {
    if (locking) await holder.query('ROLLBACK')
    await holder.end(); await observer.end(); await f.close()
  }
})
