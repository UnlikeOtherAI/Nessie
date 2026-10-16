import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey, type UoaSessionIdentity } from '@nessie/schemas'
import { ensurePrivateAgentHome } from '@nessie/team-admin'
import { type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  createAgentRecord,
  listAgentsForUser,
  unbindAgentFromChannel,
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
  boundUoa?: {
    externalOrgId: string
    externalTeamId: string
    identities: ReadonlyMap<string, UoaSessionIdentity>
    subjects: ReadonlyMap<string, string>
  }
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
  await prisma.teamMember.createMany({
    data: [ownerUserId, otherMemberUserId, orgOwnerUserId].map((userId) => ({
      teamId: team.id,
      userId,
      role: 'member' as const,
    })),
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
  await prisma.productAccountLink.deleteMany({ where: { organizationId } })
  await prisma.organizationPrincipal.deleteMany({ where: { organizationId } })
  await prisma.user.deleteMany({
    where: {
      id: { in: [context.ownerUserId, context.otherMemberUserId, context.orgOwnerUserId] },
    },
  })
  await prisma.organization.deleteMany({ where: { id: organizationId } })
  await prisma.$disconnect()
}

const seedBound = async (label: string): Promise<Seed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = `uoa-private-org-${randomUUID()}`
  const externalTeamId = `uoa-private-team-${randomUUID()}`
  const userIds = [randomUUID(), randomUUID(), randomUUID()]
  const subjects = new Map(userIds.map((userId, index) => [userId, `${label}-${index}-${randomUUID()}`]))
  const organization = await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
  await prisma.user.createMany({ data: userIds.map(userId => ({ id: userId, uoaSub: subjects.get(userId)! })) })
  await prisma.organizationPrincipal.createMany({ data: userIds.map(userId => ({
    organizationId, userId, uoaSub: subjects.get(userId)!,
  })) })
  await prisma.productAccountLink.createMany({ data: userIds.map(userId => ({
    organizationId, userId, productSlug: 'nessie', status: 'linked', activeOrgId: externalOrgId,
    activeTeamId: externalTeamId, uoaSub: subjects.get(userId)!, uoaTokenVersion: 1,
  })) })
  const anchor = await prisma.project.create({ data: { organizationId, name: null } })
  const team = await prisma.team.create({ data: { name: null, projectId: anchor.id, externalOrgId, externalTeamId } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const ownerUserId = userIds[0]!
  const agent = await prisma.$transaction(async tx => {
    const created = await tx.agent.create({ data: { name: 'Pirate', organizationId, ownerUserId,
      teamId: team.id, visibility: 'private' }, select: { id: true } })
    const homeChannelId = await ensurePrivateAgentHome(tx, { agentId: created.id, label: 'Pirate',
      organizationId, ownerUserId, teamId: team.id })
    return { id: created.id, homeChannelId }
  })
  const identities = new Map(userIds.map(userId => [userId, {
    subject: subjects.get(userId)!, tokenVersion: 1, organizationId: externalOrgId, teamId: externalTeamId,
  }]))
  return {
    agentId: agent.id, homeChannelId: agent.homeChannelId,
    orgOwnerUserId: userIds[2]!, otherMemberUserId: userIds[1]!, ownerUserId,
    organizationId: organization.id, prisma, teamId: team.id,
    boundUoa: { externalOrgId, externalTeamId, identities, subjects },
  }
}

const boundEntitlementDeps = (context: Seed): ResolveLiveEntitlementsDeps => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'private-agent-test',
    configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }
  return {
    settings,
    resolveHost: async () => ['8.8.8.8'] as never,
    fetchImpl: (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')!
      const subject = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).sub as string
      const isOwner = subject === context.boundUoa!.subjects.get(context.ownerUserId)
      const isOrgOwner = subject === context.boundUoa!.subjects.get(context.orgOwnerUserId)
      return new Response(JSON.stringify({ org: { org_id: context.boundUoa!.externalOrgId,
        org_role: isOrgOwner ? 'owner' : 'member', teams: isOwner ? [context.boundUoa!.externalTeamId] : [] } }))
    }) as never,
  }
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
    assert.equal(home.dmKey, privateAgentHomeKey({ agentId, organizationId, ownerUserId }))
    assert.deepEqual(home.members.map((member) => member.userId), [ownerUserId])
    assert.deepEqual(home.agentBindings.map((binding) => binding.agentId), [agentId])

    // The address book offers exactly what the route resolves.
    const listed = await listAgentsForUser(prisma, ownerUserId, organizationId, teamId, true, true)
    assert.equal(listed.find((agent) => agent.id === agentId)?.dmAddressable, true)
  } finally {
    await teardown(context)
  }
})

