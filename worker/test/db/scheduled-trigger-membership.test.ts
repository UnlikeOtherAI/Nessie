import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { claimRunExecution } from '@nessie/db'
import { whileItWaits } from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { cancelRefusedWake } from './refused-wake.js'
import { buildNextScheduledRunAt, createUoaHumanAdmission, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema, ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'

import { publishScheduleEvent } from './published-schedule-event.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { claimDueScheduledTriggers, finalizeScheduledTriggerClaim } from '../../src/control/trigger-scheduler-claims.js'
import {
  revalidateUnattendedTriggerRunAdmission,
} from '../../src/run/execute/scheduled-trigger-admission.js'
import { assertGlobalQueuesQuiet } from './support.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  agentId: string
  channelId: string
  config: Record<string, unknown>
  organizationId: string
  scheduledFor: Date
  threadId: string
  triggerId: string
  userId?: string
}

const seedSchedule = async (
  prisma: PrismaClient,
  input: {
    nextRunAt?: Date
    skipWhenEmpty?: boolean
    userOwned?: boolean
  } = {},
): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `scheduled membership ${suffix}` },
  })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: 't', projectId: project.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'public',
      organizationId: organization.id,
      projectId: project.id,
      slug: `public-${suffix}`,
      teamId: team.id,
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({
    data: { channelId: channel.id },
  })
  const user = input.userOwned
    ? await prisma.user.create({
        data: {
          displayName: 'Scheduled user',
          email: `scheduled-${suffix}@example.test`,
        },
      })
    : null
  if (user) {
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, userId: user.id },
    })
    await prisma.teamMember.create({
      data: { teamId: team.id, userId: user.id },
    })
    await prisma.channelMember.create({
      data: { channelId: channel.id, userId: user.id },
    })
  }
  const agent = await prisma.agent.create({
    data: {
      agentKind: 'shared',
      name: 'A',
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  await prisma.agentBinding.create({
    data: { agentId: agent.id, channelId: channel.id },
  })
  const config: Record<string, unknown> = user
    ? {
        createdByUserId: user.id,
        interval_minutes: 10_080,
        launchOrigin: {
          organizationId: organization.id,
          projectId: project.id,
          teamId: team.id,
          userId: user.id,
        },
      }
    : {
        createdViaTool: true,
        interval_minutes: 10_080,
        ...(input.skipWhenEmpty ? { skipWhenEmpty: true } : {}),
      }
  const scheduledFor = input.nextRunAt
    ?? new Date(Date.now() - 120_000)
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      config,
      nextRunAt: scheduledFor,
      targetChannelId: channel.id,
      targetThreadId: thread.id,
      type: 'interval',
    },
  })
  return {
    agentId: agent.id,
    channelId: channel.id,
    config,
    organizationId: organization.id,
    scheduledFor,
    threadId: thread.id,
    triggerId: trigger.id,
    ...(user ? { userId: user.id } : {}),
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed): Promise<void> => {
  await prisma.$executeRawUnsafe(
    'DELETE FROM queue_jobs WHERE payload->>\'triggerId\' = $2::text OR '
    + 'payload->>\'threadId\' IN '
    + '(SELECT id::text FROM threads WHERE channel_id = $1::uuid)',
    seed.channelId,
    seed.triggerId,
  )
  await prisma.organization.delete({ where: { id: seed.organizationId } })
  if (seed.userId) await prisma.user.delete({ where: { id: seed.userId } })
}

const fireTarget = async (prisma: PrismaClient, seed: Seed) => {
  const { agent, ...trigger } = await prisma.agentTrigger.findUniqueOrThrow({
    where: { id: seed.triggerId }, include: { agent: true },
  })
  assert.ok(agent)
  return { ...trigger, agent, agentId: seed.agentId, targetChannelId: seed.channelId,
    targetThreadId: seed.threadId }
}

