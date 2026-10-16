import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

/**
 * Organisation-wide teams (docs/standards/team-model.md → "The team is the
 * data boundary"): one organisation with a member-only team and an
 * organisation-wide team, against real rows. Who may make one, who may enter
 * it, that its content stays inside it like any team's, and that leaving the
 * organisation — locally or upstream — leaves the team.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const { issueSessionToken } = await import('../src/auth/session.js')
const {
  ActorContextSwitchError,
  switchActorContext,
} = await import('../src/services/actor-context-switch.js')
const { createSessionIssuers } = await import('../src/services/session-issuers.js')
const { resolveEnteredOrganizationWideTeam } = await import('../src/services/organization-wide-session.js')
const { setOrganizationMemberDeactivated } = await import('../src/services/local-organization-membership.js')
const { createUserForOrganization } = await import('../src/services/users.js')
const { reconcileUoaAuthority, buildUoaAssertedTeams } = await import('../src/services/uoa-roles.js')
const {
  createProjectForUser,
  createTeamEnvironmentInTransaction,
  createTeamForUser,
  listProjectsForUser,
  ProjectValidationError,
} = await import('@nessie/team-admin')

const AUTH_SECRET = 'organization-wide-team-test-secret'

type UoaIdentity = { organizationId: string; subject: string; teamId: string; tokenVersion: number }

const withPrisma = async (run: (prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await run(prisma)
  } finally {
    await prisma.$disconnect()
  }
}

const createUser = (prisma: PrismaClient, label: string) => prisma.user.create({
  data: { displayName: label, email: `${label}-${randomUUID()}@org-wide.test` },
})

/**
 * An unbound organisation: an owner, a member of the member-only team, and a
 * second member who is in neither team's rows (added to the organisation
 * after the organisation-wide team was made, on a path that projects nothing).
 */
const seedOrganization = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({ data: { name: `org-wide-${randomUUID()}` } })
  const owner = await createUser(prisma, 'owner')
  const member = await createUser(prisma, 'member')
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, role: 'owner', userId: owner.id },
    { organizationId: organization.id, role: 'member', userId: member.id },
  ] })
  const memberOnly = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    name: 'Engineering',
    organizationId: organization.id,
  }))
  for (const userId of [owner.id, member.id]) {
    await prisma.teamMember.create({ data: { role: 'member', teamId: memberOnly.teamId, userId } })
    await prisma.projectMember.create({ data: { projectId: memberOnly.projectId, role: 'member', userId } })
  }
  const created = await createTeamForUser(prisma, {
    name: 'Everyone',
    organizationId: organization.id,
    organizationWide: true,
    userId: owner.id,
  })
  assert.ok(created)
  const outsider = await createUser(prisma, 'outsider')
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: outsider.id },
  })
  return {
    member,
    memberOnly,
    organizationId: organization.id,
    outsider,
    owner,
    wide: { projectId: created.projectId, teamId: created.id },
  }
}

const claimsFor = async (input: {
  organizationId: string
  projectId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaIdentity
}) => (await issueSessionToken({
  org: input.organizationId,
  proj: input.projectId,
  providerId: input.uoaIdentity ? 'uoa' : 'local-bootstrap',
  providerType: input.uoaIdentity ? 'uoa' : 'local-bootstrap',
  roles: ['member'],
  sub: input.userId,
  team: input.teamId,
  tv: 0,
  ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
}, AUTH_SECRET, 3600)).claims

const switchTo = async (
  prisma: PrismaClient,
  input: {
    from: { projectId: string; teamId: string }
    organizationId: string
    to: { projectId: string; teamId: string }
    uoaIdentity?: UoaIdentity
    userId: string
  },
) => switchActorContext(prisma, {
  buildSessionForUser: createSessionIssuers({
    authSecret: AUTH_SECRET,
    defaultProviderType: 'local-bootstrap',
    prisma,
    tokenTtlSeconds: 3600,
  }).buildSessionForUser,
  currentClaims: (await claimsFor({
    organizationId: input.organizationId,
    projectId: input.from.projectId,
    teamId: input.from.teamId,
    userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  })),
  currentRoles: ['member'],
  organizationId: input.organizationId,
  projectId: input.to.projectId,
  teamId: input.to.teamId,
  userId: input.userId,
})

