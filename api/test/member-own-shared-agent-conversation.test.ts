import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

import { sendApiError } from '../src/lib/api.js'
import { registerChannelRoutes } from '../src/routes/channels.js'
import { isMemberSharedAgentSingleDm } from '../src/services/private-agent-conversations.js'

const ORG_ID = '00000000-0000-4000-8000-b22000000001'
const TEAM_ID = '00000000-0000-4000-8000-b22000000002'
const MEMBER_ID = '00000000-0000-4000-8000-b22000000010'
const COLLEAGUE_ID = '00000000-0000-4000-8000-b22000000011'
const OWN_AGENT_ID = '00000000-0000-4000-8000-b22000000020'
const OTHER_AGENT_ID = '00000000-0000-4000-8000-b22000000021'
const OPEN_AGENT_ID = '00000000-0000-4000-8000-b22000000022'

const makeSharedAgentEntitlementFakePrisma = (agents: Array<{
  id: string
  memberConversations?: boolean
  ownerUserId: string | null
  teamId: string
  visibility: 'private' | 'team'
}>) => ({
  organization: {
    findUnique: async () => ({ externalOrgId: null }),
  },
  organizationMember: {
    findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
  },
  // Nobody here is supervised, so no list of allowed agents narrows the answer.
  scopedSetting: {
    findMany: async () => [],
  },
  agent: {
    findFirst: async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {}
      const id = where.id
      // Theirs to open: the caller's own, or one opened to the team's people.
      const theirs = where.OR as [{ ownerUserId: string }, { memberConversations: true }]
      const visibility = where.visibility
      const match = agents.find((agent) =>
        agent.id === id
        && (agent.ownerUserId === theirs[0].ownerUserId
          || (theirs[1].memberConversations && agent.memberConversations === true))
        && agent.visibility === visibility
        && agent.teamId === TEAM_ID)
      return match ? { id: match.id } : null
    },
  },
}) as unknown as PrismaClient

test('isMemberSharedAgentSingleDm admits only a 1:1 DM with a team agent that is the caller’s to open', async () => {
  const prisma = makeSharedAgentEntitlementFakePrisma([
    { id: OWN_AGENT_ID, ownerUserId: MEMBER_ID, teamId: TEAM_ID, visibility: 'team' },
    { id: OTHER_AGENT_ID, ownerUserId: COLLEAGUE_ID, teamId: TEAM_ID, visibility: 'team' },
    { id: OPEN_AGENT_ID, memberConversations: true, ownerUserId: COLLEAGUE_ID, teamId: TEAM_ID, visibility: 'team' },
  ])

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OWN_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [],
    }),
    true,
  )

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OTHER_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [],
    }),
    false,
    'a member cannot open another person’s shared agent without admin standing',
  )

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OWN_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [COLLEAGUE_ID],
    }),
    false,
    'placing even an owned shared agent into a group DM with another person still requires admin',
  )

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OWN_AGENT_ID, OTHER_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [],
    }),
    false,
    'multi-agent conversations still require admin',
  )

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OPEN_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [],
    }),
    true,
    'a member opens another person’s shared agent once an admin opened it to the team’s people',
  )

  assert.equal(
    await isMemberSharedAgentSingleDm(prisma, {
      agentIds: [OPEN_AGENT_ID],
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      userIds: [COLLEAGUE_ID],
    }),
    false,
    'an agent opened to the team’s people is still placed among several people only by an admin',
  )
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a regular member opens a 1:1 conversation with a shared agent they created without 403', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const memberId = randomUUID()
  const colleagueId = randomUUID()

  await prisma.organization.create({ data: { id: organizationId, name: `own-shared-agent-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Regular Member', email: `${memberId}@test.local`, id: memberId },
      { displayName: 'Colleague', email: `${colleagueId}@test.local`, id: colleagueId },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'member', userId: memberId },
      { organizationId, role: 'member', userId: colleagueId },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'Team project', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other project', organizationId } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  await prisma.teamMember.createMany({
    data: [
      { role: 'member', teamId: team.id, userId: memberId },
      { role: 'member', teamId: team.id, userId: colleagueId },
      { role: 'member', teamId: otherTeam.id, userId: memberId },
    ],
  })

  const agent = await createAgentRecord(prisma, {
    name: 'Member Shared Agent',
    organizationId,
    ownerUserId: memberId,
    role: 'assistant',
    teamId: team.id,
    visibility: 'team',
  })

  const app = Fastify({ logger: false })
  t.after(async () => {
    await app.close()
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.channel.deleteMany({ where: { organizationId } })
    await prisma.team.deleteMany({ where: { project: { organizationId } } })
    await prisma.project.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [memberId, colleagueId] } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  })

  registerChannelRoutes(app, {
    prisma,
    requireActorContext: (request: FastifyRequest): AuthorizedActionContext => {
      const userId = String(request.headers['x-test-user'])
      const selectedTeamId = String(request.headers['x-test-team'] ?? team.id)
      return {
        actionContext: { requestId: `req-own-shared-${userId}`, teamId: parseTeamId(selectedTeamId) },
        actor: { actorId: userId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(selectedTeamId) },
      }
    },
    requireOrgAdmin: (_actor: AuthorizedActionContext, reply: FastifyReply) => {
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } as unknown as Parameters<typeof registerChannelRoutes>[1])

  const ownResponse = await app.inject({
    headers: { 'x-test-team': team.id, 'x-test-user': memberId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(ownResponse.statusCode, 201, ownResponse.body)
  assert.ok(ownResponse.json().data.id)
  assert.ok(ownResponse.json().data.defaultThreadId)

  const colleagueResponse = await app.inject({
    headers: { 'x-test-team': team.id, 'x-test-user': colleagueId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(colleagueResponse.statusCode, 403)
  assert.equal(colleagueResponse.json().error.code, 'FORBIDDEN')

  const groupResponse = await app.inject({
    headers: { 'x-test-team': team.id, 'x-test-user': memberId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [colleagueId] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(groupResponse.statusCode, 403)
  assert.equal(groupResponse.json().error.code, 'FORBIDDEN')

  const wrongTeamResponse = await app.inject({
    headers: { 'x-test-team': otherTeam.id, 'x-test-user': memberId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(wrongTeamResponse.statusCode, 403)
  assert.equal(wrongTeamResponse.json().error.code, 'FORBIDDEN')

  // An admin opens the agent to the team's people. It sits in no room the
  // colleague can see, and the switch is the doorway: they get a chat of their
  // own, and a group with it is still an admin's to make.
  await prisma.agent.update({ data: { memberConversations: true }, where: { id: agent.id } })
  const opened = await app.inject({
    headers: { 'x-test-team': team.id, 'x-test-user': colleagueId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(opened.statusCode, 201, opened.body)
  assert.notEqual(opened.json().data.id, ownResponse.json().data.id, 'each person has their own chat with it')

  const openedGroup = await app.inject({
    headers: { 'x-test-team': team.id, 'x-test-user': colleagueId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [memberId] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(openedGroup.statusCode, 403)

  const openedElsewhere = await app.inject({
    headers: { 'x-test-team': otherTeam.id, 'x-test-user': memberId },
    method: 'POST',
    payload: { agentIds: [agent.id], userIds: [] },
    url: '/api/v1/messaging/channels/conversations',
  })
  assert.equal(openedElsewhere.statusCode, 403, 'the switch opens nothing from another team')
})
