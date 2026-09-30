import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { enqueueQueueJob } from '@nessie/db'
import { createPgPool, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  installPersonalSettingsRelay, PgQueueProvider } from '@nessie/runtime'
import { notificationRecipientFixture } from '../../../packages/runtime/test/helpers/notification-recipient-fixture.js'
import { bindWorkerHandler } from '../../src/authority/claim-context.js'
import { bindPrismaToWorkerClaims } from '../../src/authority/claim-prisma.js'

/** Actual original UOA session, queue receipt and registered recipient; no fabricated claim callback. */
export const notificationWorkerFixture = async () => {
  const f = await notificationRecipientFixture()
  installPersonalSettingsRelay({ settings: f.settings, keyRing: f.keyRing, deps: f.deps })
  const original = createWorkerTeamAuthorityRuntime({ settings: f.settings, ...f.deps, uoaConfigured: true })
  const workerInstanceId = randomUUID()
  const dispatch = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
  const boot = await f.offline.query<{ id: string }>(`SELECT id FROM security.worker_boot_receipts
    WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
  assert.equal(boot.rows.length, 1)
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 1 })
  const provider = new PgQueueProvider(pool, { dispatchRuntime: dispatch, lockTtlSeconds: 60 })
  const prisma = bindPrismaToWorkerClaims(f.db)
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  const project = await f.fixture.project.create({ data: { ...own, name: 'Recipient-owned attention fixture' } })
  await f.fixture.projectMember.create({ data: { ...own, projectId: project.id, userId: f.recipient.userId } })
  const task = await f.fixture.task.create({ data: { ...own, projectId: project.id,
    assigneeUserId: f.recipient.userId, status: 'assigned', title: 'ORIGINAL-RECIPIENT-TASK-SENTINEL' } })
  const alert = await f.fixture.userAlert.create({ data: { ...own, userId: f.recipient.userId,
    kind: 'task_assigned', taskId: task.id, projectId: project.id, eventKey: `fixture:${randomUUID()}` } })
  const runJob = async <T>(body: (jobId: string) => Promise<T>): Promise<T> => {
    const key = randomUUID()
    const jobId = await f.run(async () => {
      assert.equal(await enqueueQueueJob(f.db, { topic: 'attention.dispatch',
        payload: { alertId: alert.id }, idempotencyKey: key }), true)
      return (await f.db.queueJob.findFirstOrThrow({ where: { topic: 'attention.dispatch', idempotencyKey: key } })).id
    })
    let resolve!: (value: T) => void, reject!: (error: unknown) => void
    const finished = new Promise<T>((yes, no) => { resolve = yes; reject = no })
    const subscription = provider.subscribe('attention.dispatch', bindWorkerHandler(async (job) => {
      subscription.stop()
      try { assert.equal(job.id, jobId); resolve(await body(job.id)) } catch (error) { reject(error) }
    }), { pollIntervalMs: 10 })
    const timeout = new AbortController()
    try {
      return await Promise.race([finished, subscription.done.then(() => finished),
        delay(20_000, undefined, { signal: timeout.signal }).then(() => {
          throw new Error('The actual recipient worker did not reach its bounded gate.')
        })])
    } finally { timeout.abort(); subscription.stop(); await subscription.done }
  }
  const close = async () => {
    await dispatch.close(); await pool.end()
    await f.offline.query('DELETE FROM security.job_claim_receipts WHERE organization_id=$1', [f.org.id])
    await f.fixture.queueJob.deleteMany({ where: { organizationId: f.org.id } })
    await f.offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=$1', [boot.rows[0]!.id])
    await f.offline.query('DELETE FROM security.worker_boot_receipts WHERE id=$1', [boot.rows[0]!.id])
    await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id } })
    await f.fixture.task.deleteMany({ where: { organizationId: f.org.id } })
    await f.fixture.projectMember.deleteMany({ where: { projectId: project.id } })
    await f.fixture.project.deleteMany({ where: { organizationId: f.org.id } })
    await f.close()
  }
  return { ...f, prisma, project, task, alert, runJob, close }
}
