import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { MeResponseSchema, SignedInAccountsResponseSchema } from '@nessie/schemas'
import { writeTeamInterface } from '@nessie/team-admin'

import type { SessionTokenClaims } from '../src/auth/session.js'
import { buildMeResponse } from '../src/services/auth.js'

/**
 * `/api/auth/me` carries each team's interface, and an answer without it —
 * an older server, or a session snapshot cached before this field existed —
 * still parses, as `work`.
 */

const ID = '00000000-0000-4000-8000-000000000001'

/** What a server from before the field answered. */
const olderMe = {
  user: { id: ID, email: 'reader@example.test', displayName: 'Reader', roleIds: ['owner'], superAdmin: false },
  session: { sessionId: 'session-1', issuedAt: '2026-11-01T00:00:00.000Z' },
  context: { organizationId: ID, projectId: ID, teamId: ID, channelId: null, bootstrapMode: false },
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  memberships: [{ organizationId: ID, role: 'owner', projects: [{ projectId: ID, teams: [{ teamId: ID }] }] }],
  uoaTeams: [{ organizationId: 'uoa-org', teamId: 'uoa-team', label: 'Team', active: true }],
}

test('an answer without the interface reads as work everywhere it appears', () => {
  const me = MeResponseSchema.parse(olderMe)
  assert.equal(me.context.teamInterface, 'work')
  assert.equal(me.memberships?.[0]?.projects[0]?.teams[0]?.interface, 'work')
  assert.equal(me.uoaTeams?.[0]?.interface, 'work')

  // Another signed-in account on the device carries the same membership shape.
  const accounts = SignedInAccountsResponseSchema.parse({ accounts: [{
    slot: null, user: olderMe.user, auth: { providerId: 'local', providerType: 'local-bootstrap' },
    context: { organizationId: ID, projectId: ID, teamId: ID }, memberships: olderMe.memberships,
  }] })
  assert.equal(accounts.accounts[0]?.memberships?.[0]?.projects[0]?.teams[0]?.interface, 'work')
})

test('family parses, and a value that is neither is refused rather than guessed', () => {
  const family = MeResponseSchema.parse({
    ...olderMe,
    context: { ...olderMe.context, teamInterface: 'family' },
    memberships: [{ ...olderMe.memberships[0], projects: [{ projectId: ID,
      teams: [{ teamId: ID, interface: 'family' }] }] }],
  })
  assert.equal(family.context.teamInterface, 'family')
  assert.equal(family.memberships?.[0]?.projects[0]?.teams[0]?.interface, 'family')
  assert.equal(MeResponseSchema.safeParse({
    ...olderMe, context: { ...olderMe.context, teamInterface: 'school' },
  }).success, false)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a local session lists each membership with its own team interface', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Parent', email: `team-interface-me-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `team-interface-me-${suffix}` } })
  const project = await prisma.project.create({
    data: { name: `team-interface-me-${suffix}`, organizationId: organization.id },
  })
  const [familyTeam, workTeam] = await Promise.all(['family', 'work'].map((label) => prisma.team.create({
    data: { name: `${label}-${suffix}`, projectId: project.id },
  })))
  try {
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, role: 'owner', userId: user.id },
    })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.createMany({ data: [familyTeam!, workTeam!].map((team) => ({
      teamId: team.id, userId: user.id,
    })) })
    await writeTeamInterface(prisma, { interface: 'family', teamId: familyTeam!.id, updatedByUserId: user.id })

    const claimsFor = (teamId: string): SessionTokenClaims => ({
      exp: 1_700_086_400, iat: 1_700_000_000, org: organization.id, proj: project.id,
      providerId: 'local', providerType: 'local-bootstrap', roles: ['owner'], sid: 'session-1', sub: user.id, team: teamId,
    })
    const config = { auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false }, mode: 'local' } as
      Parameters<typeof buildMeResponse>[3]

    const inFamily = MeResponseSchema.parse(await buildMeResponse(prisma, user, claimsFor(familyTeam!.id), config))
    assert.equal(inFamily.context.teamInterface, 'family')
    const teams = Object.fromEntries((inFamily.memberships ?? []).flatMap((membership) =>
      membership.projects.flatMap((entry) => entry.teams.map((team) => [team.teamId, team.interface]))))
    assert.deepEqual(teams, { [familyTeam!.id]: 'family', [workTeam!.id]: 'work' })

    const inWork = MeResponseSchema.parse(await buildMeResponse(prisma, user, claimsFor(workTeam!.id), config))
    assert.equal(inWork.context.teamInterface, 'work')
  } finally {
    await prisma.scopedSetting.deleteMany({ where: { organizationId: organization.id } })
    await prisma.teamMember.deleteMany({ where: { userId: user.id } })
    await prisma.projectMember.deleteMany({ where: { userId: user.id } })
    await prisma.team.deleteMany({ where: { projectId: project.id } })
    await prisma.project.deleteMany({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { userId: user.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