const refusalCode = (error: unknown) => error instanceof ActorContextSwitchError ? error.code : String(error)

dbTest('an owner or admin makes an organisation-wide team, everyone in the organisation is in it, and a member cannot make one', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedOrganization(prisma)
    const team = await prisma.team.findUniqueOrThrow({ where: { id: fixture.wide.teamId } })
    assert.equal(team.organizationWide, true)
    const rows = await prisma.teamMember.findMany({
      where: { teamId: fixture.wide.teamId },
      select: { role: true, userId: true },
    })
    // The owner and the member were in the organisation when it was made; its
    // owners and admins are the organisation's.
    assert.deepEqual(
      new Map(rows.map((row) => [row.userId, row.role])),
      new Map([[fixture.owner.id, 'owner'], [fixture.member.id, 'member']]),
    )
    await assert.rejects(
      createTeamForUser(prisma, {
        name: 'Not allowed',
        organizationId: fixture.organizationId,
        organizationWide: true,
        userId: fixture.member.id,
      }),
      ProjectValidationError,
    )
    assert.equal(await prisma.team.count({ where: { name: 'Not allowed' } }), 0)
  })
})

dbTest('a person in neither team\'s rows enters the organisation-wide team and not the member-only one', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedOrganization(prisma)
    assert.equal(await prisma.teamMember.count({ where: { userId: fixture.outsider.id } }), 0)

    const entered = await switchTo(prisma, {
      from: fixture.wide,
      organizationId: fixture.organizationId,
      to: fixture.wide,
      userId: fixture.outsider.id,
    })
    assert.equal(entered.session.claims.team, fixture.wide.teamId)
    assert.equal(entered.session.claims.proj, fixture.wide.projectId)
    // Entering projected the membership every predicate reads.
    const row = await prisma.teamMember.findUniqueOrThrow({
      where: { teamId_userId: { teamId: fixture.wide.teamId, userId: fixture.outsider.id } },
    })
    assert.equal(row.role, 'member')

    await assert.rejects(
      switchTo(prisma, {
        from: fixture.wide,
        organizationId: fixture.organizationId,
        to: fixture.memberOnly,
        userId: fixture.outsider.id,
      }),
      (error) => refusalCode(error) === 'NOT_A_MEMBER',
    )
  })
})

dbTest('the organisation-wide team\'s content is absent while the other team is selected, and the other way round', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedOrganization(prisma)
    const inMemberOnly = await createProjectForUser(prisma, {
      name: 'Roadmap',
      organizationId: fixture.organizationId,
      selectedTeamId: fixture.memberOnly.teamId,
      teamId: fixture.memberOnly.teamId,
      userId: fixture.member.id,
    })
    const inWide = await createProjectForUser(prisma, {
      name: 'Announcements',
      organizationId: fixture.organizationId,
      selectedTeamId: fixture.wide.teamId,
      teamId: fixture.wide.teamId,
      userId: fixture.member.id,
    })
    // The owner administers the organisation and is in both teams: still one
    // team's content at a time.
    const visibleIn = async (teamId: string) => (await listProjectsForUser(prisma, {
      isOrganizationAdmin: true,
      organizationId: fixture.organizationId,
      teamId,
      userId: fixture.owner.id,
    })).map((project) => project.id)
    const fromWide = await visibleIn(fixture.wide.teamId)
    const fromMemberOnly = await visibleIn(fixture.memberOnly.teamId)
    assert.ok(fromWide.includes(inWide.id))
    assert.ok(!fromWide.includes(inMemberOnly.id))
    assert.ok(fromMemberOnly.includes(inMemberOnly.id))
    assert.ok(!fromMemberOnly.includes(inWide.id))
  })
})

