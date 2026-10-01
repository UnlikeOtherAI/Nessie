import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { resolveTeamProject } from '../src/index.js'
import { liveTeamAdmissionFixture } from '../../runtime/test/helpers/live-team-admission-fixture.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
const legacyProjectId = '00000000-0000-4000-8000-000000000003'
const canonicalOneId = '00000000-0000-4000-8000-000000000004'
const canonicalTwoId = '00000000-0000-4000-8000-000000000005'
const teamId = '00000000-0000-4000-8000-000000000006'
const otherTeamId = '00000000-0000-4000-8000-000000000007'
const personId = '00000000-0000-4000-8000-000000000008'

const prismaFor = (projects: { id: string; organizationId: string; teamId: string }[]) => ({
  project: {
    findFirst: async ({ where }: {
      where: { id: string; organizationId: string; teamId: string; deletedAt: null }
    }) => projects.find((project) => project.id === where.id
      && project.organizationId === where.organizationId
      && project.teamId === where.teamId) ?? null,
  },
}) as unknown as PrismaClient

const withOriginalTeam = async <T>(operation: () => Promise<T>): Promise<T> => {
  const authority = await liveTeamAdmissionFixture(false, {
    organizationId,
    teamId,
    principalId: personId,
  })
  return authority.run(operation)
}

test('resolves either of two canonical projects for one admitted team only when selected', async () => {
  const prisma = prismaFor([
    { id: legacyProjectId, organizationId, teamId },
    { id: canonicalOneId, organizationId, teamId },
    { id: canonicalTwoId, organizationId, teamId },
  ])

  const selected = await withOriginalTeam(() => resolveTeamProject(prisma, {
    organizationId,
    projectId: canonicalTwoId,
    teamId,
  }))

  assert.deepEqual(selected, { organizationId, projectId: canonicalTwoId, teamId })
})

test('keeps an admitted legacy project reachable alongside canonical projects', async () => {
  const selected = await withOriginalTeam(() => resolveTeamProject(prismaFor([
    { id: legacyProjectId, organizationId, teamId },
    { id: canonicalOneId, organizationId, teamId },
  ]), {
    organizationId,
    projectId: legacyProjectId,
    teamId,
  }))

  assert.deepEqual(selected, { organizationId, projectId: legacyProjectId, teamId })
})

test('refuses a project from another tenant even when its id is named', async () => {
  const selected = await withOriginalTeam(() => resolveTeamProject(prismaFor([
    { id: canonicalOneId, organizationId: otherOrganizationId, teamId },
  ]), {
    organizationId,
    projectId: canonicalOneId,
    teamId,
  }))

  assert.equal(selected, null)
})

test('refuses an unselected project rather than choosing an ambient project', async () => {
  const selected = await withOriginalTeam(() => resolveTeamProject(prismaFor([
    { id: canonicalOneId, organizationId, teamId },
  ]), {
    organizationId,
    projectId: canonicalTwoId,
    teamId,
  }))

  assert.equal(selected, null)
})

test('refuses a legacy fallback when another team canonically owns the project', async () => {
  const selected = await withOriginalTeam(() => resolveTeamProject(prismaFor([
    { id: legacyProjectId, organizationId, teamId: otherTeamId },
  ]), {
    organizationId,
    projectId: legacyProjectId,
    teamId,
  }))

  assert.equal(selected, null)
})
