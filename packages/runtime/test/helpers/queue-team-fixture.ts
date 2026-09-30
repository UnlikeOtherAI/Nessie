import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'

import { disconnectControlPools, enqueueQueueJob } from '@nessie/db'
import { PgQueueProvider } from '../../src/queue.js'
import { createWorkerDispatchRuntime, type WorkerSweepTarget } from '../../src/worker-dispatch.js'
import { createWorkerTeamAuthorityRuntime } from '../../src/worker-team-authority.js'
import { createRealtimeTeamFixture } from './realtime-team-fixture.js'
import type { TickClaim } from '../../src/worker-control-purpose.js'

/** Real original-session capture and worker receipts; no static job claims or serving superuser. */
export const createQueueTeamFixture = async () => {
  const f = await createRealtimeTeamFixture()
  const offline = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 })
  const dispatches: Awaited<ReturnType<typeof createWorkerDispatchRuntime>>[] = []
  const bootIds: string[] = []
  const ownedJobs = new Set<string>()
  const close = async (): Promise<void> => {
    await Promise.all(dispatches.map((dispatch) => dispatch.close()))
    await offline.query('DELETE FROM security.job_claim_receipts WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.sweep_claim_receipts WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.sweep_target_refs WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.execution_capacity_purposes WHERE organization_id=$1', [f.organization.id])
    await f.fixture.queueJob.deleteMany({ where: { organizationId: f.organization.id } })
    await offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=ANY($1::uuid[])', [bootIds])
    const ownedRunners = await offline.query<{ runner_id: string }>(
      'DELETE FROM security.execution_runner_boots WHERE worker_boot_id=ANY($1::uuid[]) RETURNING runner_id', [bootIds])
    if (ownedRunners.rows.length) await f.fixture.executionRunner.deleteMany({
      where: { id: { in: ownedRunners.rows.map((row) => row.runner_id) } },
    })
    await offline.query('DELETE FROM security.source_authority_grants WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [bootIds])
    await offline.query('DELETE FROM security.session_authority_bindings WHERE organization_id=$1', [f.organization.id])
    await f.fixture.teamMember.deleteMany({ where: { teamId: { in: f.teams.map((team) => team.id) } } })
    await f.fixture.organizationMember.deleteMany({ where: { organizationId: f.organization.id } })
    await offline.end()
    await disconnectControlPools()
    await f.close()
  }
  try {
    await f.fixture.organizationMember.create({ data: {
      organizationId: f.organization.id, userId: f.human.id, role: 'admin',
    } })
    for (const [index, team] of f.teams.entries()) {
      await f.fixture.teamMember.create({ data: { teamId: team.id, userId: f.human.id, role: 'admin' } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
      [f.sessions[index]!.id, f.human.id, f.organization.id, team.id, '0'.repeat(64)])
    }
    const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
    const createDispatch = async (options: {
      lockTtlSeconds?: number
      beforeAuthorize?: () => Promise<void>
    } = {}) => {
      const workerInstanceId = randomUUID()
      const dispatch = await createWorkerDispatchRuntime({
        workerInstanceId,
        authorizeClaim: async (proof) => {
          await options.beforeAuthorize?.()
          return original.authorizeClaim(proof)
        },
      })
      dispatches.push(dispatch)
      const registered = await offline.query<{ id: string }>(`SELECT id FROM security.worker_boot_receipts
        WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
      bootIds.push(...registered.rows.map((row) => row.id))
      return dispatch
    }
    const createProvider = async (options: {
      lockTtlSeconds?: number
      beforeAuthorize?: () => Promise<void>
    } = {}): Promise<PgQueueProvider> => {
      const dispatch = await createDispatch(options)
      return new PgQueueProvider(f.pool, {
        dispatchRuntime: dispatch,
        ...(options.lockTtlSeconds ? { lockTtlSeconds: options.lockTtlSeconds } : {}),
      })
    }
    const runExpirySweep = async (body: (target: WorkerSweepTarget) => Promise<void>): Promise<void> => {
      const dispatch = await createDispatch()
      await dispatch.runTeamSweep('dead_queue_job_expire', async (target, authority) => {
        // Discovery is cluster metadata. Unrelated fixtures get no product read
        // or effect, and no claim/receipt count is assumed by the assertions.
        if (target.organizationId !== f.organization.id) return
        await authority.runWithFreshClaimAuthority(() => body(target))
      })
    }
    const seedPendingJob = async (topic: string, payload: Record<string, unknown> = {}): Promise<string> => {
      const key = randomUUID()
      return f.run(0, async () => {
        assert.equal(await enqueueQueueJob(f.db, { topic, payload, idempotencyKey: key }), true)
        const row = await f.db.queueJob.findFirstOrThrow({ where: { topic, idempotencyKey: key } })
        assert.equal(row.teamId, f.teams[0]!.id)
        assert.ok(row.sourceAuthorityRef && row.sourceAuthorityFence)
        ownedJobs.add(row.id)
        return row.id
      })
    }
    const assertOwned = (id: string): void => assert.ok(ownedJobs.has(id), 'Only this fixture may force its lease state.')
    const seedStuckJob = async (topic: string, input: {
      attempt: number; maxAttempts: number; olderBySeconds: number
    }): Promise<string> => {
      const id = await seedPendingJob(topic)
      await offline.query(`UPDATE queue_jobs SET status='processing',attempt=$2,max_attempts=$3,
        locked_until=now()-interval '1 minute',enqueued_at=now()-make_interval(secs=>$4),
        started_at=now()-interval '10 minutes' WHERE id=$1 AND organization_id=$5 AND team_id=$6`,
      [id, input.attempt, input.maxAttempts, input.olderBySeconds, f.organization.id, f.teams[0]!.id])
      return id
    }
    const expireJobLock = async (id: string): Promise<void> => {
      assertOwned(id)
      await offline.query(`UPDATE queue_jobs SET locked_until=now()-interval '1 minute'
        WHERE id=$1 AND organization_id=$2 AND team_id=$3`, [id, f.organization.id, f.teams[0]!.id])
    }
    const takeClaim = async (id: string): Promise<void> => {
      assertOwned(id)
      await offline.query(`UPDATE queue_jobs SET status='pending'
        WHERE id=$1 AND organization_id=$2 AND team_id=$3`, [id, f.organization.id, f.teams[0]!.id])
    }
    const query = ((...args: unknown[]) => f.run(0, async () =>
      Reflect.apply(f.pool.query, f.pool, args))) as Pool['query']
    const revokeOriginalSession = async (): Promise<void> => {
      await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
    }
    const inspectOwnedControlTick = async (claim: TickClaim) => {
      assert.ok(bootIds.includes(claim.workerBootId), 'Only this fixture may inspect its original tick.')
      const rows = await offline.query<{ issued_at: Date; lease_expires_at: Date; settled_at: Date | null }>(
        `SELECT issued_at,lease_expires_at,settled_at FROM security.control_tick_claims
         WHERE id=$1 AND worker_boot_id=$2 AND fence=$3 AND tick_kind=$4`,
        [claim.receiptId, claim.workerBootId, claim.fence, claim.tickKind],
      )
      assert.equal(rows.rows.length, 1)
      return rows.rows[0]!
    }
    const expireOwnedControlTick = async (claim: TickClaim): Promise<void> => {
      await inspectOwnedControlTick(claim)
      const expired = await offline.query(`UPDATE security.control_tick_claims
        SET issued_at=now()-interval '2 minutes',lease_expires_at=now()-interval '1 second'
        WHERE id=$1 AND worker_boot_id=$2 AND fence=$3 AND tick_kind=$4 AND settled_at IS NULL`,
      [claim.receiptId, claim.workerBootId, claim.fence, claim.tickKind])
      assert.equal(expired.rowCount, 1)
    }
    return { createProvider, createDispatch, seedPendingJob, seedStuckJob, expireJobLock, takeClaim, query, close,
      runExpirySweep, inspectOwnedControlTick, expireOwnedControlTick,
      run: <T>(body: () => Promise<T>) => f.run(0, body), scopedPool: f.pool, revokeOriginalSession,
      runTeam: f.run, organization: f.organization, human: f.human, teams: f.teams,
      db: f.db, products: f.products, transport: f.transport, offlineFixture: f.fixture }
  } catch (error) {
    await close()
    throw error
  }
}

export type QueueTeamFixture = Awaited<ReturnType<typeof createQueueTeamFixture>>

export const withQueueTeamFixture = async (body: (fixture: QueueTeamFixture) => Promise<void>): Promise<void> => {
  const fixture = await createQueueTeamFixture()
  try { await body(fixture) } finally { await fixture.close() }
}
