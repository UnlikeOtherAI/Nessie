import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { drainPendingThreadMessages, sweepPendingThreadMessages } from '@nessie/db'
import { assertGlobalQueuesQuiet, deleteThreadQueueJobs, runDatabaseTest } from './support.js'

/**
 * `trigger.webhook.dispatch` is safe to replay, and it is where the delivery
 * row is now written (audit 9.2, docs/standards/horizontal-scaling/overview.md § 3).
 *
 * The intake route enqueues and acks; the fire lands here. Two things have to
 * hold. The received bytes reach `agent_trigger_deliveries` unchanged — the
 * property the inline path was pinned on, which moved with the work. And the
 * job is replay-safe, because the queue is at-least-once: a dropped ack or a
 * lease expiry hands the same job to a second worker, and a trigger fire that
 * ran twice is two runs and two agent turns in someone's channel.
 */

type Seed = {
  agentId: string
  channelId: string
  organizationId: string
  threadId: string
  triggerId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `trg-wh ${suffix}` } })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `team-${suffix}`, projectId: project.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'Builds',
      organizationId: organization.id,
      projectId: project.id,
      slug: `builds-${suffix}`,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: {
      name: 'Release watcher',
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      config: { apiKey: `ntk_${suffix.replace(/-/g, '')}` },
      targetChannelId: channel.id,
      targetThreadId: thread.id,
      type: 'webhook',
    },
  })

  return {
    agentId: agent.id,
    channelId: channel.id,
    organizationId: organization.id,
    threadId: thread.id,
    triggerId: trigger.id,
  }
}

