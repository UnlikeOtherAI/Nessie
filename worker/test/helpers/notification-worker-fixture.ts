import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { enqueueQueueJob } from '@nessie/db'
import { RunExecuteJobPayloadSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { createPgPool, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  captureConfiguredSourceAuthority, installPersonalSettingsRelay, PgQueueProvider } from '@nessie/runtime'
import { notificationRecipientFixture } from '../../../packages/runtime/test/helpers/notification-recipient-fixture.js'
import { bindWorkerHandler } from '../../src/authority/claim-context.js'
import { bindPrismaToWorkerClaims } from '../../src/authority/claim-prisma.js'

/** Actual original UOA session, queue receipt and registered recipient; no fabricated claim callback. */
export const notificationWorkerFixture = async (input: {
  mode?: 'uoa' | 'local'
  registerRecipient?: boolean
  contentConnections?: number
  /** Holds an actual UOA request without replacing its original signed authority. */
  beforeUoaRequest?: (request: unknown, init?: RequestInit) => Promise<void>
  /** Harness deadline only; the genuine receipt TTL and renewal remain unchanged. */
  runQueueDeadlineMs?: number
} = {}) => {
  const f = await notificationRecipientFixture({ mode: input.mode, registerRecipient: input.registerRecipient,
    contentConnections: input.contentConnections })
  const workerInstanceId = randomUUID()
  let stopDispatch: (() => Promise<void>) | undefined
  let closePool: (() => Promise<void>) | undefined
  try {
  const deps = { ...f.deps, fetchImpl: async (request: unknown, init?: RequestInit) => {
    await input.beforeUoaRequest?.(request, init)
    return f.deps.fetchImpl(request, init)
  } }
  installPersonalSettingsRelay({ settings: f.local ? null : f.settings, keyRing: f.keyRing, deps })
  const original = createWorkerTeamAuthorityRuntime({ settings: f.local ? null : f.settings, ...deps, uoaConfigured: !f.local })
  const dispatch = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
  stopDispatch = () => dispatch.close()
  const boot = await f.offline.query<{ id: string }>(`SELECT id FROM security.worker_boot_receipts
    WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
  assert.equal(boot.rows.length, 1)
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 1 })
  closePool = () => pool.end()
  const provider = new PgQueueProvider(pool, { dispatchRuntime: dispatch, lockTtlSeconds: 60 })
  const prisma = bindPrismaToWorkerClaims(f.db)
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  const project = await f.fixture.project.create({ data: { ...own, name: 'Recipient-owned attention fixture' } })
  await f.fixture.projectMember.create({ data: { ...own, projectId: project.id, userId: f.recipient.userId } })
  const task = await f.fixture.task.create({ data: { ...own, projectId: project.id,
    assigneeUserId: f.recipient.userId, status: 'assigned', title: 'ORIGINAL-RECIPIENT-TASK-SENTINEL' } })
  const alert = await f.fixture.userAlert.create({ data: { ...own, userId: f.recipient.userId,
    kind: 'task_assigned', taskId: task.id, projectId: project.id, eventKey: `fixture:${randomUUID()}` } })
  const runQueue = async <T>(topic: 'attention.dispatch' | 'run.execute', payload: Record<string, unknown>,
    body: (jobId: string) => Promise<T>, person = f.author): Promise<T> => {
    const key = randomUUID()
    const jobId = await f.runAs(person, async () => {
      assert.equal(await enqueueQueueJob(f.db, { topic, payload, idempotencyKey: key }), true)
      return (await f.db.queueJob.findFirstOrThrow({ where: { topic, idempotencyKey: key } })).id
    })
    return runStoredQueue(topic, jobId, body)
  }
  const runStoredQueue = async <T>(topic: 'attention.dispatch' | 'run.execute' | 'notification.materialize', jobId: string,
    body: (jobId: string) => Promise<T>): Promise<T> => {
    assert.ok(await f.fixture.queueJob.findFirst({ where: { id: jobId, topic,
      organizationId: own.organizationId, teamId: own.teamId } }))
    let resolve!: (value: T) => void, reject!: (error: unknown) => void
    const finished = new Promise<T>((yes, no) => { resolve = yes; reject = no })
    const subscription = provider.subscribe(topic, bindWorkerHandler(async (job) => {
      subscription.stop()
      try { assert.equal(job.id, jobId); resolve(await body(job.id)) } catch (error) { reject(error) }
    }), { pollIntervalMs: 10 })
    const timeout = new AbortController()
    try {
      return await Promise.race([finished, subscription.done.then(() => finished),
        delay(input.runQueueDeadlineMs ?? 45_000, undefined, { signal: timeout.signal }).then(() => {
          throw new Error('The actual recipient worker did not reach its bounded gate.')
        })])
    } finally { timeout.abort(); subscription.stop(); await subscription.done }
  }
  const runConfiguredExecutionAs = async <T>(person: Parameters<typeof f.runAs>[0], payload: RunExecuteJobPayload,
    body: (jobId: string) => Promise<T>): Promise<T> => {
    const parsed = RunExecuteJobPayloadSchema.strict().parse(payload)
    const source = await f.runAs(person, async () => {
      const run = await f.db.run.findFirstOrThrow({ where: { id: parsed.runId,
        organizationId: own.organizationId, teamId: own.teamId, agentId: parsed.agentId, threadId: parsed.threadId },
        select: { trigger: { select: { id: true, sourceAuthorityGeneration: true } } } })
      assert.ok(run.trigger, 'A configured test must own its actual canonical trigger.')
      return captureConfiguredSourceAuthority('agent_trigger', run.trigger.id, run.trigger.sourceAuthorityGeneration)
    })
    // Only the producer row is offline fixture data. Its authority comes from
    // real AUTH capture above and real DISPATCH admission below.
    const job = await f.fixture.queueJob.create({ data: { ...own, dataKind: 'TEAM_CONTENT_JOB',
      topic: 'run.execute', payload: JSON.parse(JSON.stringify(parsed)),
      authorizerUserId: source.authorizerUserId, sourceAuthorityKind: source.kind,
      sourceAuthorityRef: source.id, sourceAuthorityFence: source.fence } })
    await f.offline.query('UPDATE queue_jobs SET enqueued_at=clock_timestamp()-interval \'1 second\' WHERE id=$1', [job.id])
    return runStoredQueue('run.execute', job.id, body)
  }
  const close = async () => {
    let failure: unknown
    try {
      await dispatch.close(); await pool.end()
      await f.offline.query('DELETE FROM security.job_claim_receipts WHERE organization_id=$1', [f.org.id])
      await f.fixture.queueJob.deleteMany({ where: { organizationId: f.org.id } })
      await f.offline.query('DELETE FROM security.sweep_claim_receipts WHERE worker_boot_id=$1', [boot.rows[0]!.id])
      await f.offline.query('DELETE FROM security.sweep_target_refs WHERE organization_id=$1', [f.org.id])
      await f.offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=$1', [boot.rows[0]!.id])
      await f.offline.query('DELETE FROM security.worker_boot_receipts WHERE id=$1', [boot.rows[0]!.id])
      await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.task.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.projectMember.deleteMany({ where: { projectId: project.id } })
      await f.fixture.project.deleteMany({ where: { organizationId: f.org.id } })
    } catch (error) { failure = error }
    try { await f.close() } catch (error) { failure ??= error }
    if (failure) throw failure
  }
  return { ...f, deps, prisma, project, task, alert,
    runNotificationIntent: <T>(jobId: string, body: () => Promise<T>) =>
      runStoredQueue('notification.materialize', jobId, body),
    runJob: <T>(body: (jobId: string) => Promise<T>) => runQueue('attention.dispatch', { alertId: alert.id }, body),
    runExecution: <T>(payload: RunExecuteJobPayload, body: (jobId: string) => Promise<T>) =>
      runQueue('run.execute', RunExecuteJobPayloadSchema.strict().parse(payload), body),
    runExecutionAs: <T>(person: typeof f.author, payload: RunExecuteJobPayload, body: (jobId: string) => Promise<T>) =>
      runQueue('run.execute', RunExecuteJobPayloadSchema.strict().parse(payload), body, person),
    runConfiguredExecution: <T>(payload: RunExecuteJobPayload, body: (jobId: string) => Promise<T>) =>
      runConfiguredExecutionAs(f.author, payload, body),
    runConfiguredExecutionAs,
    runScheduledSweep: (body: Parameters<typeof dispatch.runTeamSweep>[1]) =>
      dispatch.runTeamSweep('scheduled_trigger_due', body),
    close }
  } catch (error) {
    // A refused setup must keep its original error and close every resource
    // already created by this fixture, including a one-install relay refusal.
    await Promise.allSettled([stopDispatch?.(), closePool?.()])
    try {
      await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.task.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.projectMember.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.project.deleteMany({ where: { organizationId: f.org.id } })
      await f.offline.query(`DELETE FROM security.worker_boot_receipts
        WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
    } catch { /* Preserve the original setup failure. */ }
    await f.close().catch(() => {})
    throw error
  }
}
