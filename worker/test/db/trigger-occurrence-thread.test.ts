import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type AgentTriggerType, type Prisma } from '@prisma/client'
import { RunExecuteJobPayloadSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'

import { retryFailedTriggerDeliveries } from '../../src/control/trigger-delivery-retry.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { revalidateUnattendedTriggerRunAdmission } from '../../src/run/execute/scheduled-trigger-admission.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'
import { failFirstDispatchTransaction } from './trigger-dispatch-failure.js'

/**
 * Where an occurrence runs (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D1, D2): a fresh fire runs in the trigger's report thread and stores it as
 * the delivery's `run_thread_id` in the transaction that queues it, or that
 * records its queueing failed. A retry runs where its occurrence began, even
 * after the trigger moved, and never restamps. Admission holds the run to that
 * thread: the same run in another thread is refused.
 *
 * The scheduler and the retry poller are global, so these need a database
 * where they are the only actor (docs/standards/testing.md).
 */

type Seed = {
  channelId: string
  organizationId: string
  triggerId: string
  /** The approved address. */
  targetThreadId: string
  /** Where it reports. */
  reportThreadId: string
  /** Where a move sends it later. */
  elsewhereThreadId: string
}

const seedTrigger = async (
  prisma: PrismaClient,
  input: { type: AgentTriggerType; config: Prisma.InputJsonValue; nextRunAt?: Date },
): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `occurrence ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'c', slug: `c-${randomUUID()}`, organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  const [target, report, elsewhere] = await Promise.all([0, 1, 2].map(() =>
    prisma.thread.create({ data: { channelId: channel.id } })))
  const agent = await prisma.agent.create({ data: {
    name: 'A', organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({ data: {
    agentId: agent.id, config: input.config, type: input.type, nextRunAt: input.nextRunAt ?? null,
    targetChannelId: channel.id, targetThreadId: target!.id, reportThreadId: report!.id,
  } })
  return { channelId: channel.id, organizationId: org.id, triggerId: trigger.id, targetThreadId: target!.id,
    reportThreadId: report!.id, elsewhereThreadId: elsewhere!.id }
}

const cleanup = async (prisma: PrismaClient, seed: Seed): Promise<void> => {
  await prisma.$executeRawUnsafe(
    'DELETE FROM queue_jobs WHERE payload->>\'triggerId\' = $2::text OR '
    + 'payload->>\'threadId\' IN (SELECT id::text FROM threads WHERE channel_id = $1::uuid)',
    seed.channelId, seed.triggerId,
  )
  await prisma.organization.delete({ where: { id: seed.organizationId } })
}

const kickoffs = (prisma: PrismaClient, threadId: string) =>
  prisma.message.count({ where: { threadId, role: 'system' } })

/** The one run of the trigger, the thread it was queued in, and the admission of it there and elsewhere. */
const settledRun = async (prisma: PrismaClient, seed: Seed) => {
  const run = await prisma.run.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
  const { actorContext } = RunExecuteJobPayloadSchema.parse(job.payload)
  const admit = (threadId: string) => revalidateUnattendedTriggerRunAdmission(prisma, {
    agent: { id: run.agentId }, channel: { id: seed.channelId, organizationId: seed.organizationId },
    run: { ...run, threadId },
  }, actorContext)
  return { run, admit }
}

const SCHEDULE = { cron: '0 0 1 1 *', createdViaTool: true }

runDatabaseTest('a scheduled fire runs in the report thread, stamps it, and is admitted only there', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const now = new Date()
  const seed = await seedTrigger(prisma, { type: 'scheduled', config: SCHEDULE,
    nextRunAt: new Date(now.getTime() - 120_000) })
  try {
    await sweepDueScheduledTriggers(prisma, { limit: 10, now })
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
    assert.equal(delivery.runThreadId, seed.reportThreadId, 'stamped when queued')
    const { run, admit } = await settledRun(prisma, seed)
    assert.equal(run.threadId, seed.reportThreadId)
    assert.deepEqual([await kickoffs(prisma, seed.reportThreadId), await kickoffs(prisma, seed.targetThreadId)], [1, 0])
    assert.equal(await admit(seed.reportThreadId), 'admitted')
    assert.equal(await admit(seed.targetThreadId), 'cancelled', 'the target is no longer the occurrence\'s thread')
    assert.equal(await admit(seed.elsewhereThreadId), 'cancelled', 'a run elsewhere cannot borrow the authority')
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a failed first fire records its thread, and the retry runs there after a move', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const now = new Date()
  const seed = await seedTrigger(prisma, { type: 'scheduled', config: SCHEDULE,
    nextRunAt: new Date(now.getTime() - 120_000) })
  try {
    await sweepDueScheduledTriggers(failFirstDispatchTransaction(prisma), { limit: 10, now })
    const failed = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
    assert.equal(failed.status, 'failed')
    assert.equal(failed.runThreadId, seed.reportThreadId, 'stamped by the transaction that recorded the failure')

    // The person moves the trigger before the retry.
    await prisma.agentTrigger.update({ where: { id: seed.triggerId },
      data: { reportThreadId: seed.elsewhereThreadId } })
    await prisma.agentTriggerDelivery.update({ where: { id: failed.id },
      data: { nextRetryAt: new Date(Date.now() - 60_000) } })
    await retryFailedTriggerDeliveries(prisma, reattemptTriggerDelivery, { limit: 10 })

    const { run, admit } = await settledRun(prisma, seed)
    assert.equal(run.threadId, seed.reportThreadId, 'the occurrence finishes where it began')
    const retried = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
    assert.equal(retried.runThreadId, seed.reportThreadId, 'a retry never restamps')
    assert.equal(await kickoffs(prisma, seed.elsewhereThreadId), 0)
    assert.equal(await admit(seed.reportThreadId), 'admitted', 'admitted where it was queued, not where it reports now')
    assert.equal(await admit(seed.elsewhereThreadId), 'cancelled')
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a webhook fire is stamped when it is queued', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTrigger(prisma, { type: 'webhook',
    config: { apiKey: `ntk_${randomUUID().replace(/-/g, '')}` } })
  try {
    const dedupeKey = randomUUID()
    await dispatchWebhookTrigger(prisma, { triggerId: seed.triggerId, dedupeKey, payload: { build: 'passed' } })
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: seed.triggerId, dedupeKey: `webhook:${dedupeKey}` } },
      include: { run: true },
    })
    assert.equal(delivery.status, 'delivered')
    assert.equal(delivery.runThreadId, seed.reportThreadId)
    assert.equal(delivery.run?.threadId, seed.reportThreadId)
    assert.equal(await kickoffs(prisma, seed.targetThreadId), 0)
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

runDatabaseTest('an event fire runs in the report thread and is stamped when it is queued', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTrigger(prisma, { type: 'event', config: { events: ['deal.won'] } })
  try {
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId },
      include: { targetChannel: { select: { teamId: true } } } })
    const dedupeKey = randomUUID()
    await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse({
      actorContext: { actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
        actionContext: { requestId: randomUUID() },
        tenant: { organizationId: seed.organizationId, teamId: trigger.targetChannel!.teamId } },
      dedupeKey, eventType: 'deal.won', payload: { dealId: 'd-1' }, source: 'test',
    }))
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: seed.triggerId, dedupeKey: `event:${seed.triggerId}:${dedupeKey}` } },
      include: { run: true },
    })
    assert.equal(delivery.runThreadId, seed.reportThreadId)
    assert.equal(delivery.run?.threadId, seed.reportThreadId)
    assert.equal(await kickoffs(prisma, seed.targetThreadId), 0)
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a retry of an occurrence from before run_thread_id runs at the target', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedTrigger(prisma, { type: 'webhook',
    config: { apiKey: `ntk_${randomUUID().replace(/-/g, '')}` } })
  try {
    const failed = await prisma.agentTriggerDelivery.create({ data: {
      triggerId: seed.triggerId, dedupeKey: `webhook:${randomUUID()}`, payload: {}, retryCount: 1,
      source: 'webhook', status: 'failed', nextRetryAt: new Date(Date.now() - 60_000),
    } })
    await retryFailedTriggerDeliveries(prisma, reattemptTriggerDelivery, { limit: 10 })
    const { run } = await settledRun(prisma, seed)
    assert.equal(run.threadId, seed.targetThreadId, 'it was queued before report threads, at the target')
    const retried = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
    assert.equal(retried.runThreadId, null, 'and the retry stamps nothing')
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})
