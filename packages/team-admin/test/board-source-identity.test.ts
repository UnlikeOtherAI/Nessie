import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'

import { applyInboundItem } from '../src/board-source-apply.js'
import {
  autoMatchIdentitiesByEmail,
  autoMatchItemAssignees,
  loadIdentityLinks,
} from '../src/board-source-identity.js'

import {
  cleanup,
  context,
  item,
  runDatabaseTest,
  seed,
  seedBoundIdentityTeams,
  tenantOf,
} from './board-source-identity-fixture.js'

runDatabaseTest('an upstream assignee is matched to a colleague by email', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const known = await loadIdentityLinks(prisma, tenantOf(seeded), seeded.teamId,
      { uoaConfigured: false })
    const assigned = item({
      assignee: {
        externalUserId: 'linear-user-1',
        displayName: 'Pavel Fuchs',
        email: seeded.colleagueEmail,
      },
    })
    await autoMatchItemAssignees(prisma, tenantOf(seeded), seeded.teamId, [assigned], known,
      { uoaConfigured: false })
    await applyInboundItem(prisma, context(seeded, known), assigned)

    const link = await prisma.boardSourceIdentityLink.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-1' },
    })
    assert.equal(link.userId, seeded.colleagueUserId)
    assert.equal(link.matchedBy, 'email')

    const task = await prisma.task.findFirstOrThrow({
      where: { projectId: seeded.projectId },
      include: { externalLink: true },
    })
    assert.equal(task.assigneeUserId, seeded.colleagueUserId)
    // Nobody is named twice: the card reads the Nessie identity, so the
    // provider's own name is not also carried.
    assert.equal(task.externalLink?.remoteAssigneeDisplay, null)
    assert.equal(task.status, 'assigned')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('bound source mappings use current exact-team UOA emails, not copied profile emails', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | undefined
  const userIds: string[] = []
  try {
    const seeded = await seedBoundIdentityTeams(prisma, (id, userId) => {
      organizationId = id
      if (userId) userIds.push(userId)
    })
    const externalTeamA = `uoa-team-a-${seeded.tenant.externalTenantKey.slice('workspace-'.length)}`
    const externalTeamB = `uoa-team-b-${seeded.tenant.externalTenantKey.slice('workspace-'.length)}`
    const rosterDeps = {
      uoaConfigured: true,
      readTeam: async (team: { externalOrgId: string; externalTeamId: string }) => {
        assert.equal(team.externalOrgId, seeded!.externalOrgId)
        assert.ok([externalTeamA, externalTeamB].includes(team.externalTeamId))
        return {
          items: team.externalTeamId === externalTeamA
            ? [{ uoaSub: seeded!.subjectA, email: 'current-a@example.test', status: 'ACTIVE' }]
            : [{ uoaSub: seeded!.subjectB, email: 'current-b@example.test', status: 'ACTIVE' }],
          meta: { hasMore: false, nextCursor: null },
        }
      },
    }

    const autoMatched = await autoMatchIdentitiesByEmail(prisma, seeded.tenant, [
      { externalUserId: 'provider-a', displayName: null, email: 'CURRENT-A@example.test' },
      // A stale local profile value must not become a match in a bound tenant.
      { externalUserId: 'provider-b', displayName: null, email: 'stale-b@example.test' },
    ], { teamId: seeded.teamA.teamId, rosterDeps })
    assert.deepEqual(autoMatched.map(({ externalUserId, userId }) => ({ externalUserId, userId })), [
      { externalUserId: 'provider-a', userId: seeded.userAId },
    ])

    // A deliberate provider-tenant mapping remains durable for Team B, but it
    // cannot become a Team A assignee through the shared tenant key.
    await prisma.boardSourceIdentityLink.create({ data: {
      organizationId: seeded.organizationId,
      provider: 'linear',
      externalTenantKey: seeded.tenant.externalTenantKey,
      externalUserId: 'provider-b-manual',
      externalDisplayName: 'Provider B',
      matchedBy: 'manual',
      userId: seeded.userBId,
    } })
    const teamAProjection = await loadIdentityLinks(prisma, seeded.tenant, seeded.teamA.teamId, rosterDeps)
    const teamBProjection = await loadIdentityLinks(prisma, seeded.tenant, seeded.teamB.teamId, rosterDeps)
    assert.equal(teamAProjection.has('provider-b-manual'), false)
    assert.equal(teamBProjection.get('provider-b-manual')?.userId, seeded.userBId)
    assert.equal(await prisma.boardSourceIdentityLink.count({ where: {
      organizationId: seeded.organizationId, externalUserId: 'provider-b-manual', userId: seeded.userBId,
    } }), 1)
    assert.deepEqual(await prisma.user.findMany({ where: { id: { in: [seeded.userAId, seeded.userBId] } },
      select: { email: true, displayName: true } }), [
      { email: null, displayName: null }, { email: null, displayName: null },
    ])
  } finally {
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } })
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})
