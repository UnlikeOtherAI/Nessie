import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { WorkflowInstallationRecordSchema, PaginationMetaSchema, parseOrganizationId, parseTeamId,
  type AuthorizedActionContext } from '@nessie/schemas'
import { canActorReadWorkflowInstallation } from '@nessie/team-admin'
import { registerWorkflowInstallationRoutes } from '../src/routes/workflows/installations.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('137 channel automations page with canonical names, stable ties and live selected-team entitlement', async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const app = Fastify()
  const organizationId = randomUUID(), userId = randomUUID(), projectId = randomUUID()
  const otherProjectId = randomUUID()
  const teamId = randomUUID(), otherTeamId = randomUUID(), channelId = randomUUID(), otherChannelId = randomUUID()
  const hiddenChannelId = randomUUID()
  const ids = Array.from({ length: 137 }, () => randomUUID()).sort().reverse()
  const templates = ids.map(() => randomUUID())
  const createdAt = new Date('2026-10-16T10:00:00Z')
  const queries: Array<{ query: string; params: string }> = []
  prisma.$on('query', event => queries.push({ query: event.query, params: event.params }))
  let actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    actionContext: { requestId: randomUUID(), purpose: 'pagination-proof' },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
  }
  registerWorkflowInstallationRoutes(app, { prisma, requireActorContext: () => actor,
    isWorkflowInstallationAccessibleToActor: (context, id) => canActorReadWorkflowInstallation(prisma, context, id) })
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Pagination fixture' } })
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'Local reader' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await prisma.project.createMany({ data: [projectId, otherProjectId].map(id => ({
      id, organizationId, name: 'Pagination fixture',
    })) })
    await prisma.team.createMany({ data: [{ id: teamId, projectId }, { id: otherTeamId, projectId: otherProjectId }]
      .map(row => ({ ...row, name: row.id })) })
    await prisma.project.update({ where: { id: projectId }, data: { teamId } })
    await prisma.project.update({ where: { id: otherProjectId }, data: { teamId: otherTeamId } })
    await prisma.channel.createMany({ data: [
      { id: channelId, teamId, projectId }, { id: otherChannelId, teamId: otherTeamId, projectId: otherProjectId },
      { id: hiddenChannelId, teamId, projectId },
    ].map(row => ({ ...row, organizationId, slug: row.id, label: row.id, visibility: 'protected' as const })) })
    await prisma.channelMember.create({ data: { channelId, userId } })
    await prisma.workflowTemplate.createMany({ data: templates.map((id, index) => ({ id, organizationId,
      name: `Automation ${index + 1}`, graphJson: { secretGraph: 'x'.repeat(1000) },
      bindingSchema: {}, createdByActorId: userId, createdByActorType: 'user', createdAt })) })
    await prisma.workflowInstallation.createMany({ data: [
      ...ids.map((id, index) => ({ id, workflowTemplateId: templates[index]!, channelId, teamId })),
      { id: randomUUID(), workflowTemplateId: templates[0]!, channelId: otherChannelId, teamId: otherTeamId },
      { id: randomUUID(), workflowTemplateId: templates[0]!, channelId: hiddenChannelId, teamId },
    ].map(row => ({ ...row, organizationId, workflowTemplateVersion: 1, status: 'active' as const, active: true,
      createdByActorId: userId, createdByActorType: 'user', createdAt })) })
    const read = async (params: Record<string, string> = {}) => {
      const response = await app.inject({ method: 'GET', url: '/api/workflow-installations?' +
        new URLSearchParams({ channelId, limit: '25', ...params }) })
      assert.equal(response.statusCode, 200, response.body)
      assert.ok(!response.body.includes('secretGraph'))
      const body = response.json()
      return { data: WorkflowInstallationRecordSchema.array().parse(body.data), meta: PaginationMetaSchema.parse(body.meta) }
    }
    queries.length = 0
    const first = await read()
    assert.equal(first.meta.total, 137)
    assert.deepEqual(first.data.map(row => row.id), ids.slice(0, 25))
    assert.deepEqual(first.data.map(row => row.workflowTemplateName), ids.slice(0, 25).map((_, index) => `Automation ${index + 1}`))
    const selected = queries.filter(row => row.query.includes('workflow_installations') && row.query.includes('LIMIT'))
    assert.equal(selected.length, 1, 'one bounded installation read; names come from its selected relation')
    assert.ok(JSON.parse(selected[0]!.params).includes(26), 'database take is the selected limit plus one')
    queries.length = 0
    const filtered = await read({ workflowTemplateId: templates[136]!, limit: '100' })
    assert.deepEqual(filtered.data.map(row => row.id), [ids[136]], 'saved-template lookup applies before the page')
    const filteredSelect = queries.filter(row => row.query.includes('workflow_installations') && row.query.includes('LIMIT'))
    assert.equal(filteredSelect.length, 1)
    assert.ok(JSON.parse(filteredSelect[0]!.params).includes(101), 'Designer lookup retains the existing 100-row cap')
    assert.ok(JSON.parse(filteredSelect[0]!.params).includes(templates[136]), 'template predicate reaches SQL')
    const reached = [...first.data.map(row => row.id)]
    let next = first.meta.nextCursor
    while (next) {
      const page = await read({ cursor: next })
      reached.push(...page.data.map(row => row.id))
      next = page.meta.nextCursor
    }
    assert.deepEqual(reached, ids)
    const second = await read({ cursor: first.meta.nextCursor! })
    const previous = await read({ cursor: second.meta.prevCursor!, direction: 'backward' })
    assert.deepEqual(previous.data.map(row => row.id), first.data.map(row => row.id))
    await prisma.workflowTemplate.update({ where: { id: templates[0] }, data: { name: 'Renamed live' } })
    assert.equal((await read()).data[0]?.workflowTemplateName, 'Renamed live')
    await prisma.workflowInstallation.delete({ where: { id: ids[24] } })
    assert.deepEqual((await read({ cursor: first.meta.nextCursor! })).data.map(row => row.id), ids.slice(25, 50),
      'a deleted boundary does not restart or shift the keyset')
    assert.deepEqual((await read({ channelId: hiddenChannelId })).data, [], 'private channel remains absent for a member')
    actor = { ...actor, actor: { ...actor.actor, roles: ['admin'] } }
    assert.deepEqual((await read({ channelId: otherChannelId })).data, [], 'admin does not cross the selected team')
    await prisma.workflowTemplate.delete({ where: { id: templates[0] } })
    assert.ok(!(await read()).data.some(row => row.workflowTemplateId === templates[0]), 'deleted templates leave no copied label')
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
