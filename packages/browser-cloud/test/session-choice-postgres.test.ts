import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'

import { chooseBrowserSession, personalSessionAllowed } from '../src/session-choice.js'

/**
 * The plan's table, decided from the database: who may open whose personal
 * session, and where. None of it survives a stub — it is membership, homes
 * and bindings.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `choice ${suffix}` } })
  const person = async (label: string) => {
    const user = await prisma.user.create({
      data: { displayName: label, email: `${label}-${suffix}@example.test` },
    })
    await createLocalBrowserMembers(prisma, [{ organizationId: organization.id, role: 'member', userId: user.id }])
    return user.id
  }
  const owner = await person('owner')
  const colleague = await person('colleague')
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [owner, colleague].map((userId) => ({ teamId: team.id, userId })) })
  const otherProject = await prisma.project.create({ data: { name: `q-${suffix}`, organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: `u-${suffix}`, projectId: otherProject.id } })

  const agent = (data: Record<string, unknown>) => prisma.agent.create({
    data: { name: `a-${randomUUID()}`, organizationId: organization.id, projectId: project.id, teamId: team.id, ...data },
  })
  const teamAgent = await agent({})
  const privateAgent = await agent({ visibility: 'private', ownerUserId: owner })
  const assistant = await agent({
    agentKind: 'personal_assistant',
    systemManaged: true,
    surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user',
  })

  const room = async (
    data: Record<string, unknown>,
    members: string[],
    agentId: string,
    principalUserId: string | null = null,
  ) => {
    const channel = await prisma.channel.create({
      data: {
        label: `c-${randomUUID()}`,
        organizationId: organization.id,
        projectId: project.id,
        teamId: team.id,
        members: { create: members.map((userId) => ({ userId })) },
        ...data,
      },
    })
    await prisma.agentBinding.create({ data: { agentId, channelId: channel.id, principalUserId } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
    return { channelId: channel.id, threadId: thread.id }
  }
  const dm = { type: 'dm', visibility: 'private' }
  // The owner's private conversations: with the assistant and with their own agent.
  const assistantHome = await room(
    { ...dm, systemChannelType: 'personal_assistant', dmKey: `pa:${organization.id}:${owner}:${team.id}` },
    [owner],
    assistant.id,
  )
  const privateAgentHome = await room(
    { ...dm, dmKey: `agent:${organization.id}:${owner}:${privateAgent.id}` },
    [owner],
    privateAgent.id,
  )
  // A one-person chat with a team agent, even under the home key's shape.
  const teamAgentChat = await room(
    { ...dm, dmKey: `agent:${organization.id}:${owner}:${teamAgent.id}` },
    [owner],
    teamAgent.id,
  )
  // A shared room the assistant is present in for the owner, with the team
  // agent bound. (A private agent cannot be bound into a shared room at all.)
  const sharedRoom = await room({ slug: `r-${suffix.slice(0, 8)}`, visibility: 'public' }, [owner, colleague], assistant.id, owner)
  await prisma.agentBinding.create({ data: { agentId: teamAgent.id, channelId: sharedRoom.channelId } })

  return {
    assistant: assistant.id,
    assistantHome,
    colleague,
    organizationId: organization.id,
    otherTeamId: otherTeam.id,
    owner,
    privateAgent: privateAgent.id,
    privateAgentHome,
    sharedRoom,
    teamAgent: teamAgent.id,
    teamAgentChat,
    teamId: team.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner, colleague] } } })
    },
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const choose = (
  prisma: PrismaClient,
  s: Seed,
  agentId: string,
  where: { channelId: string; threadId: string },
  personUserId: string | null,
  requested?: 'personal' | 'team' | 'private',
) => chooseBrowserSession(prisma, {
  organizationId: s.organizationId,
  agentId,
  ...where,
  personUserId,
  requested,
})

runDatabaseTest('a team agent never opens a personal session, not even in a private chat with the person', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    for (const where of [s.teamAgentChat, s.sharedRoom]) {
      assert.deepEqual(await choose(prisma, s, s.teamAgent, where, s.owner, 'personal'), { refused: 'personal_not_here' })
      // Its default is the team session; a private one is always available.
      assert.deepEqual(await choose(prisma, s, s.teamAgent, where, s.owner), { kind: 'team', teamId: s.teamId })
      assert.deepEqual(await choose(prisma, s, s.teamAgent, where, s.owner, 'private'), { kind: 'private' })
    }
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a global agent opens the person’s personal session in their private conversation, never in a shared room', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const personal = { kind: 'personal', teamId: s.teamId, userId: s.owner }
    // Personal is the default in the private conversation.
    assert.deepEqual(await choose(prisma, s, s.assistant, s.assistantHome, s.owner), personal)
    assert.deepEqual(await choose(prisma, s, s.assistant, s.assistantHome, s.owner, 'personal'), personal)
    assert.deepEqual(await choose(prisma, s, s.assistant, s.assistantHome, s.owner, 'team'), { kind: 'team', teamId: s.teamId })
    // In a shared room the same agent, for the same person, gets the team session only.
    assert.deepEqual(await choose(prisma, s, s.assistant, s.sharedRoom, s.owner, 'personal'), { refused: 'personal_not_here' })
    assert.deepEqual(await choose(prisma, s, s.assistant, s.sharedRoom, s.owner), { kind: 'team', teamId: s.teamId })
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('a personal agent reaches its owner’s personal session only in its own home', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    assert.deepEqual(
      await choose(prisma, s, s.privateAgent, s.privateAgentHome, s.owner),
      { kind: 'personal', teamId: s.teamId, userId: s.owner },
    )
    // Outside its home — a shared room — someone else's message cannot steer
    // its owner's logins.
    assert.deepEqual(await choose(prisma, s, s.privateAgent, s.sharedRoom, s.owner, 'personal'), { refused: 'personal_not_here' })
    assert.deepEqual(await choose(prisma, s, s.privateAgent, s.sharedRoom, s.colleague), { kind: 'team', teamId: s.teamId })
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('another person, or the same person in another team, never reaches a personal session', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    // A colleague is not the person of the owner's private conversation.
    assert.deepEqual(await choose(prisma, s, s.assistant, s.assistantHome, s.colleague, 'personal'), { refused: 'personal_not_here' })
    assert.deepEqual(await choose(prisma, s, s.privateAgent, s.privateAgentHome, s.colleague), { kind: 'team', teamId: s.teamId })
    // The home key is organisation-wide; the session is not: no membership in
    // the other team, no personal session there.
    assert.equal(await personalSessionAllowed(prisma, {
      agentId: s.assistant,
      organizationId: s.organizationId,
      teamId: s.otherTeamId,
      threadId: s.assistantHome.threadId,
      userId: s.owner,
    }), false)
    await prisma.teamMember.create({ data: { teamId: s.otherTeamId, userId: s.owner } })
    assert.equal(await personalSessionAllowed(prisma, {
      agentId: s.assistant, organizationId: s.organizationId, teamId: s.otherTeamId,
      threadId: s.assistantHome.threadId, userId: s.owner,
    }), false, 'membership in both teams cannot move a personal session across the selected boundary')
    assert.equal(await personalSessionAllowed(prisma, {
      agentId: s.assistant, organizationId: s.organizationId, teamId: s.teamId,
      threadId: s.assistantHome.threadId, userId: s.owner,
    }), true, 'the same home remains available in its exact owning team')
    // A conversation in no team has neither a team nor a personal session.
    assert.deepEqual(await chooseBrowserSession(prisma, {
      organizationId: s.organizationId,
      agentId: s.assistant,
      channelId: randomUUID(),
      threadId: s.assistantHome.threadId,
      personUserId: s.owner,
    }), { refused: 'no_team' })
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
