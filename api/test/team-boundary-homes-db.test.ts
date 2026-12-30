import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  AGENT_DESIGNER_BLUEPRINT,
  ensureDefaultThread,
  ensureGlobalAgentBootstrap,
  ensureSharedChannelRootInTransaction,
} from '@nessie/team-admin'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import {
  findOrCreateAgentDmChannel, findOrCreateDmChannel, findOrCreatePrivateConversationChannel,
} from '../src/services/channel-dms.js'
import { listChannelsForUser } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { runRoomTeamId } from '../src/services/run-access.js'

/**
 * Shared rooms, direct messages and every home are per team
 * (docs/standards/team-model.md → "The team is the data boundary"): each team
 * has its own channel root, so a conversation started in Team A is absent from
 * Team B — for a person in both teams and for an organisation admin — and
 * Team B gets its own, empty one.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `homes-${suffix}` } })
  const [person, admin, other] = await Promise.all(['person', 'admin', 'other'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `homes-${name}-${suffix}@example.test` } })))
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'member', userId: person!.id },
      { organizationId: organization.id, role: 'admin', userId: admin!.id },
      { organizationId: organization.id, role: 'member', userId: other!.id },
    ],
  })
  const team = async (name: string) => {
    const anchor = await prisma.project.create({ data: { name: `${name} ${suffix}`, organizationId: organization.id } })
    const row = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: anchor.id } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
    await prisma.teamMember.createMany({
      data: [person!.id, admin!.id, other!.id].map((userId) => ({ role: 'member', teamId: row.id, userId })),
    })
    return row
  }
  const teamA = await team('Team A')
  const teamB = await team('Team B')
  const context = (userId: string, teamId: string, roles: string[]): AuthorizedActionContext => ({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: parseUserId(userId), actorType: 'user', roles },
    tenant: { organizationId: parseOrganizationId(organization.id), teamId: parseTeamId(teamId) },
  }) as AuthorizedActionContext
  return {
    adminId: admin!.id, context, organizationId: organization.id, otherId: other!.id, personId: person!.id,
    teamAId: teamA.id, teamBId: teamB.id,
    cleanup: async () => {
      await prisma.agent.deleteMany({ where: { organizationId: organization.id } }).catch(() => undefined)
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [person!.id, admin!.id, other!.id] } } })
    },
  }
}

runDatabaseTest('one-person and mixed DMs require an active shared agent in the selected team', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agent = await prisma.agent.create({
    data: { name: 'Triage', organizationId: s.organizationId, teamId: s.teamAId, visibility: 'team' },
  })
  const open = async (teamId: string) => {
    const input = { organizationId: s.organizationId, teamId, currentUserId: s.adminId }
    const direct = await findOrCreateAgentDmChannel(prisma, { ...input, agentId: agent.id })
    const group = await findOrCreatePrivateConversationChannel(prisma, {
      ...input, agentIds: [agent.id], userIds: [s.otherId],
    })
    return [direct, group]
  }
  const bindings = () => prisma.agentBinding.count({ where: { agentId: agent.id } })
  assert.deepEqual(await open(s.teamBId), [null, null])
  assert.equal(await bindings(), 0)
  const [direct, group] = await open(s.teamAId)
  assert.ok(direct && group)
  assert.equal(await bindings(), 2)
  await prisma.agent.update({ where: { id: agent.id }, data: { deletedAt: new Date() } })
  assert.deepEqual(await open(s.teamAId), [null, null], 'even existing DMs must recheck the agent')
})

runDatabaseTest('every home, DM and shared room started in Team A is absent from Team B, which gets its own', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const helpers = createRequestHelpers(prisma)
  const visible = (userId: string, channelId: string, teamId: string) =>
    helpers.getVisibleChannel(userId, s.organizationId, channelId, teamId)

  // The Personal Assistant: one conversation per person per team.
  const paA = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId: s.organizationId, teamId: s.teamAId, userId: s.personId,
  })
  await prisma.message.create({ data: { content: 'remember the A launch', role: 'user', threadId: paA.threadId, userId: s.personId } })
  const stateB = await helpers.loadPersonalAssistantState(s.context(s.personId, s.teamBId, ['member']) as never)
  assert.notEqual(stateB?.channel?.id, paA.channelId, 'Team B never opens Team A’s assistant conversation')
  const paB = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId: s.organizationId, teamId: s.teamBId, userId: s.personId,
  })
  assert.notEqual(paB.channelId, paA.channelId)
  assert.equal(paB.agentId, paA.agentId, 'one assistant row for the organisation')
  assert.equal(await prisma.message.count({ where: { threadId: paB.threadId } }), 0, 'Team B’s is empty')

  // A global agent's home.
  const designerA = await ensureGlobalAgentBootstrap(prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId: s.organizationId, teamId: s.teamAId, userId: s.personId,
  })
  const designerB = await ensureGlobalAgentBootstrap(prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId: s.organizationId, teamId: s.teamBId, userId: s.personId,
  })
  assert.notEqual(designerB.channelId, designerA.channelId)

  // People-only DMs: two people, a self-DM, a group.
  const dmA = await findOrCreateDmChannel(prisma, {
    currentUserId: s.personId, organizationId: s.organizationId, targetUserId: s.otherId, teamId: s.teamAId,
  })
  const selfA = await findOrCreateDmChannel(prisma, {
    currentUserId: s.personId, organizationId: s.organizationId, targetUserId: s.personId, teamId: s.teamAId,
  })
  const groupA = await findOrCreatePrivateConversationChannel(prisma, {
    agentIds: [], currentUserId: s.personId, organizationId: s.organizationId, teamId: s.teamAId,
    userIds: [s.otherId, s.adminId],
  })
  assert.ok(dmA && selfA && groupA)
  const dmB = await findOrCreateDmChannel(prisma, {
    currentUserId: s.personId, organizationId: s.organizationId, targetUserId: s.otherId, teamId: s.teamBId,
  })
  const selfB = await findOrCreateDmChannel(prisma, {
    currentUserId: s.personId, organizationId: s.organizationId, targetUserId: s.personId, teamId: s.teamBId,
  })
  assert.ok(dmB && selfB)
  assert.notEqual(dmB.id, dmA.id)
  assert.notEqual(selfB.id, selfA.id)

  // The shared #general: each team's root seeds its own.
  const rootA = await prisma.$transaction((tx) =>
    ensureSharedChannelRootInTransaction(tx, { organizationId: s.organizationId, teamId: s.teamAId }))
  const rootB = await prisma.$transaction((tx) =>
    ensureSharedChannelRootInTransaction(tx, { organizationId: s.organizationId, teamId: s.teamBId }))
  assert.notEqual(rootB.projectId, rootA.projectId)
  const general = async (projectId: string) =>
    (await prisma.channel.findFirstOrThrow({ where: { projectId, slug: 'general' }, select: { id: true } })).id
  const generalA = await general(rootA.projectId)
  const generalB = await general(rootB.projectId)

  const teamARooms = {
    assistant: paA.channelId, designer: designerA.channelId, dm: dmA.id, self: selfA.id, group: groupA.id,
    general: generalA,
  }
  for (const [userId, admin] of [[s.personId, false], [s.adminId, true]] as const) {
    for (const [label, channelId] of Object.entries(teamARooms)) {
      assert.equal(await visible(userId, channelId, s.teamBId), null, `${label} is absent from Team B`)
    }
    const listedB = (await listChannelsForUser(prisma, userId, s.organizationId, { selectedTeamId: s.teamBId }, false, {
      isOrganizationAdmin: admin,
    })).map((channel) => channel.id)
    assert.ok(listedB.includes(generalB), 'Team B lists its own #general')
    assert.ok(!listedB.some((id) => Object.values(teamARooms).includes(id)), 'and none of Team A’s rooms')
  }
  assert.equal(await findThreadForUser(prisma, paA.threadId, s.personId, s.organizationId, s.teamBId), null)
  // The person reaches every Team A room from Team A.
  for (const [label, channelId] of Object.entries(teamARooms)) {
    assert.ok(await visible(s.personId, channelId, s.teamAId), `${label} is reachable from Team A`)
  }

  // A run woken in a Team A home acts in Team A.
  assert.equal(await resolveChannelOwningTeamId(prisma, {
    channelId: paA.channelId, organizationId: s.organizationId,
  }), s.teamAId)
  assert.equal(await resolveChannelOwningTeamId(prisma, {
    channelId: designerB.channelId, organizationId: s.organizationId,
  }), s.teamBId)
  const designerAgent = designerA.agentId
  const run = await prisma.run.create({ data: { agentId: designerAgent, threadId: designerA.threadId } })
  assert.equal(await runRoomTeamId(prisma, run.id), s.teamAId)

  // Switching A → B → A returns to Team A's conversation, intact.
  const paAAgain = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId: s.organizationId, teamId: s.teamAId, userId: s.personId,
  })
  assert.equal(paAAgain.channelId, paA.channelId)
  assert.equal(await ensureDefaultThread(prisma, paAAgain.channelId), paA.threadId)
  assert.equal(await prisma.message.count({ where: { threadId: paA.threadId } }), 1)
  const stateA = await helpers.loadPersonalAssistantState(s.context(s.personId, s.teamAId, ['member']) as never)
  assert.equal(stateA?.channel?.id, paA.channelId)
})
