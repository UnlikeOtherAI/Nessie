import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { disconnectControlPools, enqueueQueueJob } from '@nessie/db'
import { Pool } from 'pg'

import { createWorkerDispatchRuntime } from '../src/worker-dispatch.js'
import { createWorkerTeamAuthorityRuntime } from '../src/worker-team-authority.js'
import { createWorkerMechanicalServices } from '../src/worker-mechanical-services.js'
import { consumeOriginalSweep } from '../src/worker-sweep-authority.js'
import { createRealtimeTeamFixture } from './helpers/realtime-team-fixture.js'

test('actual restricted PostgreSQL exact mechanical targets and terminal transaction lifetime', async (t) => {
  const f = await createRealtimeTeamFixture()
  const offline = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 })
  const boots: string[] = []
  let dispatch: Awaited<ReturnType<typeof createWorkerDispatchRuntime>> | undefined
  try {
    const claims = []
    for (const index of [0, 1] as const) {
      claims.push(await f.run(index, () => f.db.pushSendClaim.create({ data: {
        organizationId: f.organization.id, teamId: f.teams[index]!.id,
        notificationKey: `expired-${randomUUID()}`, endpointKey: randomUUID(), provider: 'webpush',
        claimedAt: new Date(Date.now() - 25 * 3_600_000),
      } })))
    }
    const fresh = await f.run(0, () => f.db.pushSendClaim.create({ data: {
      organizationId: f.organization.id, teamId: f.teams[0]!.id,
      notificationKey: `fresh-${randomUUID()}`, endpointKey: randomUUID(), provider: 'webpush',
    } }))
    const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
    const workerInstanceId = randomUUID()
    dispatch = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
    assert.throws(() => createWorkerMechanicalServices({ ...dispatch! }))
    const mechanical = createWorkerMechanicalServices(dispatch)
    await assert.rejects(() => mechanical.reduceApprovalExpiry())
    const bootRows = await offline.query(`SELECT id FROM security.worker_boot_receipts
      WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
    boots.push(...bootRows.rows.map((row: { id: string }) => row.id))
    await t.test('a fixed expiry claim hydrates only its exact target and no sibling or same-team rows', async () => {
      const received = new Set<string>()
      await dispatch!.runTeamSweep('push_claim_expiry', async (target, authority) => {
        assert.deepEqual(Object.keys(authority), ['runWithFreshClaimAuthority'])
        const index = f.teams.findIndex((team) => team.id === target.teamId)
        assert.ok(index === 0 || index === 1)
        assert.equal(target.id, claims[index]!.id)
        await assert.rejects(() => mechanical.reduceApprovalExpiry())
        assert.equal(await consumeOriginalSweep(dispatch!, 'push_claim_expiry', async (cap, proof) => {
          assert.equal(cap.kind, 'sweep_receipt')
          assert.equal(cap.authorityRef, target.receiptId)
          assert.equal(cap.authorityFence, proof.fence)
          assert.equal(proof.kind, 'sweep')
          assert.ok(proof.workerBootToken)
          return true
        }), true)
        await authority.runWithFreshClaimAuthority(async () => {
          const visible = await f.db.pushSendClaim.findMany()
          assert.deepEqual(visible.map((row) => row.id), [target.id])
          assert.equal(await f.db.pushSendClaim.findUnique({ where: { id: claims[1 - index]!.id } }), null)
          assert.equal(await f.db.pushSendClaim.findUnique({ where: { id: fresh.id } }), null)
          assert.equal(await f.db.channel.count(), 0)
          await assert.rejects(f.db.pushSendClaim.update({
            where: { id: target.id }, data: { notificationKey: 'forbidden mutation' },
          }))
          await assert.rejects(enqueueQueueJob(f.db, { topic: 'workflow.run.execute', payload: { arbitrary: true } }))
        })
        await authority.runWithFreshClaimAuthority(async () => {
          await f.db.$transaction(async (tx) => {
            await tx.pushSendClaim.delete({ where: { id: target.id } })
            // The private terminal marker is usable only in this original pinned transaction.
            assert.equal(await tx.pushSendClaim.count(), 0)
          })
        })
        await assert.rejects(authority.runWithFreshClaimAuthority(async () => f.db.pushSendClaim.findMany()))
        await assert.rejects(() => consumeOriginalSweep(dispatch!, 'push_claim_expiry', async () => undefined))
        received.add(target.teamId)
      })
      assert.equal(received.size, 2)
      await f.run(0, async () => { assert.equal(await f.db.pushSendClaim.count(), 1) })
      await f.run(1, async () => { assert.equal(await f.db.pushSendClaim.count(), 0) })
    })
    await t.test('the same completed targets cannot be claimed again and uncompiled kinds fail closed', async () => {
      await dispatch!.runTeamSweep('push_claim_expiry', async () => { assert.fail('Deleted target cannot be reclaimed.') })
      await assert.rejects(dispatch!.runTeamSweep('caller_selected_table', async () => undefined))
    })
  } finally {
    await dispatch?.close().catch(() => undefined)
    await offline.query('DELETE FROM security.sweep_claim_receipts WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.sweep_target_refs WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.source_authority_grants WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [boots])
    await f.fixture.pushSendClaim.deleteMany({ where: { organizationId: f.organization.id } })
    await offline.end(); await disconnectControlPools(); await f.close()
  }
})