runDatabaseTest('a webhook delivery stays bound to its accepted authority revision', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  try {
    const where = { id: context.triggerId }
    const { config } = await prisma.agentTrigger.findUniqueOrThrow({ where, select: { config: true } })
    assert.ok(config && typeof config === 'object' && !Array.isArray(config))
    const revision = randomUUID()
    const { launchRevision } = await prisma.agentTrigger.update({
      where, data: { config: { ...config, visibilityRevision: revision } }, select: { launchRevision: true },
    })
    for (const previous of [undefined, randomUUID()]) {
      const dedupeKey = randomUUID()
      await dispatchWebhookTrigger(prisma, { triggerId: context.triggerId, dedupeKey, launchRevision,
        visibilityRevision: previous, payload: { sample: 'original audience only' } })
      const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
        where: { triggerId_dedupeKey: { triggerId: context.triggerId, dedupeKey: `webhook:${dedupeKey}` } },
      })
      assert.equal(receipt.errorMessage, 'trigger_authority_changed')
      assert.equal(receipt.status, 'skipped')
      assert.deepEqual(receipt.payload, {})
    }
    assert.equal(await prisma.run.count({ where: { triggerId: context.triggerId } }), 0)
    const dedupeKey = randomUUID()
    const payload = { sample: 'current audience' }
    await dispatchWebhookTrigger(prisma, {
      triggerId: context.triggerId, dedupeKey, launchRevision, visibilityRevision: revision, payload,
    })
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: context.triggerId, dedupeKey: `webhook:${dedupeKey}` } },
      include: { run: true },
    })
    assert.equal(delivery.status, 'delivered')
    assert.equal(delivery.launchRevision, launchRevision)
    assert.deepEqual(delivery.payload, payload)
    assert.ok(delivery.run)
    assert.equal(delivery.run.triggerId, context.triggerId)
    assert.ok(await prisma.queueJob.findFirst({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: delivery.run.id } },
    }))
    assert.equal(await prisma.run.count({ where: { triggerId: context.triggerId } }), 1)
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('replaying a webhook dispatch fires the trigger once', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  const dedupeKey = `dlv-${randomUUID()}`
  const payload = { build: { id: 'build-42', state: 'passed' }, labels: ['release', 'eu'] }
  const job = { dedupeKey, payload, triggerId: context.triggerId }

  try {
    await dispatchWebhookTrigger(prisma, job)

    const deliveries = await prisma.agentTriggerDelivery.findMany({
      where: { triggerId: context.triggerId },
      select: { dedupeKey: true, payload: true, source: true, status: true },
    })
    assert.equal(deliveries.length, 1, 'the fire is recorded once')
    assert.equal(deliveries[0]?.source, 'webhook')
    assert.equal(deliveries[0]?.status, 'delivered')
    assert.equal(
      deliveries[0]?.dedupeKey,
      `webhook:${dedupeKey}`,
      'the sender’s delivery id is the delivery key, in the namespace it always had',
    )
    assert.deepEqual(
      deliveries[0]?.payload,
      payload,
      'the exact bytes the sender posted reach the delivery row',
    )

    const runs = await prisma.run.findMany({ where: { triggerId: context.triggerId } })
    assert.equal(runs.length, 1, 'one fire is one run')

    // The job is claimed a second time — a dropped ack, a lease expiry, a nack.
    await dispatchWebhookTrigger(prisma, job)

    assert.equal(
      await prisma.agentTriggerDelivery.count({ where: { triggerId: context.triggerId } }),
      1,
      'the replay adds no second delivery',
    )
    assert.equal(
      await prisma.run.count({ where: { triggerId: context.triggerId } }),
      1,
      'and no second run',
    )
    assert.equal(
      await prisma.message.count({ where: { threadId: context.threadId } }),
      1,
      'and no second kickoff message in the channel',
    )
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a trigger paused between the ack and the claim leaves a delivery the ack’s key finds', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  // What the receiver's 202 handed the sender, and called the key
  // `GET /api/v1/workflows/triggers/:id/deliveries` reports for this fire.
  const ackedKey = `dlv-${randomUUID()}`
  const payload = { event: 'ping' }

  try {
    // The receiver's 202 is an acceptance, not a promise: state can change
    // before the job is claimed, so the handler re-checks rather than trusting
    // the readiness the route resolved.
    await prisma.agentTrigger.update({
      where: { id: context.triggerId },
      data: { status: 'paused' },
    })

    await dispatchWebhookTrigger(prisma, {
      dedupeKey: ackedKey,
      payload,
      triggerId: context.triggerId,
    })

    const deliveries = await prisma.agentTriggerDelivery.findMany({
      where: { triggerId: context.triggerId },
      select: {
        dedupeKey: true,
        errorMessage: true,
        payload: true,
        source: true,
        status: true,
      },
    })
    // Not firing is right. Being silent about it is not: without a row the key
    // the sender holds resolves to nothing, forever, and is indistinguishable
    // from a fire still in flight — while the queue job reports success.
    assert.equal(deliveries.length, 1, 'the refused fire is still on the record')
    assert.equal(deliveries[0]?.status, 'skipped')
    assert.equal(
      deliveries[0]?.errorMessage,
      'trigger_paused',
      'and names the readiness reason the receiver’s own 409 would have carried',
    )
    assert.equal(
      deliveries[0]?.dedupeKey,
      `webhook:${ackedKey}`,
      'under exactly the key the 202 handed out (`mapTriggerDeliveryRecord` strips the source namespace)',
    )
    assert.equal(deliveries[0]?.source, 'webhook')
    assert.deepEqual(deliveries[0]?.payload, payload, 'carrying what the sender posted')

    assert.equal(
      await prisma.run.count({ where: { triggerId: context.triggerId } }),
      0,
      'and starts no run',
    )

    // A re-claimed job must not pile up skips, nor collide on the unique key.
    await dispatchWebhookTrigger(prisma, {
      dedupeKey: ackedKey,
      payload,
      triggerId: context.triggerId,
    })
    assert.equal(
      await prisma.agentTriggerDelivery.count({ where: { triggerId: context.triggerId } }),
      1,
      'the replay records the same skip once',
    )
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('an agent unbound between the ack and the claim leaves a delivery too', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  const ackedKey = `dlv-${randomUUID()}`

  try {
    // The other half of the promise: the trigger is still active, so the refusal
    // comes from `queueTriggerRun`'s own gate rather than from the handler's
    // first read. The receiver answers this one 409 AGENT_NOT_BOUND when it can
    // see it; a binding removed after the ack has to reach the operator the
    // only way left — the delivery log.
    await prisma.agentBinding.deleteMany({
      where: { agentId: context.agentId, channelId: context.channelId },
    })

    await dispatchWebhookTrigger(prisma, {
      dedupeKey: ackedKey,
      payload: { event: 'ping' },
      triggerId: context.triggerId,
    })

    const deliveries = await prisma.agentTriggerDelivery.findMany({
      where: { triggerId: context.triggerId },
      select: { dedupeKey: true, errorMessage: true, status: true },
    })
    assert.equal(deliveries.length, 1, 'the refused fire is still on the record')
    assert.equal(deliveries[0]?.status, 'skipped')
    assert.equal(deliveries[0]?.errorMessage, 'agent_not_bound')
    assert.equal(deliveries[0]?.dedupeKey, `webhook:${ackedKey}`)
    assert.equal(
      await prisma.run.count({ where: { triggerId: context.triggerId } }),
      0,
      'and starts no run',
    )
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a pause and resume cannot revive an acknowledged webhook or its retry', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  try {
    const where = { id: context.triggerId }
    const original = await prisma.agentTrigger.findUniqueOrThrow({ where })
    const job = { triggerId: context.triggerId, launchRevision: original.launchRevision,
      dedupeKey: randomUUID(), payload: { event: 'build' } }
    await prisma.agentTrigger.update({ where, data: { enabled: false, status: 'paused' } })
    const resumed = await prisma.agentTrigger.update({ where, data: { enabled: true, status: 'active' } })
    assert.notEqual(original.launchRevision, resumed.launchRevision)
    await Promise.all([dispatchWebhookTrigger(prisma, job), dispatchWebhookTrigger(prisma, job)])
    const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: context.triggerId, dedupeKey: 'webhook:' + job.dedupeKey } },
    })
    assert.equal(receipt.status, 'skipped')
    assert.equal(receipt.launchRevision, original.launchRevision)
    assert.equal(await prisma.run.count({ where: { threadId: context.threadId } }), 0)
    await dispatchWebhookTrigger(prisma, { ...job, launchRevision: resumed.launchRevision, dedupeKey: randomUUID() })
    assert.equal(await prisma.run.count({ where: { threadId: context.threadId } }), 1)
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('drain skips stale webhooks and runs current deliveries individually in order', async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  try {
    const { agentId, threadId, triggerId } = context
    const busy = await prisma.run.create({ data: { agentId, threadId, status: 'running' } })
    const where = { id: triggerId }
    const original = await prisma.agentTrigger.findUniqueOrThrow({ where })
    const dispatch = (launchRevision: string, event: string) => dispatchWebhookTrigger(prisma, {
      triggerId, launchRevision, dedupeKey: randomUUID(), payload: { event },
    })
    await dispatch(original.launchRevision, 'stale')
    await prisma.agentTrigger.update({ where, data: { enabled: false, status: 'paused' } })
    const resumed = await prisma.agentTrigger.update({ where, data: { enabled: true, status: 'active' } })
    await dispatch(resumed.launchRevision, 'current first')
    await dispatch(resumed.launchRevision, 'current second')
    const pending = await prisma.runThreadPendingMessage.findMany({
      where: { agentId, threadId }, orderBy: { seq: 'asc' },
    })
    assert.equal(pending.length, 3)

    const current = pending.slice(1)
    let predecessorId = busy.id
    for (const [index, row] of current.entries()) {
      await prisma.run.update({ where: { id: predecessorId }, data: { status: 'completed', finishedAt: new Date() } })
      const followup = await drainPendingThreadMessages(prisma, { agentId, threadId })
      assert.ok(followup)
      const run = await prisma.run.findUniqueOrThrow({ where: { id: followup } })
      assert.equal(run.triggerId, triggerId)
      assert.equal(run.triggerDeliveryId, row.triggerDeliveryId)
      assert.deepEqual(run.drainedTriggerDeliveryIds, [row.triggerDeliveryId])
      assert.deepEqual(run.drainedMessageIds, [row.messageId])
      const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:batch:${run.id}` } })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(payload.messageId, row.messageId)
      assert.deepEqual(payload.batchMessageIds, [row.messageId])
      assert.equal(await prisma.runThreadPendingMessage.count({ where: { agentId, threadId } }),
        current.length - index - 1)
      predecessorId = run.id
    }
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { agentId, threadId } }), 0)
    const dispositions = await Promise.all(pending.map(row => prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { id: row.triggerDeliveryId! },
      select: { status: true, errorMessage: true },
    })))
    assert.deepEqual(dispositions, [
      { status: 'skipped', errorMessage: 'trigger_paused' },
      { status: 'delivered', errorMessage: null },
      { status: 'delivered', errorMessage: null },
    ])
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('the recovery sweep settles a stale webhook with no eligible sibling', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const context = await seed(prisma)
  try {
    const { agentId, threadId, triggerId } = context
    const busy = await prisma.run.create({ data: { agentId, threadId, status: 'running' } })
    const where = { id: triggerId }
    const original = await prisma.agentTrigger.findUniqueOrThrow({ where })
    await dispatchWebhookTrigger(prisma, {
      triggerId, launchRevision: original.launchRevision, dedupeKey: randomUUID(), payload: { event: 'stale' },
    })
    const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { agentId, threadId } })
    await prisma.agentTrigger.update({ where, data: { enabled: false, status: 'paused' } })
    await prisma.run.update({ where: { id: busy.id }, data: { status: 'completed', finishedAt: new Date() } })

    assert.equal(await sweepPendingThreadMessages(prisma, { limit: 1 }), 0)
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { agentId, threadId } }), 0)
    const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: pending.triggerDeliveryId! } })
    assert.equal(receipt.status, 'skipped')
    assert.equal(receipt.errorMessage, 'trigger_paused')
    assert.equal(await prisma.run.count({ where: { agentId, threadId } }), 1)
  } finally {
    await deleteThreadQueueJobs(prisma, context.threadId)
    await prisma.organization.delete({ where: { id: context.organizationId } })
    await prisma.$disconnect()
  }
})
