import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { NormalisedItem } from '@nessie/board-sources'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { applyInboundItem, type BoardSourceApplyContext } from '../src/board-source-apply.js'
import {
  autoMatchIdentitiesByEmail,
  autoMatchItemAssignees,
  loadIdentityLinks,
} from '../src/board-source-identity.js'
import { createBoardSource, putBoardSourceMappings } from '../src/board-source-structure.js'

/**
 * Mapping a provider's people onto Nessie's, and saying so honestly when there
 * is nobody to map them to.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  sourceId: string
  tenantKey: string
  ownerUserId: string
  colleagueUserId: string
  colleagueEmail: string
}

const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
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

const seed = async (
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

const seedBoundIdentityTeams = async (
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

const viewerOf = (seeded: Seed, userId: string, isOrganizationAdmin = false) => ({
  isOrganizationAdmin,
  organizationId: seeded.organizationId,
  teamId: seeded.teamId,
  userId,
})

const tenantOf = (seeded: Seed) =>
  ({
    organizationId: seeded.organizationId,
    provider: 'linear' as const,
    externalTenantKey: seeded.tenantKey,
  })

const matchScopeOf = (seeded: Seed) => ({
  teamId: seeded.teamId,
  rosterDeps: { uoaConfigured: false },
})

const context = (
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

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({
    where: { id: { in: [seeded.ownerUserId, seeded.colleagueUserId] } },
  })
}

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

/**
 * An identity link is keyed by the provider tenant, and saving one re-projects
 * the assignee of every task in every source reading that tenant — in every
 * project. A task's assignee can read it, so a member of project A who maps an
 * upstream person to themselves must not thereby take over that person's
 * tickets in project B.
 */
const seedSecondProjectOnSameTenant = async (prisma: PrismaClient, seeded: Seed) => {
  const project = await prisma.project.create({
    data: { name: `project-b-${randomUUID()}`, organizationId: seeded.organizationId, teamId: seeded.teamId },
  })
  const connection = await prisma.boardSourceConnection.findFirstOrThrow({
    where: { organizationId: seeded.organizationId },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: seeded.organizationId,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Other team',
      container: { teamId: 'team-2' },
      containerKey: 'team-2',
      createdByUserId: seeded.ownerUserId,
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
  return { projectId: project.id, sourceId: source.id }
}

const seedOtherTeamProjectOnSameTenant = async (prisma: PrismaClient, seeded: Seed) => {
  const project = await prisma.project.create({
    data: { name: `project-other-team-${randomUUID()}`, organizationId: seeded.organizationId },
  })
  const team = await prisma.team.create({ data: { name: 'other-team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: seeded.ownerUserId } })
  const connection = await prisma.boardSourceConnection.findFirstOrThrow({
    where: { organizationId: seeded.organizationId },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: seeded.organizationId,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Other team',
      container: { teamId: 'team-other' },
      containerKey: 'team-other',
      createdByUserId: seeded.ownerUserId,
      stateMapping: [{ externalStateId: 'state-todo', externalStateName: 'Todo',
        category: 'todo', isDefaultForCategory: true }],
    },
  })
  return { projectId: project.id, sourceId: source.id, teamId: team.id }
}

runDatabaseTest('a provider tenant mapping only projects into teams with current local membership', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const other = await seedOtherTeamProjectOnSameTenant(prisma, seeded)
    await applyInboundItem(prisma,
      { ...context(seeded, new Map()), id: other.sourceId, projectId: other.projectId },
      item({ externalId: 'linear-issue-other-team', assignee: {
        externalUserId: 'linear-user-shared-tenant', displayName: 'Pavel Fuchs',
      } }))

    await autoMatchIdentitiesByEmail(prisma, tenantOf(seeded), [{
      externalUserId: 'linear-user-shared-tenant',
      displayName: 'Pavel Fuchs',
      email: seeded.colleagueEmail,
    }], matchScopeOf(seeded))

    const durable = await prisma.boardSourceIdentityLink.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-shared-tenant' },
    })
    assert.equal(durable.userId, seeded.colleagueUserId)
    const ticket = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(ticket.assigneeUserId, null)
    assert.equal((await loadIdentityLinks(prisma, tenantOf(seeded), other.teamId,
      { uoaConfigured: false })).has('linear-user-shared-tenant'), false)
    assert.equal((await loadIdentityLinks(prisma, tenantOf(seeded), seeded.teamId,
      { uoaConfigured: false })).get('linear-user-shared-tenant')?.userId, seeded.colleagueUserId)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a member of one project cannot remap people for another project on the same tenant', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const other = await seedSecondProjectOnSameTenant(prisma, seeded)
    const ticket = item({
      externalId: 'linear-issue-b',
      assignee: { externalUserId: 'linear-user-7', displayName: 'Somebody Else' },
    })
    await applyInboundItem(
      prisma,
      { ...context(seeded, new Map()), id: other.sourceId, projectId: other.projectId },
      ticket,
    )

    const mapToOwner = {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        { externalUserId: 'linear-user-7', externalDisplayName: 'Somebody Else', userId: seeded.ownerUserId },
      ],
      actorUserId: seeded.ownerUserId,
      viewer: viewerOf(seeded, seeded.ownerUserId),
    }
    const refused = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, mapToOwner)
    assert.deepEqual(refused, { error: 'IDENTITY_MAPPING_FORBIDDEN' })
    assert.equal(
      await prisma.boardSourceIdentityLink.count({
        where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-7' },
      }),
      0,
    )
    const untouched = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(untouched.assigneeUserId, null)

    // The same save by somebody in both projects goes through, and reaches the
    // other project's ticket.
    await prisma.projectMember.create({
      data: { projectId: other.projectId, role: 'member', userId: seeded.ownerUserId },
    })
    const allowed = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, mapToOwner)
    assert.ok(!('error' in allowed))
    const reassigned = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(reassigned.assigneeUserId, seeded.ownerUserId)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('an organisation admin outside the other projects may remap the tenant', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await seedSecondProjectOnSameTenant(prisma, seeded)
    const saved = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        { externalUserId: 'linear-user-8', externalDisplayName: 'Pavel', userId: seeded.colleagueUserId },
      ],
      actorUserId: seeded.colleagueUserId,
      viewer: viewerOf(seeded, seeded.colleagueUserId, true),
    })
    assert.ok(!('error' in saved))
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a mapping may only name an active member or an agent of the organisation', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, { colleagueDeactivated: true })
  const foreign = await prisma.user.create({
    data: { displayName: 'Foreign', email: `foreign-${randomUUID()}@example.test` },
  })
  try {
    const targets = [{ userId: seeded.colleagueUserId }, { userId: foreign.id }, { agentId: randomUUID() }]
    for (const target of targets) {
      const refused = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
        stateMapping: [],
        fieldMappings: [],
        identityLinks: [{ externalUserId: 'linear-user-5', externalDisplayName: 'X', ...target }],
        actorUserId: seeded.ownerUserId,
        viewer: viewerOf(seeded, seeded.ownerUserId, true),
      })
      assert.deepEqual(refused, { error: 'IDENTITY_TARGET_INVALID' }, JSON.stringify(target))
    }
    assert.equal(
      await prisma.boardSourceIdentityLink.count({ where: { organizationId: seeded.organizationId } }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.user.delete({ where: { id: foreign.id } })
    await prisma.$disconnect()
  }
})
