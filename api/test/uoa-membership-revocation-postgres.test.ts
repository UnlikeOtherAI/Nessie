import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  buildUoaAssertedTeams,
  reconcileUoaAuthority,
} from '../src/services/uoa-roles.js'
import { loadUserMemberships } from '../src/services/auth.js'

/**
 * Reconciliation consumes a freshly asserted UOA team set and closes
 * author-attributed policies when a stable principal is no longer placed.
 * Bound membership authority is not projected into local membership rows.
 *
 * Database-backed on purpose: the rule is expressed as a relational query
 * (bound team, inside a bound organisation, held by this user) and a Prisma
 * fake would assert the query I wrote rather than the rows it selects
 * (docs/standards/testing.md, "Prisma fakes").
 *
 * Seed-scoped: every row is created under ids unique to this run and removed
 * afterwards, because these suites share one database and run concurrently.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  boundOrgId: string
  externalOrgId: string
  localTeamId: string
  teamAId: string
  teamBId: string
  canonicalProjectIds: string[]
  legacyProjectId: string
  unboundOrgId: string
  unboundProjectId: string
  unboundTeamId: string
  userId: string
  localUserId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { uoaSub: `uoa-sub-revocation-${suffix}` },
  })
  const localUser = await prisma.user.create({
    data: { email: `revocation-${suffix}@test.local`, displayName: 'Revocation' },
  })
  const externalOrgId = `uoa-org-${suffix}`
  const boundOrg = await prisma.organization.create({
    data: { name: null, externalOrgId },
  })
  const unboundOrg = await prisma.organization.create({
    data: { name: `unbound-${suffix}` },
  })

  // Each bound UOA team has its own unlabeled anchor. Team A also owns three
  // genuine projects through Project.teamId.
  const legacyProject = await prisma.project.create({
    data: { name: null, organizationId: boundOrg.id },
  })
  const teamBAnchor = await prisma.project.create({
    data: { name: null, organizationId: boundOrg.id },
  })
  const unboundProject = await prisma.project.create({
    data: { name: `u-${suffix}`, organizationId: unboundOrg.id },
  })
  const teamA = await prisma.team.create({
    data: {
      name: null,
      projectId: legacyProject.id,
      externalOrgId,
      externalTeamId: `uoa-team-a-${suffix}`,
    },
  })
  const canonicalProjects = await Promise.all(['b', 'c', 'd'].map((name) =>
    prisma.project.create({
      data: { name: `${name}-${suffix}`, organizationId: boundOrg.id, teamId: teamA.id },
    })))
  const teamB = await prisma.team.create({
    data: {
      name: null,
      projectId: teamBAnchor.id,
      externalOrgId,
      externalTeamId: `uoa-team-b-${suffix}`,
    },
  })
  const localProject = await prisma.project.create({
    data: { name: `local-project-${suffix}`, organizationId: unboundOrg.id },
  })
  const localTeam = await prisma.team.create({
    data: { name: `local-${suffix}`, projectId: localProject.id },
  })
  const unboundTeam = await prisma.team.create({
    data: { name: `unbound-team-${suffix}`, projectId: unboundProject.id },
  })

  await prisma.organizationPrincipal.create({
    data: { organizationId: boundOrg.id, userId: user.id, uoaSub: user.uoaSub! },
  })
  // Bound memberships are read from UOA and are never projected locally.
  await prisma.organizationMember.create({
    data: { organizationId: unboundOrg.id, role: 'member', userId: localUser.id },
  })
  await prisma.projectMember.create({
    data: { projectId: localProject.id, role: 'member', userId: localUser.id },
  })
  for (const teamId of [localTeam.id, unboundTeam.id]) {
    await prisma.teamMember.create({
      data: { teamId, role: 'member', userId: localUser.id },
    })
  }

  return {
    boundOrgId: boundOrg.id,
    externalOrgId,
    localTeamId: localTeam.id,
    teamAId: teamA.id,
    teamBId: teamB.id,
    canonicalProjectIds: canonicalProjects.map((project) => project.id),
    legacyProjectId: legacyProject.id,
    unboundOrgId: unboundOrg.id,
    unboundProjectId: unboundProject.id,
    unboundTeamId: unboundTeam.id,
    userId: user.id,
    localUserId: localUser.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.user.deleteMany({ where: { id: { in: [seeded.userId, seeded.localUserId] } } })
  await prisma.organization.deleteMany({
    where: { id: { in: [seeded.boundOrgId, seeded.unboundOrgId] } },
  })
}

const externalTeamIdOf = async (
  prisma: PrismaClient,
  teamId: string,
): Promise<string> => {
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: { externalTeamId: true },
  })
  assert.ok(team.externalTeamId)
  return team.externalTeamId
}

const heldTeamIds = async (
  prisma: PrismaClient,
  userId: string,
): Promise<string[]> => (await prisma.teamMember.findMany({
  where: { userId },
  select: { teamId: true },
})).map((row) => row.teamId).sort()

const withSeed = async (run: (
  prisma: PrismaClient,
  seeded: Seed,
) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await run(prisma, seeded)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
}

dbTest('a bound team UOA no longer asserts is reported without creating membership projections', async () => {
  await withSeed(async (prisma, seeded) => {
    const asserted = buildUoaAssertedTeams({
      activeExternalOrgId: seeded.externalOrgId,
      claimedTeamIds: [await externalTeamIdOf(prisma, seeded.teamAId)],
      entries: [],
    })

    const result = await prisma.$transaction((tx) =>
      reconcileUoaAuthority(tx, { asserted, userId: seeded.userId }))

    assert.deepEqual(result.revokedTeamIds, [seeded.teamBId])
    assert.deepEqual(await heldTeamIds(prisma, seeded.userId), [])
    assert.deepEqual(
      await heldTeamIds(prisma, seeded.localUserId),
      [seeded.localTeamId, seeded.unboundTeamId].sort(),
      'genuine local memberships remain product-owned',
    )
    const projects = await prisma.projectMember.findMany({
      where: { userId: seeded.localUserId },
      select: { projectId: true },
    })
    assert.deepEqual(
      new Set(projects.map((project) => project.projectId)),
      new Set([seeded.unboundProjectId]),
    )
    assert.deepEqual(result.leftOrganizationIds, [])
    assert.equal(await prisma.organizationMember.count({
      where: { organizationId: seeded.boundOrgId, userId: seeded.userId },
    }), 0)
  })
})

dbTest('the local /me hierarchy excludes bound projection rows', async () => {
  await withSeed(async (prisma, seeded) => {
    const memberships = await loadUserMemberships(prisma, seeded.userId)
    const bound = memberships.find((membership) => membership.organizationId === seeded.boundOrgId)
    assert.equal(bound, undefined, 'bound organizations are not reconstructed from mirror tables')
    assert.deepEqual(memberships, [])
    const localMemberships = await loadUserMemberships(prisma, seeded.localUserId)
    assert.deepEqual(localMemberships.map((membership) => membership.organizationId), [seeded.unboundOrgId])
  })
})

dbTest('an organisation absent from UOA is reported without local deactivation writes', async () => {
  await withSeed(async (prisma, seeded) => {
    const result = await prisma.$transaction((tx) =>
      reconcileUoaAuthority(tx, {
        asserted: buildUoaAssertedTeams({ entries: [] }),
        userId: seeded.userId,
      }))

    assert.deepEqual(result.revokedTeamIds.sort(), [seeded.teamAId, seeded.teamBId].sort())
    assert.deepEqual(result.leftOrganizationIds, [seeded.boundOrgId])
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: seeded.boundOrgId } }), 0)
    const unbound = await prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: seeded.unboundOrgId, userId: seeded.localUserId },
    })
    assert.equal(
      unbound.deactivatedAt,
      null,
      'an unbound organisation has no upstream authority to be reconciled against',
    )
  })
})

dbTest('a directory that still asserts every team changes nothing', async () => {
  await withSeed(async (prisma, seeded) => {
    const before = await heldTeamIds(prisma, seeded.userId)
    const asserted = buildUoaAssertedTeams({
      entries: [
        {
          organizationId: seeded.externalOrgId,
          teamId: await externalTeamIdOf(prisma, seeded.teamAId),
        },
        {
          organizationId: seeded.externalOrgId,
          teamId: await externalTeamIdOf(prisma, seeded.teamBId),
        },
      ],
    })

    const result = await prisma.$transaction((tx) =>
      reconcileUoaAuthority(tx, { asserted, userId: seeded.userId }))

    assert.deepEqual(result.revokedTeamIds, [])
    assert.deepEqual(result.leftOrganizationIds, [])
    assert.deepEqual(await heldTeamIds(prisma, seeded.userId), before)
  })
})

dbTest('machine access the person gave where UOA no longer places them ends in the same reconciliation', async () => {
  await withSeed(async (prisma, seeded) => {
    await prisma.teamMember.deleteMany({ where: { teamId: seeded.localTeamId, userId: seeded.userId } })
    const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId: seeded.boundOrgId } })
    const policy = await prisma.executorStandingPolicy.create({
      data: {
        agentId: agent.id,
        authorOrigin: { organizationId: seeded.boundOrgId, teamId: seeded.teamAId, userId: seeded.userId },
        authorUserId: seeded.userId,
        confirmedAt: new Date(),
        hostProfile: {},
        organizationId: seeded.boundOrgId,
        status: 'live',
        triggerDigest: `sha256:${'0'.repeat(64)}`,
      },
    })
    try {
      await prisma.$transaction((tx) => reconcileUoaAuthority(tx, {
        asserted: buildUoaAssertedTeams({ entries: [] }),
        userId: seeded.userId,
      }))
      const ended = await prisma.executorStandingPolicy.findUniqueOrThrow({ where: { id: policy.id } })
      assert.deepEqual([ended.status, ended.endedReason], ['ended', 'author_deactivated'])
      assert.ok(await prisma.auditLog.findFirst({ where: { action: 'executor.policy.ended', resourceId: policy.id } }))
    } finally {
      await prisma.executorStandingPolicy.deleteMany({ where: { id: policy.id } })
    }
  })
})
