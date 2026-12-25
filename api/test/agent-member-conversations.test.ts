import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { createAgentRecord, mapAgentRecord } from '@nessie/team-admin'

import { registerAgentMemberConversationRoutes } from '../src/routes/agent-member-conversations.js'

// docs/standards/agent-member-conversations.md: an admin opens a shared agent
// to the people of its team, and nobody else can.
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('only an admin opens a shared team agent to the team’s people', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const adminId = randomUUID()
  const memberId = randomUUID()

  await prisma.organization.create({ data: { id: organizationId, name: `member-conversations-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Admin', email: `${adminId}@test.local`, id: adminId },
      { displayName: 'Member', email: `${memberId}@test.local`, id: memberId },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'admin', userId: adminId },
      { organizationId, role: 'member', userId: memberId },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'Team project', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other project', organizationId } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  await prisma.teamMember.createMany({
    data: [
      { role: 'admin', teamId: team.id, userId: adminId },
      { role: 'member', teamId: team.id, userId: memberId },
      { role: 'admin', teamId: otherTeam.id, userId: adminId },
    ],
  })
  const shared = await createAgentRecord(prisma, {
    name: 'Shared', organizationId, ownerUserId: adminId, role: 'tutor', teamId: team.id, visibility: 'team',
  })
  const own = await createAgentRecord(prisma, {
    name: 'Own', organizationId, ownerUserId: adminId, role: 'notes', teamId: team.id, visibility: 'private',
  })

  const app = Fastify({ logger: false })
  t.after(async () => {
    await app.close()
    await prisma.auditLog.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.channel.deleteMany({ where: { organizationId } })
    await prisma.team.deleteMany({ where: { project: { organizationId } } })
    await prisma.project.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [adminId, memberId] } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  })

  registerAgentMemberConversationRoutes(app, {
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: (request: FastifyRequest): AuthorizedActionContext => {
      const userId = String(request.headers['x-test-user'])
      const teamId = String(request.headers['x-test-team'] ?? team.id)
      return {
        actionContext: { requestId: `req-member-conversations-${userId}`, teamId: parseTeamId(teamId) },
        actor: { actorId: userId, actorType: 'user', roles: [userId === adminId ? 'admin' : 'member'] },
        tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
      }
    },
  } as unknown as Parameters<typeof registerAgentMemberConversationRoutes>[1])

  const put = (agentId: string, userId: string, allowed: unknown, teamId = team.id) => app.inject({
    headers: { 'x-test-team': teamId, 'x-test-user': userId },
    method: 'PUT',
    payload: { allowed },
    url: `/api/v1/agents/${agentId}/member-conversations`,
  })
  const stored = async () =>
    (await prisma.agent.findUniqueOrThrow({ select: { memberConversations: true }, where: { id: shared.id } }))
      .memberConversations

  assert.equal(shared.memberConversations, undefined, 'a new shared agent starts closed')

  // The agent works in no room the member can see, so for them it is not there.
  const unseen = await put(shared.id, memberId, true)
  assert.equal(unseen.statusCode, 404, unseen.body)
  assert.equal(await stored(), false)

  const opened = await put(shared.id, adminId, true)
  assert.equal(opened.statusCode, 200, opened.body)
  assert.deepEqual(opened.json().data, { agentId: shared.id, allowed: true })
  assert.equal(await stored(), true)
  assert.equal(await prisma.auditLog.count({
    where: { action: 'agent.member_conversations.updated', organizationId, resourceId: shared.id },
  }), 1)

  // The same answer again writes nothing.
  assert.equal((await put(shared.id, adminId, true)).statusCode, 200)
  assert.equal(await prisma.auditLog.count({
    where: { action: 'agent.member_conversations.updated', organizationId, resourceId: shared.id },
  }), 1)

  // Opened, every member of the team reaches it, and still only an admin closes it.
  const refused = await put(shared.id, memberId, false)
  assert.equal(refused.statusCode, 403, refused.body)
  assert.equal(refused.json().error.code, 'AGENT_MEMBER_CONVERSATIONS_REFUSED')
  assert.equal(await stored(), true)

  // The record says it only while the agent is still the kind the switch is for.
  const row = await prisma.agent.findUniqueOrThrow({ where: { id: shared.id } })
  const record = (over: object = {}) =>
    mapAgentRecord({ ...row, bindings: [], ...over } as Parameters<typeof mapAgentRecord>[0])
  assert.equal(record().memberConversations, true)
  assert.equal(record({ visibility: 'private' }).memberConversations, undefined)

  const privateAgent = await put(own.id, adminId, true)
  assert.equal(privateAgent.statusCode, 409, privateAgent.body)
  assert.equal(privateAgent.json().error.code, 'AGENT_MEMBER_CONVERSATIONS_UNSUPPORTED')

  const elsewhere = await put(shared.id, adminId, false, otherTeam.id)
  assert.equal(elsewhere.statusCode, 404, 'an agent of another team is not there')
  assert.equal(await stored(), true)

  assert.equal((await put(shared.id, adminId, 'yes')).statusCode, 400)

  const closed = await put(shared.id, adminId, false)
  assert.equal(closed.statusCode, 200, closed.body)
  assert.equal(await stored(), false)
})