runDatabaseTest('a quiet schedule stops when its shared agent leaves the channel', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const now = new Date()
  const seed = await seedSchedule(prisma, { skipWhenEmpty: true })

  try {
    await prisma.agentBinding.deleteMany({
      where: { agentId: seed.agentId, channelId: seed.channelId },
    })
    await sweepDueScheduledTriggers(prisma, { limit: 10, now })

    const trigger = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: seed.triggerId },
      select: {
        enabled: true,
        healthReason: true,
        lastFiredAt: true,
        nextRunAt: true,
        status: true,
      },
    })
    assert.equal(trigger.enabled, false)
    assert.equal(trigger.status, 'error')
    assert.equal(trigger.healthReason, 'agent_channel_access_lost')
    assert.equal(trigger.lastFiredAt, null)
    assert.equal(
      trigger.nextRunAt?.toISOString(),
      buildNextScheduledRunAt({
        config: seed.config,
        from: seed.scheduledFor,
        now,
        type: 'interval',
      })?.toISOString(),
    )
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({
      where: { triggerId: seed.triggerId },
      select: { nextRetryAt: true, status: true },
    })
    assert.equal(delivery.status, 'failed')
    assert.equal(delivery.nextRetryAt, null)
    assert.equal(await prisma.run.count({ where: { triggerId: seed.triggerId } }), 0)
    assert.equal(
      await prisma.message.count({ where: { threadId: seed.threadId } }),
      0,
      'membership admission must run before the empty-work check can skip',
    )
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a delivered occurrence is never rewritten after removal', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const now = new Date()
  const seed = await seedSchedule(prisma)
  const delivery = await prisma.agentTriggerDelivery.create({
    data: {
      dedupeKey: `scheduled:${seed.triggerId}:${seed.scheduledFor.toISOString()}`,
      deliveredAt: new Date(),
      source: 'scheduler',
      status: 'delivered',
      triggerId: seed.triggerId,
    },
  })

  try {
    await prisma.agentBinding.deleteMany({
      where: { agentId: seed.agentId, channelId: seed.channelId },
    })
    await sweepDueScheduledTriggers(prisma, { limit: 10, now })

    const settledDelivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
      select: { status: true },
    })
    assert.equal(settledDelivery.status, 'delivered')
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: seed.triggerId },
      select: { healthReason: true, status: true },
    })
    assert.equal(trigger.status, 'active')
    assert.equal(trigger.healthReason, null)
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

for (const raced of [false, true]) {
  runDatabaseTest(`queued schedule loses membership and ${raced ? 'a concurrent claim wins' : 'cancellation wins'}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedSchedule(prisma, { userOwned: true, nextRunAt: new Date(Date.now() + 3_600_000) })
    try {
      await queueTriggerRun(prisma, { trigger: await fireTarget(prisma, seed), source: 'scheduler', payload: {} })
      const run = await prisma.run.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
      const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
      const { actorContext } = RunExecuteJobPayloadSchema.parse(job.payload)
      await prisma.agentBinding.deleteMany({ where: { agentId: seed.agentId, channelId: seed.channelId } })
      const result = await revalidateUnattendedTriggerRunAdmission(prisma, {
        agent: { id: seed.agentId }, channel: { id: seed.channelId, organizationId: seed.organizationId }, run,
      }, actorContext)
      const cancel = () => cancelRefusedWake(prisma, run.id, result)
      if (raced) {
        const won = await whileItWaits(prisma, async () => undefined, async tx => {
          assert.ok((await claimRunExecution(tx, run.id, randomUUID())).claimed)
        }, cancel)
        assert.equal(won, false)
      } else assert.equal(await cancel(), true)
      const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
      assert.equal(trigger.status, raced ? 'active' : 'error')
      assert.equal(trigger.healthReason, raced ? null : 'agent_channel_access_lost')
      const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId! } })
      assert.equal(delivery.status, raced ? 'delivered' : 'failed')
      assert.equal(delivery.nextRetryAt, null)
      assert.equal(await prisma.queueJob.count({ where: { topic: 'trigger.health-alert',
        payload: { path: ['triggerId'], equals: seed.triggerId } } }), raced ? 0 : 1)
    } finally {
      await cleanup(prisma, seed)
      await prisma.$disconnect()
    }
  })
}

runDatabaseTest('a public-channel schedule stops after its user leaves', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const now = new Date()
  const seed = await seedSchedule(prisma, { userOwned: true })
  assert.ok(seed.userId)

  try {
    await prisma.channelMember.deleteMany({
      where: { channelId: seed.channelId, userId: seed.userId },
    })
    await sweepDueScheduledTriggers(prisma, { limit: 10, now })

    const stopped = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: seed.triggerId },
      select: { enabled: true, healthReason: true, lastFiredAt: true, status: true },
    })
    assert.equal(stopped.enabled, false)
    assert.equal(stopped.status, 'error')
    assert.equal(stopped.healthReason, 'channel_access_lost')
    assert.equal(stopped.lastFiredAt, null)
    assert.equal(await prisma.run.count({ where: { triggerId: seed.triggerId } }), 0)
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({
      where: { triggerId: seed.triggerId },
      select: { nextRetryAt: true, status: true },
    })
    assert.equal(delivery.status, 'failed')
    assert.equal(delivery.nextRetryAt, null)
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})

for (const stopped of ['authorizer removed', 'agent removed', 'paused'] as const) {
  runDatabaseTest(`an exact saved message does not appear when ${stopped}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedSchedule(prisma, { userOwned: true })
    try {
      await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: {
        config: { ...seed.config, scheduledMessage: { content: 'Not authorized anymore', basis: [], privateSources: [] } },
        ...(stopped === 'paused' ? { enabled: false, status: 'paused' } : {}),
      } })
      if (stopped === 'authorizer removed') {
        await prisma.channelMember.deleteMany({ where: { channelId: seed.channelId, userId: seed.userId } })
      }
      if (stopped === 'agent removed') {
        await prisma.agentBinding.deleteMany({ where: { channelId: seed.channelId, agentId: seed.agentId } })
      }
      await sweepDueScheduledTriggers(prisma, { limit: 10, now: new Date() })
      assert.equal(await prisma.message.count({ where: { threadId: seed.threadId } }), 0)
      assert.equal(await prisma.run.count({ where: { triggerId: seed.triggerId } }), 0)
    } finally {
      await cleanup(prisma, seed)
      await prisma.$disconnect()
    }
  })
}