dbTest('a refresh lands back in the organisation-wide team the session entered, and forgets it after another switch', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedOrganization(prisma)
    const entered = await switchTo(prisma, {
      from: fixture.memberOnly,
      organizationId: fixture.organizationId,
      to: fixture.wide,
      userId: fixture.member.id,
    })
    const sessionId = entered.session.sessionId
    assert.deepEqual(
      await resolveEnteredOrganizationWideTeam(prisma, { organizationId: null, sessionId, userId: fixture.member.id }),
      {
        organizationId: fixture.organizationId,
        projectId: fixture.wide.projectId,
        role: 'member',
        teamId: fixture.wide.teamId,
      },
    )
    // A UOA session stays in the organisation its credential proves.
    assert.equal(
      await resolveEnteredOrganizationWideTeam(prisma, {
        organizationId: randomUUID(),
        sessionId,
        userId: fixture.member.id,
      }),
      null,
    )

    const back = await switchTo(prisma, {
      from: fixture.wide,
      organizationId: fixture.organizationId,
      to: fixture.memberOnly,
      userId: fixture.member.id,
    })
    assert.equal(
      await resolveEnteredOrganizationWideTeam(prisma, {
        organizationId: null,
        sessionId: back.session.sessionId,
        userId: fixture.member.id,
      }),
      null,
    )
  })
})

dbTest('somebody added to the organisation later is in it; somebody removed from it can no longer enter', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedOrganization(prisma)
    const added = await createUserForOrganization(prisma, {
      displayName: 'Later',
      email: `later-${randomUUID()}@org-wide.test`,
      organizationId: fixture.organizationId,
      projectId: fixture.memberOnly.projectId,
      role: 'member',
      teamId: fixture.memberOnly.teamId,
    })
    assert.equal(await prisma.teamMember.count({
      where: { teamId: fixture.wide.teamId, userId: added.id },
    }), 1)

    const entered = await switchTo(prisma, {
      from: fixture.wide,
      organizationId: fixture.organizationId,
      to: fixture.wide,
      userId: fixture.outsider.id,
    })
    await setOrganizationMemberDeactivated(prisma, {
      actorUserId: fixture.owner.id,
      deactivated: true,
      organizationId: fixture.organizationId,
      requestId: randomUUID(),
      userId: fixture.outsider.id,
    })
    assert.equal(await prisma.teamMember.count({
      where: { teamId: fixture.wide.teamId, userId: fixture.outsider.id },
    }), 0)
    await assert.rejects(
      switchTo(prisma, {
        from: fixture.wide,
        organizationId: fixture.organizationId,
        to: fixture.wide,
        userId: fixture.outsider.id,
      }),
      (error) => refusalCode(error) === 'ACCOUNT_DEACTIVATED',
    )
    assert.equal(
      await resolveEnteredOrganizationWideTeam(prisma, {
        organizationId: null,
        sessionId: entered.session.sessionId,
        userId: fixture.outsider.id,
      }),
      null,
    )
  })
})

/**
 * A UOA-bound organisation: the organisation-wide team is a UOA team its
 * creator made, and everybody else is in it only through the organisation.
 */