dbTest(
  'a bound private-agent owner resolves the home without copied memberships; current UOA gates remain',
  async () => {
    const context = await seedBound('private-agent-bound-owner')
    const { agentId, organizationId, ownerUserId, prisma, teamId } = context
    const deps = boundEntitlementDeps(context)
    const identity = context.boundUoa!.identities.get(ownerUserId)!

    try {
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
      const outcome = await resolveHomeAgentConversation(prisma, {
        agentIds: [agentId], organizationId, teamId, userId: ownerUserId, userIds: [], uoaIdentity: identity,
      }, deps)
      assert.equal(outcome.kind, 'channel')
      if (outcome.kind === 'channel') assert.equal(outcome.channel.id, context.homeChannelId)

      const child = await prisma.agent.create({ data: { name: 'Pirate child', organizationId,
        ownerUserId, parentAgentId: agentId, role: 'subtask', teamId, visibility: 'private' }, select: { id: true } })
      assert.deepEqual(await resolveHomeAgentConversation(prisma, {
        agentIds: [child.id], organizationId, teamId, userId: ownerUserId, userIds: [], uoaIdentity: identity,
      }, deps), { kind: 'none' }, 'a child agent is not an owner-addressable private home')

      for (const userId of [context.otherMemberUserId, context.orgOwnerUserId]) {
        assert.deepEqual(await resolveHomeAgentConversation(prisma, {
          agentIds: [agentId], organizationId, teamId, userId, userIds: [],
          uoaIdentity: context.boundUoa!.identities.get(userId)!,
        }, deps), { kind: 'none' }, 'organization standing and another principal do not grant the owner’s home')
      }
    } finally {
      await teardown(context)
    }
  },
)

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