for (const type of ['scheduled', 'interval', 'webhook', 'event'] as const) {
  runDatabaseTest(`queued ${type} work retains its own revision and authority`, async () => {
    const prisma = new PrismaClient()
    const seed = await seedSchedule(prisma, { userOwned: true })
    try {
      const ownerUserId = seed.userId
      assert.ok(ownerUserId)
      const visibilityRevision = randomUUID()
      const config = { ...seed.config, visibilityRevision, ...(type === 'event' ? { events: ['local-test'] } : {}) }
      await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: { type, config } })
      if (type === 'event') {
        await publishScheduleEvent(prisma, seed, ownerUserId)
      } else {
        const source = type === 'webhook' ? 'webhook' : 'scheduler'
        await queueTriggerRun(prisma, { trigger: await fireTarget(prisma, seed), source, payload: {} })
      }
      const run = await prisma.run.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
      const context = {
        agent: { id: seed.agentId }, channel: { id: seed.channelId, organizationId: seed.organizationId }, run,
      }
      const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: seed.triggerId } })
      assert.equal(delivery.visibilityRevision, visibilityRevision)
      const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
      const { actorContext } = RunExecuteJobPayloadSchema.parse(job.payload)
      const admit = () => revalidateUnattendedTriggerRunAdmission(prisma, context, actorContext)
      assert.equal(await admit(), 'admitted')

      if (type === 'interval') {
        await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: { enabled: false } })
        await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: { enabled: true } })
        assert.equal(await admit(), 'cancelled')
      } else if (type === 'webhook' || type === 'event') {
        await prisma.channelMember.deleteMany({ where: { channelId: seed.channelId, userId: ownerUserId } })
        assert.equal(await cancelRefusedWake(prisma, run.id, await admit()), true)
        const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
        assert.equal(trigger.healthReason, 'channel_access_lost')
      } else {
        // A current payer and the queued effective user can be the same person, with different authority.
        const authorizerOrigin = actorContext.tenant.teamId && {
          organizationId: seed.organizationId, teamId: actorContext.tenant.teamId, userId: ownerUserId,
        }
        assert.ok(authorizerOrigin)
        await prisma.agentTrigger.update({ where: { id: seed.triggerId },
          data: { config: { interval_minutes: 10_080, visibilityRevision, authorizerOrigin } } })
        assert.equal(await admit(), 'cancelled')
        // A round trip between audiences changes the revision even when it restores the same person.
        await prisma.agentTrigger.update({ where: { id: seed.triggerId },
          data: { config: { ...config, visibilityRevision: randomUUID() } } })
        assert.equal(await admit(), 'cancelled')

        await prisma.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { source: 'manual' } })
        const requester = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: ownerUserId },
          tenant: actorContext.tenant, actionContext: { requestId: 'manual-trigger' } })
        assert.equal(await revalidateUnattendedTriggerRunAdmission(prisma, context, requester), 'cancelled',
          'changing the source cannot revive the previous launch revision')
        // Delivery revisions are immutable. Run now creates a new receipt.
        const manual = await prisma.agentTriggerDelivery.create({ data: {
          triggerId: seed.triggerId, source: 'manual', status: 'delivered', deliveredAt: new Date(), payload: {},
          dedupeKey: randomUUID(), runThreadId: run.threadId,
        } })
        const fresh = { ...context, run: { ...run, triggerDeliveryId: manual.id } }
        assert.equal(await revalidateUnattendedTriggerRunAdmission(prisma, fresh, requester), 'admitted')
      }
    } finally {
      await cleanup(prisma, seed)
      await prisma.$disconnect()
    }
  })
}