const seedBoundOrganization = async (prisma: PrismaClient) => {
  const externalOrgId = `uoa-org-${randomUUID()}`
  const organization = await prisma.organization.create({
    data: { externalOrgId, name: null },
  })
  const subject = `sub-${randomUUID()}`
  // Bound principals retain only the stable provider subject, not a copied profile.
  const person = await prisma.user.create({ data: { uoaSub: subject } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: person.id },
  })
  const own = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    externalOrgId,
    externalTeamId: `uoa-team-${randomUUID()}`,
    name: null,
    organizationId: organization.id,
  }))
  const other = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    externalOrgId,
    externalTeamId: `uoa-team-${randomUUID()}`,
    name: null,
    organizationId: organization.id,
  }))
  await prisma.teamMember.create({ data: { role: 'member', teamId: own.teamId, userId: person.id } })
  await prisma.projectMember.create({ data: { projectId: own.projectId, role: 'member', userId: person.id } })
  const ownTeam = await prisma.team.findUniqueOrThrow({ where: { id: own.teamId } })
  const wideExternalTeamId = `uoa-team-${randomUUID()}`
  const wide = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    externalOrgId,
    externalTeamId: wideExternalTeamId,
    name: null,
    organizationId: organization.id,
    organizationWide: true,
  }))
  const wideTeam = await prisma.team.findUniqueOrThrow({ where: { id: wide.teamId } })
  assert.equal(wideTeam.externalOrgId, externalOrgId)
  assert.equal(wideTeam.externalTeamId, wideExternalTeamId)
  assert.equal(wideTeam.organizationWide, true)
  return {
    externalOrgId,
    identity: {
      organizationId: externalOrgId,
      subject,
      teamId: ownTeam.externalTeamId!,
      tokenVersion: 1,
    },
    organizationId: organization.id,
    other,
    own,
    person,
    wide: { projectId: wideTeam.projectId, teamId: wideTeam.id },
  }
}

dbTest('organization-wide metadata does not replace UOA membership in the exact team', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedBoundOrganization(prisma)
    // The local flag carries metadata, but bound team admission still needs UOA.
    assert.equal(await prisma.teamMember.count({
      where: { teamId: fixture.wide.teamId, userId: fixture.person.id },
    }), 0, 'bound team materialization creates no local membership projection')
    await assert.rejects(switchTo(prisma, {
      from: fixture.own,
      organizationId: fixture.organizationId,
      to: fixture.wide,
      uoaIdentity: fixture.identity,
      userId: fixture.person.id,
    }), (error) => refusalCode(error) === 'SSO_TEAM_REAUTH_REQUIRED')
    assert.equal(await prisma.teamMember.count({
      where: { teamId: fixture.wide.teamId, userId: fixture.person.id },
    }), 0, 'the refused switch does not create a local membership projection')

    await prisma.teamMember.create({ data: { teamId: fixture.other.teamId, userId: fixture.person.id } })
    await prisma.projectMember.create({ data: { projectId: fixture.other.projectId, userId: fixture.person.id } })
    await assert.rejects(
      switchTo(prisma, {
        from: fixture.own,
        organizationId: fixture.organizationId,
        to: fixture.other,
        uoaIdentity: fixture.identity,
        userId: fixture.person.id,
      }),
      (error) => refusalCode(error) === 'SSO_TEAM_REAUTH_REQUIRED',
    )
  })
})

dbTest('UOA withdrawing the organisation withdraws the organisation-wide team, which never keeps the organisation membership alive', async () => {
  await withPrisma(async (prisma) => {
    const fixture = await seedBoundOrganization(prisma)
    const ownExternal = fixture.identity.teamId
    const wideRow = () => prisma.teamMember.count({
      where: { teamId: fixture.wide.teamId, userId: fixture.person.id },
    })
    const orgMember = () => prisma.organizationMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: fixture.organizationId, userId: fixture.person.id } },
    })

    // Reconciliation ends Nessie-owned machine access but creates no membership
    // projection; exact-team admission reads UOA directly.
    await prisma.$transaction((tx) => reconcileUoaAuthority(tx, {
      asserted: buildUoaAssertedTeams({ entries: [{ organizationId: fixture.externalOrgId, teamId: ownExternal }] }),
      userId: fixture.person.id,
    }))
    assert.equal(await wideRow(), 0)
    assert.equal((await orgMember()).deactivatedAt, null)

    // The snapshot reports the revoked team and organization without mutating
    // legacy mirror rows. A later data-contraction migration owns their removal.
    const reconciled = await prisma.$transaction((tx) => reconcileUoaAuthority(tx, {
      asserted: buildUoaAssertedTeams({ entries: [] }),
      userId: fixture.person.id,
    }))
    assert.ok(reconciled.leftOrganizationIds.includes(fixture.organizationId))
    assert.equal(await wideRow(), 0)
    assert.equal((await orgMember()).deactivatedAt, null)
  })
})
