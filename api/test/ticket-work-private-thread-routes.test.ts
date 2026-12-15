import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { findInvestigationSource } from '@nessie/team-admin'

import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { registerTicketWorkRoutes } from '../src/routes/ticket-work.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('private ended-work metadata requires both historical and current ticket project access', async () => {
  const saved = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const s = await seedTicketPublication()
  const outsider = await s.prisma.user.create({ data: { displayName: 'Visitor', email: `${randomUUID()}@example.test` } })
  await s.prisma.organizationMember.create({ data: { organizationId: s.org.id, userId: outsider.id } })
  let userId = s.user.id
  const app = Fastify({ logger: false })
  registerTicketWorkRoutes(app, {
    prisma: s.prisma,
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      actionContext: { requestId: randomUUID() },
      tenant: { organizationId: s.org.id, teamId: s.team.id },
    }),
    requireUserActor: () => true,
  } as never)
  const read = () => app.inject({ method: 'GET', url: `/api/v1/tasks/threads/${s.thread.id}/ticket-work` })
  try {
    const card = await s.prisma.message.create({ data: {
      threadId: s.thread.id, role: 'assistant', agentId: s.agent.id, content: 'Tickets',
      metadata: { taskListPresentation: { schemaVersion: 1, taskIds: [s.task.id] } },
      basisScopes: { create: { scopeType: 'project', scopeId: s.project.id, organizationId: s.org.id } },
    } })
    const source = { messageId: card.id, threadId: s.thread.id, channelId: s.channel.id,
      organizationId: s.org.id, teamId: s.team.id }
    const work = { agentId: s.agent.id, projectId: s.project.id, ownerUserId: s.user.id }
    assert.equal(await findInvestigationSource(s.prisma, source), null)
    assert.equal((await findInvestigationSource(s.prisma, { ...source, work }))?.id, card.id)
    assert.equal(await findInvestigationSource(s.prisma, {
      ...source, work: { ...work, ownerUserId: outsider.id },
    }), null)
    assert.equal(await findInvestigationSource(s.prisma, {
      ...source, work: { ...work, projectId: randomUUID() },
    }), null)
    await s.prisma.agentTicketWork.update({ where: { id: s.work.id }, data: {
      status: 'done', endedAt: new Date(), endedReason: 'left_flow', stateReason: 'left_flow',
    } })
    await s.prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { enabled: false, status: 'paused' } })
    const positive = await read()
    assert.equal(positive.statusCode, 200)
    assert.equal(positive.json().data.taskTitle, 'KM-1 Login fails')
    assert.equal(positive.json().data.messageOutcome, 'work_ended')

    await s.prisma.projectMember.deleteMany({ where: { projectId: s.project.id, userId } })
    assert.equal((await read()).statusCode, 404, 'private home membership does not preserve revoked ticket scope')
    await s.prisma.projectMember.create({ data: { projectId: s.project.id, userId } })
    const destination = await s.prisma.project.create({ data: {
      organizationId: s.org.id, teamId: s.team.id, name: 'Restricted destination',
    } })
    await s.prisma.task.update({ where: { id: s.task.id }, data: { projectId: destination.id, title: 'Secret renamed ticket' } })
    const moved = await read()
    assert.equal(moved.statusCode, 404)
    assert.equal(moved.body.includes('Secret renamed ticket'), false)
    await s.prisma.projectMember.create({ data: { projectId: destination.id, userId } })
    assert.equal((await read()).statusCode, 200, 'authorized ended history remains readable after a move')
    await s.prisma.projectMember.deleteMany({ where: { projectId: s.project.id, userId } })
    assert.equal((await read()).statusCode, 404, 'current scope cannot replace historical work scope')
    await s.prisma.projectMember.create({ data: { projectId: s.project.id, userId } })
    await s.prisma.organization.update({ where: { id: s.org.id }, data: { externalOrgId: randomUUID() } })
    assert.equal((await read()).statusCode, 404, 'hosted authority cannot fall back to local memberships without request proof')
    await s.prisma.organization.update({ where: { id: s.org.id }, data: { externalOrgId: null } })
    userId = outsider.id
    assert.equal((await read()).statusCode, 404, 'non-owner cannot read private history')
  } finally {
    await app.close()
    await s.cleanup()
    const { PrismaClient } = await import('@prisma/client')
    const cleanup = new PrismaClient()
    try { await cleanup.user.delete({ where: { id: outsider.id } }) } finally { await cleanup.$disconnect() }
    if (saved.domain === undefined) delete process.env.UOA_DOMAIN
    else process.env.UOA_DOMAIN = saved.domain
    if (saved.config === undefined) delete process.env.UOA_CONFIG_URL
    else process.env.UOA_CONFIG_URL = saved.config
  }
})
