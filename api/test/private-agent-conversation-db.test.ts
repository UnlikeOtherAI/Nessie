import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  createAgentRecord,
  listAgentsForUser,
  privateAgentHomeDmKey,
} from '@nessie/team-admin'

import {
  findOrCreateAgentDmChannel,
  findOrCreatePrivateConversationChannel,
} from '../src/services/channel-dms.js'
import { resolveHomeAgentConversation } from '../src/services/private-agent-conversations.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Addressing a private agent from "New message", against real rows.
 *
 * The failure this pins is one a fake cannot show: the ordinary path committed
 * a new per-person DM and then tried to bind the private agent into it, which
 * `reject_private_agent_binding` refuses — so the send failed with "Could not
 * start chat." and left an empty room behind, every time. A private agent's
 * owner now lands in its home DM, at member level; anybody else is refused
 * before anything is written. Cleanup is scoped to each test's own seeded
 * organisation: no global delete and no global count assertion.
 */

type Seed = {
  agentId: string
  homeChannelId: string
  orgOwnerUserId: string
  organizationId: string
  ownerUserId: string
  otherMemberUserId: string
  prisma: PrismaClient
  teamId: string
}

const seed = async (label: string): Promise<Seed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  // A plain member owns the agent: the fix must not lean on admin standing.
  const ownerUserId = randomUUID()
  const otherMemberUserId = randomUUID()
  const orgOwnerUserId = randomUUID()

  await prisma.organization.create({
    data: { id: organizationId, name: `${label}-${organizationId}` },
  })
  await prisma.user.createMany({
    data: [
      { id: ownerUserId, email: `${ownerUserId}@test.local`, displayName: 'Owner' },
      { id: otherMemberUserId, email: `${otherMemberUserId}@test.local`, displayName: 'Other' },
      { id: orgOwnerUserId, email: `${orgOwnerUserId}@test.local`, displayName: 'Org owner' },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId: ownerUserId, role: 'member' },
      { organizationId, userId: otherMemberUserId, role: 'member' },
      { organizationId, userId: orgOwnerUserId, role: 'owner' },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `${label} project`, organizationId },
  })
  const team = await prisma.team.create({
    data: { name: `${label} team`, projectId: project.id },
  })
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
    orgOwnerUserId,
    organizationId,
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
  await prisma.user.deleteMany({
    where: {
      id: { in: [context.ownerUserId, context.otherMemberUserId, context.orgOwnerUserId] },
    },
  })
  await prisma.organization.deleteMany({ where: { id: organizationId } })
  await prisma.$disconnect()
}

const channelCount = (context: Seed): Promise<number> =>
  context.prisma.channel.count({ where: { organizationId: context.organizationId } })

dbTest('the owner addressing their private agent lands in its home DM', async () => {
  const context = await seed('private-agent-address-owner')
  const { agentId, homeChannelId, organizationId, ownerUserId, prisma, teamId } = context

  try {
    const before = await channelCount(context)
    const outcome = await resolveHomeAgentConversation(prisma, {
      agentIds: [agentId],
      organizationId,
      teamId,
      userId: ownerUserId,
      userIds: [],
    })

    assert.ok(outcome.kind === 'channel')
    assert.equal(outcome.channel.id, homeChannelId)
    // The compose page sends into `defaultThreadId`, so the home carries one.
    assert.ok(outcome.channel.defaultThreadId)
    assert.equal(await channelCount(context), before, 'no second channel is created')

    const home = await prisma.channel.findUniqueOrThrow({
      where: { id: homeChannelId },
      select: {
        agentBindings: { select: { agentId: true } },
        dmKey: true,
        members: { select: { userId: true } },
      },
    })
    assert.equal(home.dmKey, privateAgentHomeDmKey({ agentId, organizationId, ownerUserId }))
    assert.deepEqual(home.members.map((member) => member.userId), [ownerUserId])
    assert.deepEqual(home.agentBindings.map((binding) => binding.agentId), [agentId])

    // The address book offers exactly what the route resolves.
    const listed = await listAgentsForUser(prisma, ownerUserId, organizationId, true, true)
    assert.equal(listed.find((agent) => agent.id === agentId)?.dmAddressable, true)
  } finally {
    await teardown(context)
  }
})

dbTest('a private agent named with anybody else is refused, in words', async () => {
  const context = await seed('private-agent-address-exclusive')
  const { agentId, organizationId, otherMemberUserId, ownerUserId, prisma, teamId } = context

  try {
    const before = await channelCount(context)
    const outcome = await resolveHomeAgentConversation(prisma, {
      agentIds: [agentId],
      organizationId,
      teamId,
      userId: ownerUserId,
      userIds: [otherMemberUserId],
    })
    assert.deepEqual(outcome, { agentName: 'Pirate', kind: 'exclusive' })
    assert.equal(await channelCount(context), before)
  } finally {
    await teardown(context)
  }
})

dbTest('nobody but its owner resolves a private agent, and nothing is written', async () => {
  const context = await seed('private-agent-address-stranger')
  const {
    agentId, organizationId, orgOwnerUserId, otherMemberUserId, ownerUserId, prisma, teamId,
  } = context

  try {
    const before = await channelCount(context)
    for (const userId of [otherMemberUserId, orgOwnerUserId]) {
      const outcome = await resolveHomeAgentConversation(prisma, {
        agentIds: [agentId],
        organizationId,
        teamId,
        userId,
        userIds: [],
      })
      assert.deepEqual(outcome, { kind: 'none' }, 'an organisation owner is no exception')

      // The ordinary path the route falls through to refuses it as an
      // unavailable recipient — before, it committed the channel and then
      // failed the binding on the database trigger.
      assert.equal(
        await findOrCreateAgentDmChannel(prisma, {
          agentId,
          currentUserId: userId,
          organizationId,
          teamId,
        }),
        null,
      )
    }
    // Including the owner reaching the ordinary path directly: it never binds a
    // private agent into a new room, one-to-one or in a group.
    assert.equal(
      await findOrCreateAgentDmChannel(prisma, {
        agentId,
        currentUserId: ownerUserId,
        organizationId,
        teamId,
      }),
      null,
    )
    assert.equal(
      await findOrCreatePrivateConversationChannel(prisma, {
        agentIds: [agentId],
        currentUserId: ownerUserId,
        organizationId,
        teamId,
        userIds: [otherMemberUserId],
      }),
      null,
    )
    assert.equal(await channelCount(context), before, 'no stray room is left behind')
  } finally {
    await teardown(context)
  }
})

dbTest('a private agent without a home gets one through the provisioner', async () => {
  const context = await seed('private-agent-address-rehome')
  const { agentId, homeChannelId, organizationId, ownerUserId, prisma, teamId } = context

  try {
    // Nothing backfilled homes for private agents older than them.
    await prisma.channel.delete({ where: { id: homeChannelId } })

    const outcome = await resolveHomeAgentConversation(prisma, {
      agentIds: [agentId],
      organizationId,
      teamId,
      userId: ownerUserId,
      userIds: [],
    })
    assert.ok(outcome.kind === 'channel')

    const home = await prisma.channel.findUniqueOrThrow({
      where: { dmKey: privateAgentHomeDmKey({ agentId, organizationId, ownerUserId }) },
      select: {
        agentBindings: { select: { agentId: true } },
        id: true,
        members: { select: { userId: true } },
      },
    })
    assert.equal(outcome.channel.id, home.id)
    assert.deepEqual(home.members.map((member) => member.userId), [ownerUserId])
    assert.deepEqual(home.agentBindings.map((binding) => binding.agentId), [agentId])
  } finally {
    await teardown(context)
  }
})
