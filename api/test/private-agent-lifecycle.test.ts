import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createAgentRecord } from '@nessie/team-admin'

import { countPausedPrivateAgents } from '../src/services/private-agent-lifecycle.js'
import { setOrganizationMemberDeactivated } from '../src/services/local-organization-membership.js'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('owner deactivation pauses only private-agent triggers exactly once', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerUserId = randomUUID()
  const actorUserId = randomUUID()

  try {
    await prisma.organization.create({
      data: { id: organizationId, name: `private-lifecycle-${organizationId}` },
    })
    await prisma.user.createMany({
      data: [
        { id: ownerUserId, email: `${ownerUserId}@test.local`, displayName: 'Agent owner' },
        { id: actorUserId, email: `${actorUserId}@test.local`, displayName: 'Org owner' },
      ],
    })
    await prisma.organizationMember.createMany({
      data: [
        { organizationId, userId: ownerUserId, role: 'member' },
        { organizationId, userId: actorUserId, role: 'owner' },
      ],
    })
    await seedLocalOrganizationPrincipals(prisma, organizationId, [ownerUserId, actorUserId])
    const project = await prisma.project.create({
      data: { name: 'Lifecycle project', organizationId },
    })
    const team = await prisma.team.create({
      data: { name: 'Lifecycle team', projectId: project.id },
    })
    const teamChannel = await prisma.channel.create({
      data: {
        label: 'Team delivery',
        organizationId,
        projectId: project.id,
        slug: `team-delivery-${organizationId}`,
        teamId: team.id,
      },
    })
    const teamThread = await prisma.thread.create({
      data: { channelId: teamChannel.id },
    })
    const privateAgent = await createAgentRecord(prisma, {
      name: 'Private lifecycle agent',
      organizationId,
      ownerUserId,
      role: 'assistant',
      teamId: team.id,
      visibility: 'private',
    })
    const teamAgent = await createAgentRecord(prisma, {
      name: 'Team lifecycle agent',
      organizationId,
      ownerUserId,
      role: 'assistant',
      teamId: team.id,
    })
    assert.ok(privateAgent.homeChannelId)
    const privateThread = await prisma.thread.findFirstOrThrow({
      where: { channelId: privateAgent.homeChannelId },
      select: { id: true },
    })
    const [privateTrigger, teamTrigger] = await Promise.all([
      prisma.agentTrigger.create({
        data: {
          agentId: privateAgent.id,
          config: { interval_minutes: 15 },
          targetChannelId: privateAgent.homeChannelId,
          targetThreadId: privateThread.id,
          type: 'interval',
        },
      }),
      prisma.agentTrigger.create({
        data: {
          agentId: teamAgent.id,
          config: { interval_minutes: 15 },
          targetChannelId: teamChannel.id,
          targetThreadId: teamThread.id,
          type: 'interval',
        },
      }),
    ])

    const task = await prisma.task.create({ data: { organizationId, projectId: project.id,
      title: 'Private work', purpose: 'Lifecycle fixture', assigneeAgentId: privateAgent.id } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId: project.id,
      agentId: privateAgent.id, triggerId: privateTrigger.id, taskId: task.id,
      threadId: privateThread.id, status: 'active' } })
    const run = await prisma.run.create({ data: { agentId: privateAgent.id, threadId: privateThread.id,
      ticketWorkId: work.id, triggerId: privateTrigger.id, status: 'waiting_approval' } })
    const reminder = await prisma.agentReminder.create({ data: { agentId: privateAgent.id,
      threadId: privateThread.id, workId: work.id, dueAt: new Date(Date.now() + 60_000), note: 'Check privately' } })

    const input = {
      actorUserId,
      deactivated: true,
      organizationId,
      requestId: `deactivate-${organizationId}`,
      userId: ownerUserId,
    }
    await setOrganizationMemberDeactivated(prisma, input)
    await setOrganizationMemberDeactivated(prisma, input)

    assert.equal(
      await countPausedPrivateAgents(prisma, organizationId),
      1,
      'the owner-only Members signal reports only the paused private agent count',
    )

    const [pausedPrivate, untouchedTeam] = await Promise.all([
      prisma.agentTrigger.findUniqueOrThrow({ where: { id: privateTrigger.id } }),
      prisma.agentTrigger.findUniqueOrThrow({ where: { id: teamTrigger.id } }),
    ])
    assert.equal(pausedPrivate.enabled, false)
    assert.equal(pausedPrivate.status, 'paused')
    assert.equal(pausedPrivate.healthReason, 'private_agent_owner_deactivated')
    assert.equal(pausedPrivate.healthRevision, 1)
    assert.equal(pausedPrivate.nextRunAt, null)
    const endedWork = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.equal(endedWork.status, 'cancelled')
    assert.ok(endedWork.endedAt)
    assert.ok((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).cancelRequestedAt)
    assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, 'cancelled')
    assert.equal(untouchedTeam.enabled, true)
    assert.equal(untouchedTeam.status, 'active')
    assert.equal(untouchedTeam.healthRevision, 0)

    assert.equal(await prisma.auditLog.count({
      where: {
        action: 'agent.private.paused_owner_deactivated',
        organizationId,
        resourceId: ownerUserId,
      },
    }), 1)
    assert.equal(await prisma.userAlert.count({ where: { organizationId } }), 0)

    await setOrganizationMemberDeactivated(prisma, { ...input, deactivated: false })
    assert.equal(await countPausedPrivateAgents(prisma, organizationId), 1,
      'reactivating an owner does not resume the private agent')
    const afterReactivation = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: privateTrigger.id },
    })
    assert.equal(afterReactivation.enabled, false)
    assert.equal(afterReactivation.status, 'paused')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, actorUserId] } } })
    await prisma.$disconnect()
  }
})
