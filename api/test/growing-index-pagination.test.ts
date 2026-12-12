import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listAgentsForUser, listAgentsPage, listProjectDirectoryPage } from '@nessie/team-admin'
import { listExecutorIndex, listVisibleExecutors } from '@nessie/executor-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listOrganizationTriggers, listTriggerIndex } from '../src/services/trigger-index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('growing indexes bound their rows and keep complete catalogues and existing entitlement predicates', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const foreignUserId = randomUUID()
  const teamId = randomUUID()
  const foreignTeamId = randomUUID()
  const createdAt = new Date('2026-10-02T12:00:00Z')
  try {
    await prisma.organization.create({ data: { id: organizationId, name: organizationId } })
    await prisma.user.createMany({ data: [userId, foreignUserId].map((id) => ({
      id, displayName: id, email: `${id}@example.test`,
    })) })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const anchor = await prisma.project.create({ data: { name: 'Anchor', organizationId } })
    const foreign = await prisma.project.create({ data: { name: 'Foreign', organizationId } })
    await prisma.team.createMany({ data: [
      { id: teamId, name: 'Selected', projectId: anchor.id },
      { id: foreignTeamId, name: 'Foreign', projectId: foreign.id },
    ] })
    await prisma.teamMember.create({ data: { teamId, userId, role: 'owner' } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId } })
    await prisma.project.update({ where: { id: foreign.id }, data: { teamId: foreignTeamId } })
    const projectIds = Array.from({ length: 23 }, () => randomUUID()).sort().reverse()
    await prisma.project.createMany({ data: projectIds.map((id) => ({
      id, organizationId, teamId, name: id, createdAt,
    })) })
    for (const isOrganizationAdmin of [false, true]) {
      const viewer = { organizationId, userId, teamId, isOrganizationAdmin }
      const page = await listProjectDirectoryPage(prisma, viewer, { limit: 10 })
      assert.equal(page.meta.total, 24)
      assert.equal(page.data.length, 10)
      assert.ok(!page.data.some((entry) => entry.id === foreign.id))
      const second = await listProjectDirectoryPage(prisma, viewer, { limit: 10, cursor: page.meta.nextCursor! })
      assert.ok(!second.data.some((entry) => page.data.some((first) => first.id === entry.id)))
    }
    const ids = Array.from({ length: 23 }, () => randomUUID()).sort().reverse()
    await prisma.agent.createMany({ data: ids.map((id) => ({
      id, organizationId, teamId, name: id, visibility: 'team' as const, createdAt,
    })) })
    const foreignAgent = await prisma.agent.create({ data: {
      organizationId, teamId: foreignTeamId, name: 'Foreign team agent', visibility: 'team',
    } })
    const agentScope = { organizationId, userId, teamId, includeUnbound: true, includeSystemManaged: true }
    const agents = await listAgentsPage(prisma, agentScope, 'shared', { limit: 10 })
    assert.equal(agents.meta.total, 23)
    assert.deepEqual(agents.data.map((agent) => agent.id), ids.slice(0, 10))
    assert.equal((await listAgentsForUser(prisma, userId, organizationId, teamId, true)).length, 23)
    const channels = await Promise.all([anchor, foreign].map((project) => prisma.channel.create({
      data: { organizationId, projectId: project.id, teamId: project.id === anchor.id ? teamId : foreignTeamId,
        label: project.name, slug: project.name.toLowerCase() },
    })))
    await prisma.agentTrigger.createMany({ data: [
      ...ids.map((id) => ({ id, agentId: ids[0], name: id, type: 'manual' as const,
        targetChannelId: channels[0]!.id, createdAt })),
      { agentId: ids[0], name: 'Other team', type: 'manual', targetChannelId: channels[1]!.id, createdAt },
    ] })
    await prisma.agentTrigger.create({ data: { agentId: foreignAgent.id, type: 'manual', name: 'Foreign agent trigger' } })
    const triggerViewer = { organizationId, userId, teamId }
    const triggers = await listTriggerIndex(prisma, triggerViewer, { limit: 10, status: 'active' })
    assert.equal(triggers.meta.total, 24)
    assert.equal(triggers.data.length, 10)
    assert.equal((await listOrganizationTriggers(prisma, organizationId, userId, teamId)).length, 24)
    const template = await prisma.workflowTemplate.create({ data: {
      organizationId, name: 'Template', createdByActorType: 'user', createdByActorId: userId,
    } })
    const installation = await prisma.workflowInstallation.create({ data: {
      organizationId, workflowTemplateId: template.id, workflowTemplateVersion: 1,
      teamId: foreignTeamId, channelId: channels[1]!.id,
      createdByActorType: 'user', createdByActorId: userId,
    } })
    await prisma.agentTrigger.create({ data: { workflowInstallationId: installation.id, type: 'manual', name: 'Foreign workflow' } })
    // Another team's workflow, in its own room, is that team's: never listed here.
    assert.equal((await listTriggerIndex(prisma, triggerViewer, { limit: 10 })).meta.total, 24)
    const memberPage = await listTriggerIndex(prisma, { ...triggerViewer, userId: foreignUserId }, { limit: 10 })
    assert.equal(memberPage.meta.total, 24)
    await prisma.executor.createMany({ data: ids.map((id, index) => ({
      id, organizationId, pairingOwnerUserId: index < 12 ? userId : foreignUserId,
      scopeKind: 'organization' as const, pairingTeamId: teamId, label: id, createdAt,
    })) })
    const actor = {
      actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId },
      actionContext: { requestId: 'growing-index-pagination' },
    } as unknown as AuthorizedActionContext
    const computers = await listExecutorIndex(prisma, actor, { limit: 10, ownership: 'mine' })
    assert.equal(computers.meta.total, 12)
    assert.deepEqual(computers.data.map((computer) => computer.id), ids.slice(0, 10))
    assert.equal((await listVisibleExecutors(prisma, actor)).length, 23)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, foreignUserId] } } })
    await prisma.$disconnect()
  }
})