for (const directMessage of [false, true]) {
  runDatabaseTest(`trigger revision changes abort ${directMessage ? 'direct messages' : 'run enqueue'}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedSchedule(prisma, { userOwned: true })
    try {
      const config = { ...seed.config, visibilityRevision: randomUUID(), ...(directMessage
        ? { scheduledMessage: { content: 'Saved message', basis: [], privateSources: [] } } : {}) }
      await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: { config } })
      const authority = createUoaHumanAdmission(prisma)
      const nextRunAt = new Date(Date.now() + 3_600_000)
      let admissions = 0
      const changeDuringAdmission: HumanAuthorityAdmission = Object.assign(async (
        scope: Parameters<HumanAuthorityAdmission>[0],
      ) => {
        const decision = await authority(scope)
        assert.equal(decision.status, 'allowed')
        if (++admissions === 2) await prisma.agentTrigger.update({ where: { id: seed.triggerId },
          data: { config: { ...config, visibilityRevision: randomUUID() }, nextRunAt } })
        return decision
      }, { prepare: authority.prepare, consume: authority.consume })

      await sweepDueScheduledTriggers(prisma, { limit: 10, humanAuthorityAdmission: changeDuringAdmission })
      assert.equal(admissions, 2)
      assert.equal(await prisma.run.count({ where: { triggerId: seed.triggerId } }), 0)
      assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: seed.triggerId } }), 0)
      assert.equal(await prisma.message.count({ where: { threadId: seed.threadId } }), 0)
      const edited = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
      assert.equal(edited.schedulerClaimId, null)
      assert.equal(edited.nextRunAt?.getTime(), nextRunAt.getTime())
    } finally {
      await cleanup(prisma, seed)
      await prisma.$disconnect()
    }
  })
}

for (const edit of ['cadence change', 'disable and re-enable']) {
  runDatabaseTest(`scheduler releases its old claim after a ${edit}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedSchedule(prisma)
    try {
      const where = { id: seed.triggerId }
      const claimed = (await claimDueScheduledTriggers(prisma, { limit: 10 })).find(row => row.id === seed.triggerId)
      assert.ok(claimed)
      if (edit === 'cadence change') {
        await prisma.agentTrigger.update({ where, data: { nextRunAt: new Date(Date.now() + 3_600_000) } })
      } else {
        await prisma.agentTrigger.update({ where, data: { enabled: false } })
        await prisma.agentTrigger.update({ where, data: { enabled: true } })
      }
      const edited = await prisma.agentTrigger.findUniqueOrThrow({ where })
      if (edit === 'disable and re-enable') assert.notEqual(edited.launchRevision, claimed.launchRevision)
      await finalizeScheduledTriggerClaim(prisma, claimed, { nextRunAt: null, status: 'paused' })
      const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where })
      assert.equal(trigger.schedulerClaimId, null)
      assert.deepEqual(trigger.nextRunAt, edited.nextRunAt)
      assert.equal(trigger.status, 'active')
    } finally {
      await cleanup(prisma, seed)
      await prisma.$disconnect()
    }
  })
}

runDatabaseTest('a local team schedule stops when its payer leaves the team', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedSchedule(prisma, { userOwned: true })
  try {
    const authorizerOrigin = ScheduledTriggerLaunchOriginSchema.parse(seed.config['launchOrigin'])
    await prisma.agentTrigger.update({ where: { id: seed.triggerId },
      data: { config: { interval_minutes: 10_080, authorizerOrigin } } })
    await prisma.teamMember.deleteMany({ where: { userId: authorizerOrigin.userId, teamId: authorizerOrigin.teamId } })
    await sweepDueScheduledTriggers(prisma, { limit: 10 })
    assert.equal(await prisma.run.count({ where: { triggerId: seed.triggerId } }), 0)
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
    assert.equal(trigger.status, 'needs_reauthorization')
    assert.equal(trigger.healthReason, 'uoa_identity_unverifiable')
  } finally {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  }
})
