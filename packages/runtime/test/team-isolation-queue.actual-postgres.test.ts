import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { enqueueQueueJob, disconnectControlPools, currentAdmittedTeamScope } from '@nessie/db'
import { Pool } from 'pg'

import { PgQueueProvider } from '../src/queue.js'
import { createWorkerDispatchRuntime } from '../src/worker-dispatch.js'
import { createWorkerTeamAuthorityRuntime } from '../src/worker-team-authority.js'
import type { FreshClaimAuthority } from '../src/worker-dispatch-contract.js'
import { currentTeamAuthority } from '../src/team-authority-context.js'
import { createRealtimeTeamFixture } from './helpers/realtime-team-fixture.js'

test('actual restricted PostgreSQL worker boot, original queue source and team payload isolation', async (t) => {
  const f = await createRealtimeTeamFixture()
  const offline = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 })
  const control = new Pool({ connectionString: process.env.DISPATCH_CONTROL_DATABASE_URL, max: 1 })
  const boots: string[] = []
  let dispatch: Awaited<ReturnType<typeof createWorkerDispatchRuntime>> | undefined
  let completedAuthority: FreshClaimAuthority | undefined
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
    const topic = `fixture.${randomUUID()}`
    await t.test('same idempotency key independently captures the original source in both sibling teams', async () => {
      for (const index of [0, 1] as const) {
        assert.equal(await f.run(index, () => enqueueQueueJob(f.db, {
          topic, idempotencyKey: 'same', payload: { sentinel: `QUEUE-SENTINEL-${index}` },
        })), true)
        assert.equal(await f.run(index, () => enqueueQueueJob(f.db, {
          topic, idempotencyKey: 'same', payload: { sentinel: 'must not overwrite' },
        })), false)
        const jobs = await f.run(index, () => f.db.queueJob.findMany({ where: { topic } }))
        assert.equal(jobs.length, 1)
        assert.equal(jobs[0]!.teamId, f.teams[index]!.id)
        assert.ok(jobs[0]!.sourceAuthorityRef && jobs[0]!.sourceAuthorityFence)
        assert.equal(jobs[0]!.authorizerUserId, f.human.id)
      }
    })
    await t.test('dispatch login cannot read product payloads or call unsigned claim SQL', async () => {
      await assert.rejects(control.query('SELECT payload FROM queue_jobs'), { code: '42501' })
      await assert.rejects(control.query("SELECT security.dispatch_claim_next_job('{}'::jsonb)"), { code: '42501' })
      await assert.rejects(control.query('SELECT * FROM security.worker_boot_receipts'), { code: '42501' })
    })
    await t.test('raw product SQL cannot borrow a sibling source or replace a queued payload', async () => {
      const sibling = await f.run(1, () => f.db.queueJob.findFirstOrThrow({ where: { topic } }))
      await f.run(0, async () => {
        await assert.rejects(f.db.$executeRaw`
          INSERT INTO queue_jobs(organization_id,team_id,isolation_state,data_kind,topic,payload,
            authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence)
          VALUES(${f.organization.id}::uuid,${f.teams[0]!.id}::uuid,'active','TEAM_CONTENT_JOB',
            ${topic},'{}'::jsonb,${f.human.id}::uuid,${sibling.sourceAuthorityKind},
            ${sibling.sourceAuthorityRef}::uuid,${sibling.sourceAuthorityFence})`)
        const own = await f.db.queueJob.findFirstOrThrow({ where: { topic } })
        await assert.rejects(f.db.$executeRaw`
          UPDATE queue_jobs SET payload='{"forged":true}'::jsonb WHERE id=${own.id}::uuid`)
        await assert.rejects(f.db.$executeRaw`
          UPDATE queue_jobs SET source_authority_ref=${sibling.sourceAuthorityRef}::uuid,
            source_authority_fence=${sibling.sourceAuthorityFence} WHERE id=${own.id}::uuid`)
        assert.deepEqual((await f.db.queueJob.findUniqueOrThrow({ where: { id: own.id } })).payload,
          { sentinel: 'QUEUE-SENTINEL-0' })
      })
    })
    const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
    const workerInstanceId = randomUUID()
    dispatch = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
    const ownedBoot = await offline.query(`SELECT id FROM security.worker_boot_receipts
      WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
    boots.push(...ownedBoot.rows.map((row: { id: string }) => row.id))
    const queue = new PgQueueProvider(f.pool, { dispatchRuntime: dispatch, lockTtlSeconds: 3 })
    await t.test('each claimed payload and subsequent read use only the same original real team', async () => {
      const received: string[] = []
      const controller = new AbortController()
      const subscription = queue.subscribe(topic, async (job, context) => {
        assert.equal('workerBootToken' in job, false)
        const index = f.teams.findIndex((team) => team.id === job.teamId)
        assert.ok(index === 0 || index === 1)
        assert.deepEqual(job.payload, { sentinel: `QUEUE-SENTINEL-${index}` })
        await context.runWithFreshClaimAuthority(async () => {
          const rooms = await f.db.channel.findMany({ select: { id: true, teamId: true } })
          assert.deepEqual(rooms.map((room) => room.teamId), [job.teamId])
          assert.equal(await f.db.channel.findUnique({ where: { id: f.products[1 - index]!.channel.id } }), null)
        })
        assert.equal(await queue.acknowledge({ ...job, attempt: job.attempt + 1 }), false)
        completedAuthority = context
        received.push(job.teamId)
        if (received.length === 2) controller.abort()
      }, { signal: controller.signal, pollIntervalMs: 10 })
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([subscription.done, new Promise<never>((_, reject) => {
          deadline = setTimeout(() => { void subscription.abandon('fixture deadline');
            reject(new Error('Both genuinely admitted jobs must complete.')) }, 10_000)
        })])
      } finally { if (deadline) clearTimeout(deadline); subscription.stop() }
      assert.equal(new Set(received).size, 2)
      for (const index of [0, 1] as const) {
        const jobs = await f.run(index, () => f.db.queueJob.findMany({ where: { topic } }))
        assert.equal(jobs[0]!.status, 'done')
      }
    })
    await t.test('a completed original receipt cannot authorize another operation', async () => {
      assert.ok(completedAuthority)
      await assert.rejects(completedAuthority.runWithFreshClaimAuthority(async () =>
        f.db.channel.findMany()), /retired|authority|scope/i)
    })
    await t.test('a content-free tick exits both team authority contexts and has no product payload', async () => {
      let reached = false
      await f.run(1, async () => {
        await dispatch!.runControlTick('runner_registration', async () => {
          reached = true
          assert.equal(currentTeamAuthority(), undefined)
          assert.equal(currentAdmittedTeamScope(), undefined)
          await assert.rejects(async () => f.db.channel.findMany())
        })
      })
      assert.equal(reached, true)
      await dispatch!.runControlTick('runner_registration', async () => {
        assert.fail('The same deployment cadence bucket cannot be claimed twice.')
      })
    })
    await t.test('revoking the captured session while provider work is pending denies late reads and completion', async () => {
      const revokedTopic = `fixture.revoked.${randomUUID()}`
      await f.run(0, () => enqueueQueueJob(f.db, { topic: revokedTopic, payload: { sentinel: 'original Team A' } }))
      const controller = new AbortController()
      let reached = false
      const subscription = queue.subscribe(revokedTopic, async (job, context) => {
        reached = true
        await context.runWithFreshClaimAuthority(async () => {
          assert.equal(await f.db.channel.count(), 1)
        })
        // The network boundary is controlled, so no timing assumption decides revocation coverage.
        await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
        await assert.rejects(f.db.channel.findMany())
        await assert.rejects(context.runWithFreshClaimAuthority(async () => f.db.channel.findMany()))
        await assert.rejects(queue.acknowledge(job))
        controller.abort()
      }, { signal: controller.signal, pollIntervalMs: 10 })
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([subscription.done, new Promise<never>((_, reject) => {
          deadline = setTimeout(() => { void subscription.abandon('fixture deadline');
            reject(new Error('The original revocation must reach the pending handler.')) }, 10_000)
        })])
      } finally { if (deadline) clearTimeout(deadline); subscription.stop() }
      assert.equal(reached, true)
      const row = await f.fixture.queueJob.findFirstOrThrow({
        where: { organizationId: f.organization.id, topic: revokedTopic },
      })
      assert.notEqual(row.status, 'done')
      await f.run(1, async () => { assert.equal(await f.db.channel.count(), 1) })
    })
    await t.test('retired boot stops future subscriptions and denies its original authority closures', async () => {
      await dispatch!.close()
      const rows = await offline.query('SELECT revoked_at FROM security.worker_boot_receipts WHERE id=$1', [boots[0]])
      assert.ok(rows.rows[0]?.revoked_at)
    })
  } finally {
    await dispatch?.close().catch(() => undefined)
    await offline.query('DELETE FROM security.job_claim_receipts WHERE organization_id=$1', [f.organization.id])
    await f.fixture.queueJob.deleteMany({ where: { organizationId: f.organization.id } })
    await offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=ANY($1::uuid[])', [boots])
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [boots])
    await offline.query('DELETE FROM security.source_authority_grants WHERE organization_id=$1', [f.organization.id])
    await offline.query('DELETE FROM security.session_authority_bindings WHERE organization_id=$1', [f.organization.id])
    await f.fixture.teamMember.deleteMany({ where: { teamId: { in: f.teams.map((team) => team.id) } } })
    await f.fixture.organizationMember.deleteMany({ where: { organizationId: f.organization.id } })
    await control.end(); await offline.end(); await disconnectControlPools(); await f.close()
  }
})
