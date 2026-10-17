import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { listVisibleAgentIdsForUser, visibleKnowledgeSpaceWhere } from '@nessie/db'
import {
  canReadSpace,
  canWriteSpace,
  createNativeKnowledgeProvider,
  isSpaceInViewerTeam,
  listSharesForGrantee,
  loadSpaceViewer,
  readableKnowledgeSpaceWhere,
  readableSpaceIdsSqlForViewer,
} from '@nessie/knowledge'
import { captureThought, captureUserMessageMemory, resolveAccessibleScopes, thoughtIdsInTeam } from '@nessie/memory'
import {
  isAgentAccessibleToActor,
  resolveDisclosureViewer,
  resolveLiveEntitlements,
} from '@nessie/runtime'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createAgentRecord, listAgentsForUser, readAgentRecordForActor } from '@nessie/team-admin'

import { checkThoughtAudienceAccess } from '../src/services/thought-audience-access.js'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'

/**
 * The team is the data boundary (docs/standards/team-model.md): one
 * organisation, Team A and Team B with a project each, a person in both teams
 * and an organisation admin. Everything Team A holds — a team agent, an
 * organisation-visible knowledge space with a page, a memory — is absent with
 * Team B selected, for the admin too, and present again with Team A selected.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

type Fixture = Awaited<ReturnType<typeof seed>>

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const personId = randomUUID()
  const adminId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `team-boundary-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { id: personId, email: `${personId}@test.local`, displayName: 'In both teams' },
      { id: adminId, email: `${adminId}@test.local`, displayName: 'Organisation admin' },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId: personId, role: 'member' },
      { organizationId, userId: adminId, role: 'admin' },
    ],
  })
  await seedLocalOrganizationPrincipals(prisma, organizationId, [personId, adminId])
  const makeTeam = async (name: string) => {
    const anchor = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
    const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
    const project = await prisma.project.create({ data: { name: `${name} work`, organizationId, teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: personId } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: personId } })
    const channel = await prisma.channel.create({
      data: {
        label: `${name.toLowerCase().replace(/\s+/g, '-')}-room`,
        organizationId,
        projectId: project.id,
        slug: `room-${team.id}`,
        teamId: team.id,
        visibility: 'public',
      },
    })
    return { channel, project, team }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')

  const agent = await createAgentRecord(prisma, {
    name: 'Team A agent',
    organizationId,
    ownerUserId: adminId,
    projectId: a.project.id,
    role: 'assistant',
    teamId: a.team.id,
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: a.channel.id } })

  const provider = createNativeKnowledgeProvider(prisma)
  const space = await provider.createSpace({
    name: 'Team A handbook',
    organizationId,
    projectId: a.project.id,
    createdBy: personId,
    visibility: 'organization',
  })
  const page = await provider.createPage({
    organizationId,
    projectId: a.project.id,
    spaceId: space.id,
    kind: 'document',
    title: 'Only for Team A',
    body: '<p>Team A content</p>',
    authorId: personId,
    authorType: 'user',
    createdBy: personId,
  })
  // A share to the person never reaches across teams either.
  await prisma.knowledgePageShare.create({
    data: {
      organizationId,
      pageId: page.id,
      spaceId: space.id,
      granteeUserId: adminId,
      grantedByUserId: personId,
      access: 'view',
    },
  })
  const thought = await prisma.thought.create({
    data: {
      content: 'Team A plans to launch on Friday',
      contentHash: randomUUID(),
      ownerId: personId,
      ownerType: 'user',
      audienceType: 'organization',
      audienceId: organizationId,
      organizationId,
      projectId: a.project.id,
      teamId: a.team.id,
      visibility: 'organization',
    },
  })
  return { a, adminId, agent, b, organizationId, page, personId, space, thought }
}

const actorFor = (fixture: Fixture, userId: string, teamId: string, role: string): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  actionContext: { requestId: randomUUID() },
  tenant: {
    organizationId: parseOrganizationId(fixture.organizationId),
    teamId: parseTeamId(teamId),
  },
})

const cleanup = async (prisma: PrismaClient, fixture: Fixture) => {
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.personId, fixture.adminId] } } })
}

dbTest('with Team B selected, Team A agents are absent for a person in both teams and for an admin', async () => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try {
    const { a, b, adminId, agent, organizationId, personId } = fixture

    for (const userId of [personId, adminId]) {
      assert.deepEqual(
        await listVisibleAgentIdsForUser(prisma, { organizationId, teamId: b.team.id, userId }),
        [],
        'the visible-agent predicate never crosses teams',
      )
      assert.deepEqual(
        await listVisibleAgentIdsForUser(prisma, { organizationId, teamId: a.team.id, userId }),
        [agent.id],
      )
    }

    // The admin's list reaches every agent of the selected team, and no other.
    const inB = await listAgentsForUser(prisma, adminId, organizationId, b.team.id, true)
    assert.equal(inB.some((row) => row.id === agent.id), false)
    const inA = await listAgentsForUser(prisma, adminId, organizationId, a.team.id, true)
    assert.equal(inA.some((row) => row.id === agent.id), true)

    // Detail reads answer a sibling team's id exactly as a missing one.
    assert.equal(await readAgentRecordForActor(prisma, {
      agentId: agent.id, isOrganizationAdmin: true, organizationId, teamId: b.team.id, userId: adminId,
    }), null)
    assert.equal(await readAgentRecordForActor(prisma, {
      agentId: randomUUID(), isOrganizationAdmin: true, organizationId, teamId: b.team.id, userId: adminId,
    }), null)
    assert.ok(await readAgentRecordForActor(prisma, {
      agentId: agent.id, isOrganizationAdmin: true, organizationId, teamId: a.team.id, userId: adminId,
    }))

    // Every write route asks this one predicate.
    assert.equal(await isAgentAccessibleToActor(prisma, actorFor(fixture, adminId, b.team.id, 'admin'), agent.id), false)
    assert.equal(await isAgentAccessibleToActor(prisma, actorFor(fixture, personId, b.team.id, 'member'), agent.id), false)
    assert.equal(await isAgentAccessibleToActor(prisma, actorFor(fixture, adminId, a.team.id, 'admin'), agent.id), true)
    assert.equal(await isAgentAccessibleToActor(prisma, actorFor(fixture, personId, a.team.id, 'member'), agent.id), true)
  } finally {
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
  }
})

dbTest('with Team B selected, a Team A organisation-visible space is unreadable, unlisted and unsearchable', async () => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try {
    const { a, b, adminId, organizationId, page, personId, space } = fixture
    const provider = createNativeKnowledgeProvider(prisma)
    const record = await provider.getSpace(organizationId, space.id)
    assert.ok(record)

    const viewerOf = async (userId: string, teamId: string) => loadSpaceViewer(
      prisma, organizationId, { actorType: 'user', actorId: userId }, {
        liveEntitlements: await resolveLiveEntitlements(prisma, { organizationId, userId }),
        teamId,
      },
    )
    const readableIds = async (viewer: Awaited<ReturnType<typeof viewerOf>>) => {
      const where = readableKnowledgeSpaceWhere(organizationId, viewer)
      return (await prisma.knowledgeSpace.findMany({ where: where ?? {}, select: { id: true } }))
        .map((row) => row.id)
    }
    const searchableIds = async (viewer: Awaited<ReturnType<typeof viewerOf>>) => {
      const sql = readableSpaceIdsSqlForViewer(organizationId, viewer)
      assert.ok(sql)
      return (await prisma.$queryRaw<{ id: string }[]>(sql)).map((row) => row.id)
    }

    // The creator and the admin alike: `organization` visibility is the team.
    for (const userId of [personId, adminId]) {
      const inB = await viewerOf(userId, b.team.id)
      assert.equal(isSpaceInViewerTeam(record, inB), false)
      assert.equal(canReadSpace(record, inB), false)
      assert.equal(canWriteSpace(record, inB), false)
      assert.equal((await readableIds(inB)).includes(space.id), false)
      assert.equal((await searchableIds(inB)).includes(space.id), false)
      assert.equal(await prisma.knowledgeSpace.count({
        where: { id: space.id, ...visibleKnowledgeSpaceWhere({ organizationId, teamId: b.team.id, userId }) },
      }), 0)

      const inA = await viewerOf(userId, a.team.id)
      assert.equal(canReadSpace(record, inA), true)
      assert.equal((await readableIds(inA)).includes(space.id), true)
      assert.equal((await searchableIds(inA)).includes(space.id), true)
    }

    // A share on a Team A page is not listed from Team B.
    const sharedInB = await listSharesForGrantee(prisma, {
      organizationId, teamId: b.team.id, userId: adminId, cursor: null, take: 10,
    })
    assert.equal(sharedInB.some((share) => share.pageId === page.id), false)
    const sharedInA = await listSharesForGrantee(prisma, {
      organizationId, teamId: a.team.id, userId: adminId, cursor: null, take: 10,
    })
    assert.equal(sharedInA.some((share) => share.pageId === page.id), true)
  } finally {
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
  }
})

dbTest('with Team B selected, disclosure reach, memory recall and memory writes stay inside Team B', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const fixture = await seed(prisma)
  try {
    const { a, b, adminId, agent, organizationId, personId, thought } = fixture

    // The person's disclosure reach is one team's, never the union of both.
    const viewer = await resolveDisclosureViewer(prisma, organizationId, personId, { teamId: b.team.id })
    assert.equal(viewer.kind, 'user')
    const scopeIds = viewer.kind === 'user' ? viewer.scopes.map((scope) => scope.scopeId) : []
    assert.equal(scopeIds.includes(a.team.id), false)
    assert.equal(scopeIds.includes(a.project.id), false)
    assert.equal(scopeIds.includes(a.channel.id), false)
    assert.equal(scopeIds.includes(agent.id), false)
    assert.equal(scopeIds.includes(b.team.id), true)
    assert.equal(scopeIds.includes(b.project.id), true)

    // A Team A memory is never recalled from Team B, whatever its audience.
    assert.equal((await thoughtIdsInTeam(pool, [thought.id], b.team.id)).has(thought.id), false)
    assert.equal((await thoughtIdsInTeam(pool, [thought.id], a.team.id)).has(thought.id), true)

    // The person's own memory stamped with Team A stays in Team A: their
    // identity alone does not carry it into Team B.
    const root = await prisma.project.create({ data: { name: 'Shared root', organizationId, channelRoot: true } })
    const homeTeam = await prisma.team.create({ data: { name: 'Home', projectId: root.id, systemManaged: true } })
    const memory = (input: { audienceType: 'organization' | 'user'; audienceId: string; projectId: string; teamId: string }) =>
      prisma.thought.create({
        data: {
          content: `memory ${randomUUID()}`, contentHash: randomUUID(), ownerId: personId, ownerType: 'user',
          organizationId, visibility: input.audienceType === 'user' ? 'private' : 'organization', ...input,
        },
      })
    const personalA = await memory({ audienceType: 'user', audienceId: personId, projectId: root.id, teamId: a.team.id })
    assert.equal((await thoughtIdsInTeam(pool, [personalA.id], b.team.id)).size, 0)
    assert.equal((await thoughtIdsInTeam(pool, [personalA.id], a.team.id)).size, 1)
    // A memory stamped with a home's hidden system team (a run woken there
    // with no team) is no real team's, whatever its audience.
    const rootOrg = await memory({
      audienceType: 'organization', audienceId: organizationId, projectId: root.id, teamId: homeTeam.id,
    })
    assert.equal((await thoughtIdsInTeam(pool, [rootOrg.id], a.team.id)).size, 0)
    assert.equal((await thoughtIdsInTeam(pool, [rootOrg.id], b.team.id)).size, 0)
    const rootPersonal = await memory({ audienceType: 'user', audienceId: personId, projectId: root.id, teamId: homeTeam.id })
    assert.equal((await thoughtIdsInTeam(pool, [rootPersonal.id], a.team.id)).size, 0)
    assert.equal((await thoughtIdsInTeam(pool, [rootPersonal.id], b.team.id)).size, 0)
    const entitlements = await resolveLiveEntitlements(prisma, { organizationId, userId: personId })
    const scopes = await resolveAccessibleScopes({
      agentId: agent.id, entitlements, mode: 'personal_assistant', organizationId, teamId: b.team.id, userId: personId,
    }, pool)
    assert.equal(scopes.channelIds.includes(a.channel.id), false)
    assert.equal(scopes.audienceIds.includes(a.project.id), false)
    assert.equal(scopes.audienceIds.includes(a.team.id), false)
    assert.equal(scopes.channelIds.includes(b.channel.id), true)

    // Nobody standing in Team B files a memory into Team A, an admin included.
    for (const [userId, role] of [[personId, 'member'], [adminId, 'admin']] as const) {
      const inB = actorFor(fixture, userId, b.team.id, role)
      assert.equal(await checkThoughtAudienceAccess(prisma, inB, {
        audienceType: 'project', audienceId: a.project.id,
      }), 'AUDIENCE_FORBIDDEN')
      assert.equal(await checkThoughtAudienceAccess(prisma, inB, {
        audienceType: 'team', audienceId: a.team.id,
      }), 'AUDIENCE_FORBIDDEN')
      assert.equal(await checkThoughtAudienceAccess(prisma, inB, {
        audienceType: 'channel', audienceId: a.channel.id,
      }), 'AUDIENCE_FORBIDDEN')
      assert.equal(await checkThoughtAudienceAccess(prisma, inB, {
        audienceType: 'organization', audienceId: organizationId,
      }, { projectId: a.project.id }), 'AUDIENCE_FORBIDDEN')
      const inA = actorFor(fixture, userId, a.team.id, role)
      assert.equal(await checkThoughtAudienceAccess(prisma, inA, {
        audienceType: 'project', audienceId: a.project.id,
      }, { projectId: a.project.id }), null)
    }
  } finally {
    await cleanup(prisma, fixture)
    await pool.end()
    await prisma.$disconnect()
  }
})

// The model is never asked: capture's embedding and extraction fail soft.
const noModel = {
  chatJson: async () => ({}),
  embed: async () => {
    throw new Error('memory team stamps do not need embeddings')
  },
} as unknown as Parameters<typeof captureThought>[1]['modelClient']

dbTest('a memory made today in Team A, in any room and for any audience, is never recalled from Team B', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const fixture = await seed(prisma)
  try {
    const { a, b, adminId, organizationId, personId } = fixture
    // The shared channel root holds person-to-person DMs and every home, each
    // home on a hidden system team of its own.
    const root = await prisma.project.create({ data: { name: 'Root', organizationId, channelRoot: true } })
    const homeRoom = async (label: string, extra: Record<string, unknown>) => {
      const hidden = await prisma.team.create({ data: { name: `${label} home`, projectId: root.id, systemManaged: true } })
      return prisma.channel.create({
        data: {
          label, organizationId, projectId: root.id, slug: `${label}-${randomUUID()}`, teamId: hidden.id,
          type: 'dm', visibility: 'private', members: { create: [{ userId: personId }] }, ...extra,
        },
      })
    }
    const rooms = {
      projectChannel: a.channel,
      directMessage: await homeRoom('dm', { dmKey: `dm:${personId}:${adminId}:${randomUUID()}` }),
      assistantHome: await homeRoom('assistant', { systemChannelType: 'personal_assistant' }),
      globalAgentHome: await homeRoom('designer', { systemChannelType: 'system_agent' }),
    }
    const audiences = (roomId: string) => [
      { audienceType: 'user' as const, audienceId: personId },
      { audienceType: 'channel' as const, audienceId: roomId },
      { audienceType: 'project' as const, audienceId: a.project.id },
      { audienceType: 'team' as const, audienceId: a.team.id },
      { audienceType: 'organization' as const, audienceId: organizationId },
    ]
    const made: Array<{ id: string; label: string }> = []
    for (const [room, channel] of Object.entries(rooms)) {
      for (const audience of audiences(channel.id)) {
        // An explicit capture (the API's, a consolidation's) stamps the team
        // the writer stands in.
        const captured = await captureThought({
          ...audience,
          channelId: channel.id,
          content: `${room} ${audience.audienceType} ${randomUUID()}`,
          organizationId,
          ownerId: personId,
          ownerType: 'user',
          projectId: audience.audienceType === 'project' ? a.project.id : channel.projectId,
          teamId: a.team.id,
        }, { modelClient: noModel, pool })
        made.push({ id: captured.id, label: `${room}/${audience.audienceType}` })
      }
      // A person's own message, remembered as they post it in Team A.
      const message = await captureUserMessageMemory({
        channelId: channel.id,
        content: `${room} message ${randomUUID()}`,
        memoryOrigin: room === 'assistantHome' ? 'personal_assistant_dm' : 'user_authored_team_message',
        messageId: randomUUID(),
        organizationId,
        sourceAudience: channel.type === 'dm' ? 'dm' : 'channel',
        teamId: a.team.id,
        threadId: randomUUID(),
        userId: personId,
      }, { modelClient: noModel, pool })
      made.push({ id: message.id, label: `${room}/message` })
    }
    const ids = made.map((entry) => entry.id)
    const inB = await thoughtIdsInTeam(pool, ids, b.team.id)
    assert.deepEqual(made.filter((entry) => inB.has(entry.id)).map((entry) => entry.label), [],
      'no Team A memory is Team B’s')
    const inA = await thoughtIdsInTeam(pool, ids, a.team.id)
    assert.deepEqual(made.filter((entry) => !inA.has(entry.id)).map((entry) => entry.label), [],
      'every one is Team A’s')

    // The same words written in Team B are Team B's own memory, never a pointer
    // to Team A's.
    const first = made[0]!
    const original = await prisma.thought.findUniqueOrThrow({ where: { id: first.id } })
    const again = await captureThought({
      audienceId: personId, audienceType: 'user', channelId: rooms.projectChannel.id, content: original.content,
      organizationId, ownerId: personId, ownerType: 'user', projectId: a.channel.projectId, teamId: b.team.id,
    }, { modelClient: noModel, pool })
    assert.notEqual(again.id, first.id)
    assert.equal((await thoughtIdsInTeam(pool, [again.id], a.team.id)).size, 0)
  } finally {
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
    await pool.end()
  }
})
