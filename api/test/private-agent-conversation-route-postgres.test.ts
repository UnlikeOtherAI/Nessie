import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'
import { createAgentRecord } from '@nessie/team-admin'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { sendApiError } from '../src/lib/api.js'
import { registerChannelRoutes } from '../src/routes/channels.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * `POST /api/channels/conversations` naming a private agent, through the real
 * route against real rows.
 *
 * What only the route can show is its order: the private-agent arm runs before
 * `requireOrgAdmin`, so a plain member who owns one reaches its home, while the
 * gate and the ordinary path still refuse everybody else — and a refusal
 * writes nothing. The service tests pass whatever order the route calls them
 * in. `requireOrgAdmin` is restated in its three lines (owner or admin role),
 * as the other route harnesses do. Cleanup is scoped to this test's own seeded
 * organisation: no global delete and no global count assertion.
 */

type Seed = {
  agentId: string
  homeChannelId: string
  organizationId: string
  ownerUserId: string
  orgOwnerUserId: string
  otherMemberUserId: string
  prisma: PrismaClient
  teamId: string
}

const seed = async (label: string): Promise<Seed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerUserId = randomUUID()
  const otherMemberUserId = randomUUID()
  const orgOwnerUserId = randomUUID()

  await prisma.organization.create({ data: { id: organizationId, name: `${label}-${organizationId}` } })
  await prisma.user.createMany({
    data: [ownerUserId, otherMemberUserId, orgOwnerUserId].map((id) => ({
      displayName: id === orgOwnerUserId ? 'Org owner' : 'Member',
      email: `${id}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'member', userId: ownerUserId },
      { organizationId, role: 'member', userId: otherMemberUserId },
      { organizationId, role: 'owner', userId: orgOwnerUserId },
    ],
  })
  await seedLocalOrganizationPrincipals(prisma, organizationId, [ownerUserId, otherMemberUserId, orgOwnerUserId])
  const project = await prisma.project.create({ data: { name: `${label} project`, organizationId } })
  const team = await prisma.team.create({ data: { name: `${label} team`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ownerUserId, otherMemberUserId, orgOwnerUserId].map(userId => ({
    teamId: team.id, userId, role: 'member' as const,
  })) })
  const agent = await createAgentRecord(prisma, {
    name: 'Pirate',
    organizationId,
    ownerUserId,
    role: 'video librarian',
    teamId: team.id,
    visibility: 'private',
  })
  assert.ok(agent.homeChannelId)

  return {
    agentId: agent.id,
    homeChannelId: agent.homeChannelId,
    organizationId,
    orgOwnerUserId,
    otherMemberUserId,
    ownerUserId,
    prisma,
    teamId: team.id,
  }
}

const teardown = async (context: Seed): Promise<void> => {
  const { organizationId, prisma } = context
  await prisma.agent.deleteMany({ where: { organizationId } })
  await prisma.channel.deleteMany({ where: { organizationId } })
  await prisma.team.deleteMany({ where: { project: { organizationId } } })
  await prisma.project.deleteMany({ where: { organizationId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId } })
  await prisma.organizationPrincipal.deleteMany({ where: { organizationId } })
  await prisma.user.deleteMany({
    where: {
      id: { in: [context.ownerUserId, context.otherMemberUserId, context.orgOwnerUserId] },
    },
  })
  await prisma.organization.deleteMany({ where: { id: organizationId } })
  await prisma.$disconnect()
}

const buildApp = (context: Seed) => {
  const actorFor = (userId: string): AuthorizedActionContext => ({
    actionContext: { requestId: `req-private-agent-${userId}`, teamId: parseTeamId(context.teamId) },
    actor: {
      actorId: userId,
      actorType: 'user',
      roles: [userId === context.orgOwnerUserId ? 'owner' : 'member'],
    },
    tenant: {
      organizationId: parseOrganizationId(context.organizationId),
      teamId: parseTeamId(context.teamId),
    },
  })
  const app = Fastify({ logger: false })
  registerChannelRoutes(app, {
    prisma: context.prisma,
    requireActorContext: (request: FastifyRequest) => actorFor(String(request.headers['x-test-user'])),
    requireOrgAdmin: (actorContext: AuthorizedActionContext, reply: FastifyReply) => {
      const roles = actorContext.actor.roles ?? []
      if (roles.includes('owner') || roles.includes('admin')) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } as unknown as Parameters<typeof registerChannelRoutes>[1])
  return app
}

const start = (
  app: ReturnType<typeof buildApp>,
  userId: string,
  body: { agentIds: string[]; userIds: string[] },
) =>
  app.inject({
    headers: { 'x-test-user': userId },
    method: 'POST',
    payload: body,
    url: '/api/channels/conversations',
  })

const channelCount = (context: Seed): Promise<number> =>
  context.prisma.channel.count({ where: { organizationId: context.organizationId } })

dbTest('a plain member starts their own private agent from New message, in its home', async () => {
  const context = await seed('private-agent-route-owner')
  const app = buildApp(context)
  try {
    const before = await channelCount(context)
    const response = await start(app, context.ownerUserId, { agentIds: [context.agentId], userIds: [] })

    assert.equal(response.statusCode, 201, response.body)
    assert.equal(response.json().data.id, context.homeChannelId)
    assert.equal(await channelCount(context), before, 'no second room is created')
  } finally {
    await app.close()
    await teardown(context)
  }
})

dbTest('anybody else is refused by the gate or the ordinary path, and nothing is written', async () => {
  const context = await seed('private-agent-route-stranger')
  const app = buildApp(context)
  try {
    const before = await channelCount(context)
    const body = { agentIds: [context.agentId], userIds: [] }

    const member = await start(app, context.otherMemberUserId, body)
    assert.equal(member.statusCode, 403)
    assert.equal(member.json().error.code, 'FORBIDDEN')

    // An organisation owner passes the gate and meets the ordinary path, which
    // binds team-visible agents only — the answer an unknown agent gets.
    const orgOwner = await start(app, context.orgOwnerUserId, body)
    assert.equal(orgOwner.statusCode, 403)
    assert.equal(orgOwner.json().error.code, 'INVALID_CONVERSATION_RECIPIENTS')

    const owner = await start(app, context.ownerUserId, {
      agentIds: [context.agentId],
      userIds: [context.otherMemberUserId],
    })
    assert.equal(owner.statusCode, 400)
    assert.equal(owner.json().error.code, 'SYSTEM_AGENT_CONVERSATION_EXCLUSIVE')

    assert.equal(await channelCount(context), before, 'no refusal leaves a room behind')
  } finally {
    await app.close()
    await teardown(context)
  }
})

dbTest('a home deleted with its project is refused rather than returned', async () => {
  const context = await seed('private-agent-route-deleted-home')
  const app = buildApp(context)
  try {
    // What deleting the home's project does to every room in it.
    const now = new Date()
    await context.prisma.channel.update({
      where: { id: context.homeChannelId },
      data: { archivedAt: now, deletedAt: now },
    })
    const before = await channelCount(context)

    const response = await start(app, context.ownerUserId, { agentIds: [context.agentId], userIds: [] })

    // Before, this answered 201 with the dead room and the first send then
    // failed on its missing thread: "Could not start chat." again.
    assert.notEqual(response.statusCode, 201)
    assert.equal(response.statusCode, 403)
    assert.equal(await channelCount(context), before)
  } finally {
    await app.close()
    await teardown(context)
  }
})
