import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { applyInboundItem } from '../src/board-source-apply.js'
import {
  autoMatchIdentitiesByEmail,
  autoMatchItemAssignees,
  loadIdentityLinks,
} from '../src/board-source-identity.js'
import { createBoardSource } from '../src/board-source-structure.js'
import { putBoardSourceMappings } from '../src/board-source-mapping-writes.js'

import { runDatabaseTest, item, seed, seedBoundIdentityTeams, viewerOf, tenantOf, matchScopeOf, context, cleanup } from './board-source-identity-fixture.js'

runDatabaseTest('bound manual targets are current UOA org principals and remain team-scoped on projection', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | undefined
  const userIds: string[] = []
  try {
    const seeded = await seedBoundIdentityTeams(prisma, (id, userId) => {
      organizationId = id
      if (userId) userIds.push(userId)
    })
    const connection = await prisma.boardSourceConnection.create({ data: {
      organizationId: seeded.organizationId,
      ownerUserId: seeded.userAId,
      provider: 'linear',
      externalAccountId: seeded.subjectA,
      externalTenantId: seeded.tenant.externalTenantKey,
    } })
    const board = await prisma.board.create({ data: {
      organizationId: seeded.organizationId,
      projectId: seeded.teamA.projectId,
      name: 'Team A board',
      isDefault: true,
      position: 0,
    } })
    const source = await prisma.boardSource.create({ data: {
      boardId: board.id,
      projectId: seeded.teamA.projectId,
      organizationId: seeded.organizationId,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Team A source',
      container: { teamId: seeded.teamA.teamId },
      containerKey: `team-a-${randomUUID()}`,
      stateMapping: [],
      fieldMappings: [],
      createdByUserId: seeded.userAId,
      checkpoint: { phase: 'initial' },
    } })
    const uoaIdentity: UoaSessionIdentity = {
      organizationId: seeded.externalOrgId,
      subject: seeded.subjectA,
      teamId: `uoa-team-a-${seeded.tenant.externalTenantKey.slice('workspace-'.length)}`,
      tokenVersion: 3,
    }
    const rosterDeps = {
      uoaConfigured: true,
      readOrganization: async () => ({ items: [
        { uoaSub: seeded.subjectA, orgRole: 'admin', status: 'ACTIVE' },
        { uoaSub: seeded.subjectB, orgRole: 'member', status: 'ACTIVE' },
      ], meta: { hasMore: false } }),
      readTeam: async (team: { externalOrgId: string; externalTeamId: string }) => {
        assert.equal(team.externalOrgId, seeded.externalOrgId)
        assert.equal(team.externalTeamId, uoaIdentity.teamId)
        return { items: [
          { uoaSub: seeded.subjectA, status: 'ACTIVE' },
        ], meta: { hasMore: false } }
      },
    }
    const input = {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [{ externalUserId: 'provider-person-b', userId: seeded.userBId }],
      actorUserId: seeded.userAId,
      uoaIdentity,
      viewer: {
        isOrganizationAdmin: true,
        organizationId: seeded.organizationId,
        teamId: seeded.teamA.teamId,
        userId: seeded.userAId,
      },
    }
    await assert.rejects(
      putBoardSourceMappings(prisma, seeded.teamA.projectId, source.id, {
        ...input,
        uoaIdentity: undefined,
      }),
      /identity/i,
    )
    const saved = await putBoardSourceMappings(prisma, seeded.teamA.projectId, source.id, input, rosterDeps)
    assert.ok(!('error' in saved), JSON.stringify(saved))
    assert.deepEqual(await prisma.boardSourceIdentityLink.findMany({
      where: { organizationId: seeded.organizationId }, select: { userId: true, matchedBy: true },
    }), [{ userId: seeded.userBId, matchedBy: 'manual' }])
    const teamAProjection = await loadIdentityLinks(prisma, seeded.tenant, seeded.teamA.teamId, rosterDeps)
    assert.equal(teamAProjection.has('provider-person-b'), false)

    const rejected = await putBoardSourceMappings(prisma, seeded.teamA.projectId, source.id, {
      ...input,
      identityLinks: [{ externalUserId: 'provider-person-inactive', userId: seeded.userBId }],
    }, {
      ...rosterDeps,
      readOrganization: async () => ({ items: [
        { uoaSub: seeded.subjectA, orgRole: 'admin', status: 'ACTIVE' },
        { uoaSub: seeded.subjectB, orgRole: 'member', status: 'DEACTIVATED' },
      ], meta: { hasMore: false } }),
    })
    assert.deepEqual(rejected, { error: 'IDENTITY_TARGET_INVALID' })
  } finally {
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } })
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a deactivated member is not somebody upstream work resolves to', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, { colleagueDeactivated: true })
  try {
    const matched = await autoMatchIdentitiesByEmail(prisma, tenantOf(seeded), [
      { externalUserId: 'linear-user-1', displayName: 'Pavel Fuchs', email: seeded.colleagueEmail },
    ], matchScopeOf(seeded))
    assert.deepEqual(matched, [])
    assert.equal(
      await prisma.boardSourceIdentityLink.count({
        where: { organizationId: seeded.organizationId },
      }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('an unknown upstream person keeps their provider name on the card', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const known = await loadIdentityLinks(prisma, tenantOf(seeded), seeded.teamId,
      { uoaConfigured: false })
    const assigned = item({
      assignee: {
        externalUserId: 'linear-user-2',
        displayName: 'Michaela Brathova',
        email: `stranger-${randomUUID()}@example.test`,
      },
    })
    await autoMatchItemAssignees(prisma, tenantOf(seeded), seeded.teamId, [assigned], known,
      { uoaConfigured: false })
    await applyInboundItem(prisma, context(seeded, known), assigned)

    const task = await prisma.task.findFirstOrThrow({
      where: { projectId: seeded.projectId },
      include: { externalLink: true },
    })
    assert.equal(task.assigneeUserId, null)
    assert.equal(task.externalLink?.remoteAssigneeDisplay, 'Michaela Brathova')
    // Nobody Nessie knows is on it, so it is not `assigned`.
    assert.equal(task.status, 'inbox')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a link a person chose is never re-decided by an email match', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    // The deliberate "not this person": a row that names nobody.
    await prisma.boardSourceIdentityLink.create({
      data: {
        organizationId: seeded.organizationId,
        provider: 'linear',
        externalTenantKey: seeded.tenantKey,
        externalUserId: 'linear-user-1',
        externalDisplayName: 'Pavel Fuchs',
        matchedBy: 'manual',
        createdByUserId: seeded.ownerUserId,
      },
    })

    const matched = await autoMatchIdentitiesByEmail(prisma, tenantOf(seeded), [
      { externalUserId: 'linear-user-1', displayName: 'Pavel Fuchs', email: seeded.colleagueEmail },
    ], matchScopeOf(seeded))
    assert.deepEqual(matched, [])
    const link = await prisma.boardSourceIdentityLink.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-1' },
    })
    assert.equal(link.userId, null)
    assert.equal(link.matchedBy, 'manual')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a manual choice that wins an email-match race remains the mapping applied', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const identityLinks = prisma.boardSourceIdentityLink
    // Make the decision after auto-match reads existing links but before its
    // duplicate-tolerant insert. This is the exact window a concurrent save of
    // the People table occupies.
    const racingPrisma = new Proxy(prisma, {
      get(target, property, receiver) {
        if (property !== 'boardSourceIdentityLink') return Reflect.get(target, property, receiver)
        return {
          ...identityLinks,
          createMany: async (...args: Parameters<typeof identityLinks.createMany>) => {
            await identityLinks.create({
              data: {
                organizationId: seeded.organizationId,
                provider: 'linear',
                externalTenantKey: seeded.tenantKey,
                externalUserId: 'linear-user-race',
                externalDisplayName: 'Pavel Fuchs',
                matchedBy: 'manual',
                createdByUserId: seeded.ownerUserId,
              },
            })
            return identityLinks.createMany(...args)
          },
        }
      },
    }) as PrismaClient

    const matched = await autoMatchIdentitiesByEmail(racingPrisma, tenantOf(seeded), [
      {
        externalUserId: 'linear-user-race',
        displayName: 'Pavel Fuchs',
        email: seeded.colleagueEmail,
      },
    ], matchScopeOf(seeded))
    assert.deepEqual(matched, [
      {
        externalUserId: 'linear-user-race',
        displayName: 'Pavel Fuchs',
        email: seeded.colleagueEmail,
        userId: null,
        agentId: null,
      },
    ])
    const link = await identityLinks.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-race' },
    })
    assert.equal(link.userId, null)
    assert.equal(link.matchedBy, 'manual')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('mapping somebody by hand reaches the cards already mirrored', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const stranger = item({
      assignee: { externalUserId: 'linear-user-3', displayName: 'Pavel Fuchs' },
    })
    await applyInboundItem(prisma, context(seeded, new Map()), stranger)

    const before = await prisma.task.findFirstOrThrow({
      where: { projectId: seeded.projectId },
      include: { externalLink: true },
    })
    assert.equal(before.externalLink?.remoteAssigneeDisplay, 'Pavel Fuchs')
    assert.equal(before.status, 'inbox')

    const saved = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        {
          externalUserId: 'linear-user-3',
          externalDisplayName: 'Pavel Fuchs',
          userId: seeded.colleagueUserId,
        },
      ],
      actorUserId: seeded.ownerUserId,
      viewer: viewerOf(seeded, seeded.ownerUserId),
    })
    assert.ok(!('error' in saved))

    const after = await prisma.task.findUniqueOrThrow({
      where: { id: before.id },
      include: { externalLink: true },
    })
    assert.equal(after.assigneeUserId, seeded.colleagueUserId)
    assert.equal(after.externalLink?.remoteAssigneeDisplay, null)
    assert.equal(after.status, 'assigned')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('saving the People table leaves an email match as an email match', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await autoMatchIdentitiesByEmail(prisma, tenantOf(seeded), [
      { externalUserId: 'linear-user-1', displayName: 'Pavel Fuchs', email: seeded.colleagueEmail },
    ], matchScopeOf(seeded))

    // What the panel sends on any save: every member, including the matched one
    // and the strangers it has no answer for.
    const saved = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        {
          externalUserId: 'linear-user-1',
          externalDisplayName: 'Pavel Fuchs',
          userId: seeded.colleagueUserId,
        },
        { externalUserId: 'linear-user-9', externalDisplayName: 'Nobody Here', userId: null },
      ],
      actorUserId: seeded.ownerUserId,
      viewer: viewerOf(seeded, seeded.ownerUserId),
    })
    assert.ok(!('error' in saved))

    const link = await prisma.boardSourceIdentityLink.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-1' },
    })
    assert.equal(link.matchedBy, 'email')
    // A member nobody decided on gains no row, so a later email match is still
    // free to make one.
    assert.equal(
      await prisma.boardSourceIdentityLink.count({
        where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-9' },
      }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('attaching a container matches the members it already names', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await prisma.board.create({
      data: { projectId: seeded.projectId, organizationId: seeded.organizationId, name: 'Home', isDefault: true, position: 0 },
    })
    const attached = await createBoardSource(prisma, {
      projectId: seeded.projectId,
      organizationId: seeded.organizationId,
      connectionId: (
        await prisma.boardSource.findUniqueOrThrow({
          where: { id: seeded.sourceId },
          select: { connectionId: true },
        })
      ).connectionId,
      provider: 'linear',
      container: { teamId: 'team-2' },
      containerKey: 'team-2',
      name: 'Design',
      createdByUserId: seeded.ownerUserId,
      description: {
        states: [],
        fields: [],
        members: [
          {
            externalUserId: 'linear-user-1',
            displayName: 'Pavel Fuchs',
            email: seeded.colleagueEmail,
          },
          { externalUserId: 'linear-user-bot', displayName: 'Linear Bot' },
        ],
      },
      fieldTargets: {},
    })
    assert.ok(!('error' in attached))

    const links = await prisma.boardSourceIdentityLink.findMany({
      where: { organizationId: seeded.organizationId },
    })
    // The member with no address gains no row at all: an empty row is the one
    // that would block a later match.
    assert.equal(links.length, 1)
    assert.equal(links[0]?.externalUserId, 'linear-user-1')
    assert.equal(links[0]?.userId, seeded.colleagueUserId)
    assert.equal(links[0]?.matchedBy, 'email')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})
