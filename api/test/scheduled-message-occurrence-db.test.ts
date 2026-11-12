import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { queueTriggerRun } from '@nessie/worker'
import { updateAgentTrigger } from '@nessie/team-admin'
import { pauseAgentTrigger, resumeAgentTrigger } from '../src/services/trigger-crud.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

for (const action of ['pause', 'rearm', 'edit'] as const) {
  databaseTest(`exact message claimed before ${action} cannot publish or retry after it`, async t => {
    const prisma = new PrismaClient()
    const organization = await prisma.organization.create({ data: { name: 'Occurrence fence' } })
    const user = await prisma.user.create({ data: {} })
    t.after(async () => {
      const messages = await prisma.message.findMany({ where: { thread: { channel: { organizationId: organization.id } } },
        select: { id: true } })
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: messages.flatMap(message => [
        `scheduled-message:${message.id}`, `push:${message.id}`,
      ]) } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Schedule' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Schedule' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
    const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
      teamId: team.id, label: 'Schedule', slug: randomUUID(), members: { create: { userId: user.id } } } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: organization.id, projectId: project.id,
      teamId: team.id, name: 'Writer', agentKind: 'shared' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const config = { interval_minutes: 60, createdByUserId: user.id, authorUserId: user.id,
      launchOrigin: { organizationId: organization.id, projectId: project.id, teamId: team.id, userId: user.id },
      scheduledMessage: { content: 'Původní zpráva', basis: [], privateSources: [] } }
    const claimed = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'interval', config,
      targetChannelId: channel.id, targetThreadId: thread.id, nextRunAt: new Date(),
      schedulerClaimId: randomUUID(), schedulerClaimedAt: new Date() } })
    const scope = { organizationId: organization.id, triggerId: claimed.id }
    if (action === 'pause') await pauseAgentTrigger(prisma, scope)
    if (action === 'rearm') await resumeAgentTrigger(prisma, scope)
    if (action === 'edit') await updateAgentTrigger(prisma, scope, { config: {
      ...config, scheduledMessage: { ...config.scheduledMessage, content: 'Upravená zpráva' },
    } })
    const changed = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: claimed.id } })
    assert.ok(changed.scheduleRevision > claimed.scheduleRevision)
    assert.equal(changed.schedulerClaimId, null)
    const humanAuthorityAdmission = createLocalHumanAuthorityFixture(prisma).humanAuthority
    const target = (row: typeof claimed) => ({ ...row, agent, type: 'interval' as const,
      agentId: agent.id, targetChannelId: channel.id, targetThreadId: thread.id })
    const dedupeKey = `scheduled:${claimed.id}:${claimed.nextRunAt!.toISOString()}:revision:${claimed.scheduleRevision}`
    const payload = { exactScheduledMessage: true, scheduleRevision: claimed.scheduleRevision }
    await queueTriggerRun(prisma, { trigger: target(claimed), payload, dedupeKey,
      schedulerClaimId: claimed.schedulerClaimId!, humanAuthorityAdmission, source: 'scheduler' })
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: claimed.id } }), 0)
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
    const retry = await prisma.agentTriggerDelivery.create({ data: { triggerId: claimed.id, dedupeKey,
      payload, status: 'failed', nextRetryAt: new Date() } })
    await queueTriggerRun(prisma, { trigger: target(changed), payload, dedupeKey, humanAuthorityAdmission,
      source: 'scheduler', retry: { reuseDeliveryId: retry.id, retryCount: 1 } })
    assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: retry.id } })).nextRetryAt, null)
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
    assert.equal((await prisma.agentTrigger.updateMany({ where: { id: claimed.id,
      schedulerClaimId: claimed.schedulerClaimId }, data: { nextRunAt: null } })).count, 0)
    assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: claimed.id } })).nextRunAt,
      changed.nextRunAt, 'the old scheduler cannot overwrite the new cadence')

    if (action === 'pause') await resumeAgentTrigger(prisma, scope)
    const current = await prisma.agentTrigger.update({ where: { id: claimed.id },
      data: { schedulerClaimId: randomUUID(), schedulerClaimedAt: new Date() } })
    await queueTriggerRun(prisma, { trigger: target(current), source: 'scheduler', humanAuthorityAdmission,
      schedulerClaimId: current.schedulerClaimId!, dedupeKey: `new:${current.scheduleRevision}`,
      payload: { exactScheduledMessage: true, scheduleRevision: current.scheduleRevision } })
    const message = await prisma.message.findFirstOrThrow({ where: { threadId: thread.id } })
    assert.equal(message.content, action === 'edit' ? 'Upravená zpráva' : 'Původní zpráva')
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${message.id}` } }), 1)
    assert.equal(await prisma.run.count({ where: { triggerId: claimed.id } }), 0)
  })
}