dbTest('a private agent owner cannot open its home from a different selected team', async () => {
  const context = await seed('private-agent-address-team-boundary')
  const { agentId, organizationId, ownerUserId, prisma, teamId } = context

  try {
    const project = await prisma.project.create({
      data: { name: 'Other team project', organizationId },
    })
    const otherTeam = await prisma.team.create({
      data: { name: 'Other selected team', projectId: project.id },
    })
    await prisma.teamMember.create({
      data: { teamId: otherTeam.id, userId: ownerUserId, role: 'member' },
    })
    const before = await channelCount(context)
    assert.deepEqual(await resolveHomeAgentConversation(prisma, {
      agentIds: [agentId], organizationId, teamId: otherTeam.id,
      userId: ownerUserId, userIds: [],
    }), { kind: 'none' })
    assert.equal(await channelCount(context), before)
    assert.notEqual(otherTeam.id, teamId)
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
      where: { dmKey: privateAgentHomeKey({ agentId, organizationId, ownerUserId }) },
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

dbTest('a spawned child and a second private agent never resolve to a home', async () => {
  const context = await seed('private-agent-address-child')
  const { agentId, organizationId, ownerUserId, prisma, teamId } = context

  try {
    // A spawn_subtask child inherits owner and visibility but is no agent its
    // owner addresses: the stewardship arm (`parentAgentId: null`) leaves it out.
    const child = await prisma.agent.create({
      data: {
        name: 'Pirate child',
        organizationId,
        ownerUserId,
        parentAgentId: agentId,
        role: 'subtask',
        teamId,
        visibility: 'private',
      },
      select: { id: true },
    })
    const before = await prisma.channel.count({ where: { organizationId } })
    assert.deepEqual(
      await resolveHomeAgentConversation(prisma, {
        agentIds: [child.id], organizationId, teamId, userId: ownerUserId, userIds: [],
      }),
      { kind: 'none' },
    )
    const listed = await listAgentsForUser(prisma, ownerUserId, organizationId, teamId, true, true)
    assert.equal(listed.some((agent) => agent.id === child.id), false)

    // Two of the owner's private agents cannot share a home; the refusal names
    // the older one, every time.
    const second = await createAgentRecord(prisma, {
      name: 'Parrot',
      organizationId,
      ownerUserId,
      role: 'lookout',
      teamId,
      visibility: 'private',
    })
    for (const agentIds of [[agentId, second.id], [second.id, agentId]]) {
      assert.deepEqual(
        await resolveHomeAgentConversation(prisma, {
          agentIds, organizationId, teamId, userId: ownerUserId, userIds: [],
        }),
        { agentName: 'Pirate', kind: 'exclusive' },
      )
    }
    // The second agent's own home is the one it was created with.
    assert.equal(await prisma.channel.count({ where: { organizationId } }), before + 1)
  } finally {
    await teardown(context)
  }
})

dbTest('an archived home still opens, a deleted one does not', async () => {
  const context = await seed('private-agent-address-archived')
  const { agentId, homeChannelId, organizationId, ownerUserId, prisma, teamId } = context
  const address = () => resolveHomeAgentConversation(prisma, {
    agentIds: [agentId], organizationId, teamId, userId: ownerUserId, userIds: [],
  })

  try {
    // Archived is still a room its owner can write in; nothing refuses a send.
    await prisma.channel.update({ where: { id: homeChannelId }, data: { archivedAt: new Date() } })
    const archived = await address()
    assert.ok(archived.kind === 'channel')
    assert.equal(archived.channel.id, homeChannelId)

    // Deleted — what deleting its project does — is not, and is not revived.
    await prisma.channel.update({ where: { id: homeChannelId }, data: { deletedAt: new Date() } })
    const before = await prisma.channel.count({ where: { organizationId } })
    assert.deepEqual(await address(), { kind: 'none' })
    const home = await prisma.channel.findUniqueOrThrow({
      where: { id: homeChannelId },
      select: { deletedAt: true },
    })
    assert.ok(home.deletedAt, 'the deleted home stays deleted')
    assert.equal(await prisma.channel.count({ where: { organizationId } }), before)
  } finally {
    await teardown(context)
  }
})

dbTest('two first addresses at once re-provision one home, and neither fails', async () => {
  const context = await seed('private-agent-address-race')
  const { agentId, homeChannelId, organizationId, ownerUserId, prisma, teamId } = context

  try {
    await prisma.channel.delete({ where: { id: homeChannelId } })
    const address = () => resolveHomeAgentConversation(prisma, {
      agentIds: [agentId], organizationId, teamId, userId: ownerUserId, userIds: [],
    })

    const [first, second] = await Promise.all([address(), address()])
    assert.ok(first.kind === 'channel' && second.kind === 'channel')
    assert.equal(first.channel.id, second.channel.id)
    assert.equal(
      await prisma.channel.count({
        where: { dmKey: privateAgentHomeKey({ agentId, organizationId, ownerUserId }) },
      }),
      1,
    )
  } finally {
    await teardown(context)
  }
})

dbTest('a private agent is never unbound from its home', async () => {
  const context = await seed('private-agent-unbind')
  const { agentId, homeChannelId, organizationId, ownerUserId, prisma } = context

  try {
    await unbindAgentFromChannel(prisma, {
      agentId,
      channelId: homeChannelId,
      organizationId,
      userId: ownerUserId,
    })
    assert.equal(
      await prisma.agentBinding.count({ where: { agentId, channelId: homeChannelId } }),
      1,
      'an unbound home is a room its owner writes in that the agent never answers',
    )
  } finally {
    await teardown(context)
  }
})
