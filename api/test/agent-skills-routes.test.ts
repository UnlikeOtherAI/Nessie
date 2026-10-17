import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerAgentSkillRoutes } from '../src/routes/agent-skills.js'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('agent Skills routes enforce selected-team reads, live edit authority and strict optimistic policy writes', async () => {
  const prisma = new PrismaClient(), app = Fastify(), organizationId = randomUUID(), projectId = randomUUID()
  const userId = randomUUID(), teamId = randomUUID(), otherTeamId = randomUUID()
  const agentId = randomUUID(), foreignId = randomUUID(), systemId = randomUUID()
  const actor = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] }, tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  registerAgentSkillRoutes(app, { prisma, requireActorContext: () => actor })
  try {
    await prisma.user.create({ data: { id: userId, email: `${userId}@agent-skills.test`, displayName: 'Fixture' } })
    await prisma.organization.create({ data: { id: organizationId, name: 'Skills routes' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    await seedLocalOrganizationPrincipals(prisma, organizationId, [userId])
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Project' } })
    await prisma.team.createMany({ data: [teamId, otherTeamId].map(id => ({ id, projectId, name: id })) })
    await prisma.agent.createMany({ data: [{ id: agentId, teamId, systemManaged: false },
      { id: foreignId, teamId: otherTeamId, systemManaged: false }, { id: systemId, teamId, systemManaged: true }]
      .map(row => ({ ...row, organizationId, name: 'Agent', ownerUserId: row.systemManaged ? null : userId })) })
    const url = `/api/agents/${agentId}/skills`
    const read = await app.inject({ url }); assert.equal(read.statusCode, 200, read.body)
    assert.equal(read.json().data.canEdit, true); assert.equal(read.json().data.mode, 'all_published')
    const payload = { mode: 'selected_only', revision: 0, selections: [] }
    const saved = await app.inject({ method: 'PUT', url, payload }); assert.equal(saved.statusCode, 200, saved.body)
    assert.equal(saved.json().data.mode, 'selected_only')
    assert.equal((await app.inject({ method: 'PUT', url, payload })).statusCode, 409)
    assert.equal((await app.inject({ method: 'PUT', url, payload: { ...payload, checked: true } })).statusCode, 400)
    for (const suffix of ['', '/catalogue', '/categories', `/catalogue/${randomUUID()}`]) {
      assert.equal((await app.inject({ url: `/api/agents/${foreignId}/skills${suffix}` })).statusCode, 404)
    }
    assert.equal((await app.inject({ method: 'PUT', url: `/api/agents/${foreignId}/skills`, payload })).statusCode, 404)
    const builtIn = await app.inject({ url: `/api/agents/${systemId}/skills` })
    assert.equal(builtIn.statusCode, 200, builtIn.body); assert.equal(builtIn.json().data.canEdit, false)
    assert.equal((await app.inject({ method: 'PUT', url: `/api/agents/${systemId}/skills`, payload })).statusCode, 403)
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } },
      data: { deactivatedAt: new Date() } })
    assert.equal((await app.inject({ url })).statusCode, 404)
    assert.equal((await app.inject({ url: `/api/agents/${systemId}/skills` })).statusCode, 404)
  } finally {
    await prisma.agent.deleteMany({ where: { id: { in: [agentId, foreignId, systemId] } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } }); await app.close(); await prisma.$disconnect()
  }
})
