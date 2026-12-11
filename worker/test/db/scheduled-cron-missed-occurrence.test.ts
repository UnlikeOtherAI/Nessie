import assert from 'node:assert/strict'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { claimDueScheduledTriggers } from '../../src/control/trigger-scheduler-claims.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { revalidateUnattendedTriggerRunAdmission } from '../../src/run/execute/scheduled-trigger-admission.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

for (const visibility of ['private', 'team'] as const) {
  runDatabaseTest(`05.07 ${visibility} skips wholly missed cron work and admits the current occurrence once`, async t => {
    const s = await setupTriggerResources(t)
    await assertGlobalQueuesQuiet(s.prisma)
    const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
    const { trigger } = await s.createTrigger(thread.id, 'scheduled', visibility)
    const elapsed = s.occurrence
    const current = new Date('2020-01-02T09:00:00.000Z')
    const next = new Date('2020-01-03T09:00:00.000Z')
    const key = (at: Date) => `scheduled:${trigger.id}:${at.toISOString()}`
    const sweep = () => sweepDueScheduledTriggers(s.prisma, { now: current, limit: 1, humanAuthorityAdmission: s.admission })

    assert.equal(await s.prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 0)
    await sweep()
    const missed = await s.prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: trigger.id, dedupeKey: key(elapsed) } },
    })
    assert.equal(missed.status, 'skipped')
    assert.deepEqual(missed.result, { reason: 'scheduled_occurrence_missed' })
    assert.equal(await s.prisma.run.count({ where: { threadId: thread.id } }), 0)
    assert.equal(await s.prisma.message.count({ where: { threadId: thread.id } }), 0)
    assert.equal(await s.prisma.runThreadPendingMessage.count({ where: { threadId: thread.id } }), 0)
    const afterSkip = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    assert.equal(afterSkip.nextRunAt?.toISOString(), current.toISOString())
    assert.equal(afterSkip.lastFiredAt, null)
    assert.equal(afterSkip.status, 'active')

    await sweep()
    await sweep()
    const run = await s.prisma.run.findFirstOrThrow({ where: { triggerId: trigger.id },
      include: { triggerDelivery: true } })
    assert.equal(run.triggerDelivery?.dedupeKey, key(current))
    assert.equal(run.triggerDelivery?.status, 'delivered')
    assert.equal(await s.prisma.run.count({ where: { triggerId: trigger.id } }), 1)
    const job = await s.prisma.queueJob.findFirstOrThrow({ where: { runId: run.id, topic: 'run.execute' } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actor.actorId, s.scope.agentId)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, visibility === 'private' ? s.scope.userId : undefined)
    assert.equal(payload.actorContext.actionContext.authorizerOrigin?.userId,
      visibility === 'team' ? s.scope.userId : undefined)
    const settled = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    assert.equal(settled.nextRunAt?.toISOString(), next.toISOString())
    t.diagnostic(JSON.stringify({ visibility, skippedDelivery: missed.id, currentDelivery: run.triggerDelivery?.id,
      currentRun: run.id, currentJob: job.id }))
  })

  runDatabaseTest(`05.07 ${visibility} recovers an already-admitted cron delivery across an elapsed claim`, async t => {
    const s = await setupTriggerResources(t)
    await assertGlobalQueuesQuiet(s.prisma)
    const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
    const { trigger } = await s.createTrigger(thread.id, 'scheduled', visibility)
    const scheduledFor = s.occurrence.toISOString()
    const dedupeKey = `scheduled:${trigger.id}:${scheduledFor}`
    const [claim] = await claimDueScheduledTriggers(s.prisma, { now: s.occurrence, limit: 1 })
    assert.ok(claim)
    const { agent } = await s.prisma.agentTrigger.findUniqueOrThrow({
      where: { id: trigger.id }, select: { agent: { select: { agentKind: true, organizationId: true,
        teamId: true, projectId: true } } },
    })
    assert.ok(agent)
    // Stop after the real admission transaction commits and before cadence settlement.
    await queueTriggerRun(s.prisma, { admissionPolicy: 'scheduled_fail_closed', dedupeKey,
      payload: { scheduledFor, triggerId: trigger.id }, source: 'scheduler', humanAuthorityAdmission: s.admission,
      trigger: { ...claim, agent, agentId: s.scope.agentId, targetChannelId: s.scope.channelId, targetThreadId: thread.id,
        schedulerClaim: { id: claim.schedulerClaimId, nextRunAt: claim.nextRunAt, observedAt: s.occurrence } } })
    const delivery = await s.prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: trigger.id, dedupeKey } },
    })
    assert.equal(delivery.status, 'delivered')
    const run = await s.prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
    const job = await s.prisma.queueJob.findFirstOrThrow({ where: { runId: run.id, topic: 'run.execute' } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const current = new Date('2020-01-02T09:00:00.000Z')
    await sweepDueScheduledTriggers(s.prisma, { now: current, limit: 1, humanAuthorityAdmission: s.admission })
    const recovered = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    assert.equal(recovered.schedulerClaimId, null)
    assert.equal(recovered.nextRunAt?.toISOString(), current.toISOString())
    assert.deepEqual(await s.prisma.agentTriggerDelivery.findMany({ where: { triggerId: trigger.id } }), [delivery])
    assert.equal(await s.prisma.run.count({ where: { triggerId: trigger.id } }), 1)
    assert.equal(await s.prisma.queueJob.count({ where: { runId: run.id, topic: 'run.execute' } }), 1)
    assert.equal(await revalidateUnattendedTriggerRunAdmission(s.prisma, {
      agent: { id: s.scope.agentId }, channel: { id: s.scope.channelId, organizationId: s.scope.organizationId }, run,
    }, payload.actorContext, s.admission), 'admitted')
    t.diagnostic(JSON.stringify({ visibility, recoveredDelivery: delivery.id, preservedRun: run.id, preservedJob: job.id }))
  })
}


runDatabaseTest('a fixed-delay interval keeps its one due occurrence and advances from the sweep', async t => {
  const s = await setupTriggerResources(t)
  await assertGlobalQueuesQuiet(s.prisma)
  const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
  const { trigger } = await s.createTrigger(thread.id, 'interval', 'private')
  const now = new Date('2020-01-02T09:00:00.000Z')
  const sweep = () => sweepDueScheduledTriggers(s.prisma, { now, limit: 1, humanAuthorityAdmission: s.admission })
  await sweep()
  await sweep()
  const deliveries = await s.prisma.agentTriggerDelivery.findMany({ where: { triggerId: trigger.id } })
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0]?.dedupeKey, `scheduled:${trigger.id}:${s.occurrence.toISOString()}`)
  assert.equal(deliveries[0]?.status, 'delivered')
  assert.equal(await s.prisma.run.count({ where: { triggerId: trigger.id } }), 1)
  const settled = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  assert.equal(settled.nextRunAt?.toISOString(), '2020-01-02T09:30:00.000Z')
})
