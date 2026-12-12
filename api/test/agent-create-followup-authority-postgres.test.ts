import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createAgentRecord, type AgentStoreDeps } from '@nessie/team-admin'
import { registerChannelRoutes } from '../src/routes/channels.js'
import { registerAgentStoreRoutes } from '../src/routes/agent-store.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { sendApiError } from '../src/lib/api.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a newly created private UOA agent opens its home and store details under original authority', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const people = await Promise.all([0, 1].map(async () => {
    const id = randomUUID()
    return prisma.user.create({ data: { id, uoaSub: `uoa-${id}`, email: null, displayName: null } })
  }))
  const owner = people[0]!
  const colleague = people[1]!
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map(person => person.id) } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product workspace' } })
  const teams = await Promise.all([0, 1].map(() => prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })))
  const team = teams[0]!
  const sibling = teams[1]!
  const authority = await createCanonicalUoaAuthorityFixture(prisma, {
    externalOrgId: organization.externalOrgId!,
    teams: teams.map(value => ({ externalTeamId: value.externalTeamId!, name: 'Fixture team' })),
  }, people.map(person => ({ id: person.id, name: 'Fixture person', role: 'member' })))
  t.after(() => authority.close())
  const prepare = async (userId: string, selected = team) => {
    const result = await authority.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: selected.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: authority.identityFor(userId, selected.externalTeamId!) },
    }))
    assert.ok(result.actorContext)
    return result.actorContext
  }
  const original = await prepare(owner.id)
  let actor = original
  const agent = await prisma.$transaction(tx => createAgentRecord(tx, {
    name: 'New private agent', role: 'assistant', visibility: 'private', organizationId: organization.id,
    teamId: team.id, ownerUserId: owner.id, sourceActor: original,
  }))
  assert.ok(agent.homeChannelId)
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const deps = { prisma, requireActorContext: () => actor,
    requireOrgAdmin: (_actor, reply) => {
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
  } as RouteDeps
  registerChannelRoutes(app, deps)
  // These reads do not touch files, providers or models. The agent has no document home yet.
  registerAgentStoreRoutes(app, deps, { canReadAgentDocumentsHome: async () => true } as AgentStoreDeps)
  const conversation = () => app.inject({ method: 'POST', url: '/api/v1/messaging/channels/conversations',
    payload: { agentIds: [agent.id], userIds: [] } })
  const publication = () => app.inject({ method: 'GET', url: `/api/v1/agents/${agent.id}/store` })
  const publishable = () => app.inject({ method: 'GET', url: '/api/v1/agents/agent-store/publishable-agents' })
  const count = () => prisma.channel.count({ where: { organizationId: organization.id } })
  const before = await count()
  for (let retry = 0; retry < 2; retry++) {
    const response = await conversation()
    assert.equal(response.statusCode, 201, response.body)
    assert.equal(response.json().data.id, agent.homeChannelId)
    assert.ok(response.json().data.defaultThreadId)
  }
  const store = await publication()
  assert.equal(store.statusCode, 200, store.body)
  assert.equal(store.json().data.publishable, true)
  assert.equal(store.json().data.origin, null)
  const offered = await publishable()
  assert.equal(offered.statusCode, 200, offered.body)
  assert.deepEqual(offered.json().data.agents.map((row: { agentId: string }) => row.agentId), [agent.id])
  assert.equal(await count(), before, 'opening the new agent reuses its existing home')

  const denied = async () => {
    assert.equal((await conversation()).statusCode, 403)
    assert.equal((await publication()).statusCode, 404)
    const available = await publishable()
    assert.equal(available.statusCode, 200, available.body)
    assert.deepEqual(available.json().data.agents, [])
    assert.equal(await count(), before, 'refused follow-up requests create no channels')
  }
  actor = await prepare(owner.id, sibling)
  await denied()
  actor = await prepare(colleague.id)
  await denied()
  actor = JSON.parse(JSON.stringify(original))
  await denied()
  actor = original
  await prisma.uoaAssuranceCredential.update({
    where: { id: authority.identityFor(owner.id, team.externalTeamId!).assuranceCredentialId },
    data: { revokedAt: new Date() },
  })
  await denied()
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: { in: teams.map(value => value.id) } } }), 0)
})
