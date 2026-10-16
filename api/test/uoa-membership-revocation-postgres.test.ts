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
 * The revocation half of the membership projection (2026-09-05 API review,
 * FO2-1). `projectUoaRoles` re-applies the roles UOA still claims; nothing
 * removed a membership UOA had withdrawn, so the local rows — which
 * `authenticateRequest` reads as the live authorization — were append-only.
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
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { email: `revocation-${suffix}@test.local`, displayName: 'Revocation' },
  })
  const externalOrgId = `uoa-org-${suffix}`
  const boundOrg = await prisma.organization.create({
    data: { name: null, externalOrgId },
  })
  const unboundOrg = await prisma.organization.create({
    data: { name: `unbound-${suffix}` },
  })

  // Team A keeps its legacy project, while three more projects name it through
  // Project.teamId. Team B's old project now belongs canonically to team A: a
  // transitional Team.projectId must not make team B claim it.
  const legacyProject = await prisma.project.create({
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
      projectId: canonicalProjects[0]!.id,
      externalOrgId,
      externalTeamId: `uoa-team-b-${suffix}`,
    },
  })
  const localTeam = await prisma.team.create({
    data: { name: `local-${suffix}`, projectId: legacyProject.id },
  })
  const unboundTeam = await prisma.team.create({
    data: { name: `unbound-team-${suffix}`, projectId: unboundProject.id },
  })

  for (const organizationId of [boundOrg.id, unboundOrg.id]) {
    await prisma.organizationMember.create({
      data: { organizationId, role: 'member', userId: user.id },
    })
  }
  for (const projectId of [
    legacyProject.id,
    ...canonicalProjects.map((project) => project.id),
    unboundProject.id,
  ]) {
    await prisma.projectMember.create({
      data: { projectId, role: 'member', userId: user.id },
    })
  }
  for (const teamId of [teamA.id, teamB.id, localTeam.id, unboundTeam.id]) {
    await prisma.teamMember.create({
      data: { teamId, role: 'member', userId: user.id },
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
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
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

dbTest('a bound team UOA no longer asserts is reported without mutating legacy membership rows', async () => {
  await withSeed(async (prisma, seeded) => {
    const asserted = buildUoaAssertedTeams({
      activeExternalOrgId: seeded.externalOrgId,
      claimedTeamIds: [await externalTeamIdOf(prisma, seeded.teamAId)],
      entries: [],
    })

    const result = await prisma.$transaction((tx) =>
      reconcileUoaAuthority(tx, { asserted, userId: seeded.userId }))

    assert.deepEqual(result.revokedTeamIds, [seeded.teamBId])
    assert.deepEqual(
      await heldTeamIds(prisma, seeded.userId),
      [seeded.teamAId, seeded.teamBId, seeded.localTeamId, seeded.unboundTeamId].sort(),
      'reconciliation does not rewrite bound or unbound membership projections',
    )
    // Existing projection rows remain until the later contraction migration.
    const projects = await prisma.projectMember.findMany({
      where: { userId: seeded.userId },
      select: { projectId: true },
    })
    assert.deepEqual(
      new Set(projects.map((project) => project.projectId)),
      new Set([
        seeded.legacyProjectId,
        ...seeded.canonicalProjectIds,
        seeded.unboundProjectId,
      ]),
    )
    assert.deepEqual(result.leftOrganizationIds, [])
    const membership = await prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: seeded.boundOrgId, userId: seeded.userId },
    })
    assert.equal(membership.deactivatedAt, null)
  })
})

dbTest('the local /me hierarchy excludes bound projection rows', async () => {
  await withSeed(async (prisma, seeded) => {
    const memberships = await loadUserMemberships(prisma, seeded.userId)
    const bound = memberships.find((membership) => membership.organizationId === seeded.boundOrgId)
    assert.equal(bound, undefined, 'bound organizations are not reconstructed from mirror tables')
    assert.deepEqual(memberships.map((membership) => membership.organizationId), [seeded.unboundOrgId])
  })
})

dbTest('an organisation UOA no longer places the person in is deactivated', async () => {
  await withSeed(async (prisma, seeded) => {
    // The local team keeps the membership alive while it exists: the question
    // is whether UOA still places this person in the organisation at all.
    await prisma.teamMember.deleteMany({
      where: { teamId: seeded.localTeamId, userId: seeded.userId },
    })

    const result = await prisma.$transaction((tx) =>
      reconcileUoaAuthority(tx, {
        asserted: buildUoaAssertedTeams({ entries: [] }),
        userId: seeded.userId,
      }))

    assert.deepEqual(result.revokedTeamIds.sort(), [seeded.teamAId, seeded.teamBId].sort())
    assert.deepEqual(result.leftOrganizationIds, [seeded.boundOrgId])
    const bound = await prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: seeded.boundOrgId, userId: seeded.userId },
    })
    assert.equal(bound.deactivatedAt, null, 'bound membership projection is not an authority write')
    const unbound = await prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: seeded.unboundOrgId, userId: seeded.userId },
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
