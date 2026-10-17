import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { NormalisedItem } from '@nessie/board-sources'
import { type BoardSourceApplyContext } from '../src/board-source-apply.js'

export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

export type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  sourceId: string
  tenantKey: string
  ownerUserId: string
  colleagueUserId: string
  colleagueEmail: string
}

export const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
  externalId: 'linear-issue-1',
  externalKey: 'ENG-1',
  url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Ship the mirror',
  description: 'From upstream',
  stateId: 'state-todo',
  stateName: 'Todo',
  assignee: null,
  priority: 'high',
  dueDate: null,
  labels: [],
  fields: {},
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  archived: false,
  ...over,
})

export const seed = async (
  prisma: PrismaClient,
  options: { colleagueDeactivated?: boolean } = {},
): Promise<Seed> => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Source owner', email: `owner-${suffix}@example.test` },
  })
  // Deliberately mixed case: the provider's address and ours are compared
  // case-folded, which is the only folding the match does.
  const colleagueEmail = `Colleague-${suffix}@Example.test`
  const colleague = await prisma.user.create({
    data: { displayName: 'Pavel Fuchs', email: colleagueEmail.toLowerCase() },
  })
  const organization = await prisma.organization.create({ data: { name: `identity-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, userId: owner.id },
      {
        organizationId: organization.id,
        userId: colleague.id,
        ...(options.colleagueDeactivated ? { deactivatedAt: new Date() } : {}),
      },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  // The team the project is in: every read below is asked inside it.
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, userId: owner.id },
    { teamId: team.id, userId: colleague.id },
  ] })
  await prisma.projectMember.create({
    data: { projectId: project.id, role: 'owner', userId: owner.id },
  })
  const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: owner.id,
      provider: 'linear',
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `workspace-${suffix}`,
    },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Engineering',
      container: { teamId: 'team-1' },
      containerKey: 'team-1',
      createdByUserId: owner.id,
      stateMapping: [
        {
          externalStateId: 'state-todo',
          externalStateName: 'Todo',
          category: 'todo',
          isDefaultForCategory: true,
        },
      ],
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    sourceId: source.id,
    tenantKey: connection.externalTenantId,
    ownerUserId: owner.id,
    colleagueUserId: colleague.id,
    colleagueEmail,
  }
}

export const seedBoundIdentityTeams = async (
  prisma: PrismaClient,
  onCreated: (organizationId: string, userId?: string) => void,
) => {
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-${suffix}`
  const organization = await prisma.organization.create({
    data: { externalOrgId, name: null },
  })
  onCreated(organization.id)
  const createTeam = async (externalTeamId: string) => {
    const anchor = await prisma.project.create({
      data: { name: null, organizationId: organization.id },
    })
    const team = await prisma.team.create({
      data: { externalOrgId, externalTeamId, name: null, projectId: anchor.id },
    })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    const project = await prisma.project.create({
      data: { name: `Board ${externalTeamId}`, organizationId: organization.id, teamId: team.id },
    })
    return { teamId: team.id, projectId: project.id }
  }
  const teamA = await createTeam(`uoa-team-a-${suffix}`)
  const teamB = await createTeam(`uoa-team-b-${suffix}`)
  const subjectA = `subject-a-${suffix}`
  const subjectB = `subject-b-${suffix}`
  const userA = await prisma.user.create({
    data: { displayName: null, email: null, uoaSub: subjectA },
  })
  onCreated(organization.id, userA.id)
  const userB = await prisma.user.create({
    data: { displayName: null, email: null, uoaSub: subjectB },
  })
  onCreated(organization.id, userB.id)
  await prisma.organizationPrincipal.createMany({ data: [
    { organizationId: organization.id, uoaSub: subjectA, userId: userA.id },
    { organizationId: organization.id, uoaSub: subjectB, userId: userB.id },
  ] })
  return {
    externalOrgId,
    organizationId: organization.id,
    teamA,
    teamB,
    userAId: userA.id,
    userBId: userB.id,
    subjectA,
    subjectB,
    tenant: {
      organizationId: organization.id,
      provider: 'linear' as const,
      externalTenantKey: `workspace-${suffix}`,
    },
  }
}

export const viewerOf = (seeded: Seed, userId: string, isOrganizationAdmin = false) => ({
  isOrganizationAdmin,
  organizationId: seeded.organizationId,
  teamId: seeded.teamId,
  userId,
})

export const tenantOf = (seeded: Seed) =>
  ({
    organizationId: seeded.organizationId,
    provider: 'linear' as const,
    externalTenantKey: seeded.tenantKey,
  })

export const matchScopeOf = (seeded: Seed) => ({
  teamId: seeded.teamId,
  rosterDeps: { uoaConfigured: false },
})

export const context = (
  seeded: Seed,
  identity: BoardSourceApplyContext['identityByExternalUserId'],
): BoardSourceApplyContext => ({
  id: seeded.sourceId,
  organizationId: seeded.organizationId,
  projectId: seeded.projectId,
  provider: 'linear',
  stateMapping: [
    {
      externalStateId: 'state-todo',
      externalStateName: 'Todo',
      category: 'todo',
      isDefaultForCategory: true,
    },
  ],
  fieldMappings: [],
  identityByExternalUserId: identity,
})

export const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({
    where: { id: { in: [seeded.ownerUserId, seeded.colleagueUserId] } },
  })
}
