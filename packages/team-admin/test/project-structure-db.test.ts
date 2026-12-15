import { createLivePersonDisplayResolver } from '../src/live-person-display.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  createChannelForUser,
  createProjectForUser,
  createTeamForUser,
  listProjectDirectory,
  listProjectsForUser,
  listTeamsForOrganization,
} from '../src/index.js'

/**
 * The shared project/team writes and the entitlement read behind them.
 *
 * These are the exact functions `POST /api/v1/tasks/projects`, `POST /api/v1/identity/teams` and
 * `GET /api/v1/tasks/projects` call after the extraction, and the exact functions the
 * `project_create` / `team_create` / `project_list` tools call — so what is
 * asserted here is asserted for both paths at once.
 *
 * Cleanup is scoped to this suite's own organisations: no global delete, no
 * global count assertion.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  memberId: string
  organizationId: string
  otherOrganizationId: string
  otherProjectId: string
  ownerId: string
  teamId: string
  unauthorizedUserId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `structure-owner-${suffix}@example.test` },
  })
  const member = await prisma.user.create({
    data: { displayName: 'Member', email: `structure-member-${suffix}@example.test` },
  })
  const unauthorizedUser = await prisma.user.create({
    data: { displayName: 'Unauthorised', email: `structure-unauthorised-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `structure-${suffix}` },
  })
  const otherOrganization = await prisma.organization.create({
    data: { name: `structure-other-${suffix}` },
  })
  const otherProject = await prisma.project.create({
    data: { name: 'Foreign', organizationId: otherOrganization.id },
  })
  // Existing rows still use Team.projectId. New projects below name this team
  // with Project.teamId, which is the canonical ownership edge being migrated.
  const anchorProject = await prisma.project.create({
    data: { name: `structure-anchor-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `structure-team-${suffix}`, projectId: anchorProject.id },
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'owner', userId: owner.id },
      { organizationId: organization.id, role: 'member', userId: member.id },
      { organizationId: organization.id, role: 'member', userId: unauthorizedUser.id },
    ],
  })
  await prisma.teamMember.createMany({
    data: [
      { role: 'owner', teamId: team.id, userId: owner.id },
      { role: 'member', teamId: team.id, userId: member.id },
    ],
  })
  return {
    memberId: member.id,
    organizationId: organization.id,
    otherOrganizationId: otherOrganization.id,
    otherProjectId: otherProject.id,
    ownerId: owner.id,
    teamId: team.id,
    unauthorizedUserId: unauthorizedUser.id,
  }
}

const cleanup = async (prisma: PrismaClient, team: Seed): Promise<void> => {
  await prisma.organization.deleteMany({
    where: { id: { in: [team.organizationId, team.otherOrganizationId] } },
  })
  await prisma.user.deleteMany({ where: { id: { in: [
    team.memberId,
    team.ownerId,
    team.unauthorizedUserId,
  ] } } })
}

runDatabaseTest('a created project holds its creator and nobody else', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))

  const project = await createProjectForUser(prisma, {
    name: 'Marketing',
    organizationId: team.organizationId,
    teamId: team.teamId,
    selectedTeamId: team.teamId,
    userId: team.ownerId,
  })

  const members = await prisma.projectMember.findMany({
    where: { projectId: project.id },
    select: { role: true, userId: true },
  })
  assert.deepEqual(members, [{ role: 'owner', userId: team.ownerId }])
  assert.equal(project.memberCount, 1)
  assert.equal(project.teamCount, 1)
  assert.equal(
    (await prisma.project.findUniqueOrThrow({
      where: { id: project.id },
      select: { teamId: true },
    })).teamId,
    team.teamId,
  )

  // The board a clicked project gets, on a project created from chat.
  const boards = await prisma.board.findMany({
    where: { projectId: project.id },
    include: { columns: { orderBy: { position: 'asc' } } },
  })
  assert.equal(boards.length, 1)
  const board = boards[0]
  assert.ok(board)
  assert.equal(board.isDefault, true)
  assert.equal('style' in board, false)
  assert.deepEqual(board.columns.map((column) => column.category), [
    'todo',
    'in_progress',
    'review',
    'done',
  ])
  assert.ok(board.columns.every((column) => column.organizationId === team.organizationId))
})

runDatabaseTest('a created project starts with its own #general and no other channel', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const project = await createProjectForUser(prisma, {
    name: 'Sales',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.ownerId,
  })

  const channels = await prisma.channel.findMany({
    where: { organizationId: seeded.organizationId },
    select: { projectId: true, slug: true, teamId: true, type: true, visibility: true },
  })
  // Exactly one channel in the whole organisation: nothing named after the
  // project, and nothing in the shared channel root.
  assert.deepEqual(channels, [{
    projectId: project.id,
    slug: 'general',
    teamId: seeded.teamId,
    type: 'standard',
    visibility: 'public',
  }])
  assert.equal(project.channelCount, 1)
  assert.equal(
    await prisma.project.count({ where: { channelRoot: true, organizationId: seeded.organizationId } }),
    0,
  )
})

runDatabaseTest('a project and a channel in its owning team', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const project = await createProjectForUser(prisma, {
    name: 'Marketing',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.ownerId,
  })
  const channel = await createChannelForUser(prisma, {
    label: 'Launch plan',
    organizationId: seeded.organizationId,
    projectId: project.id,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.ownerId,
    visibility: 'private',
  })
  assert.ok(channel)
  // The whole point of item 5: the channel really belongs to that project.
  assert.equal(channel.projectId, project.id)
  assert.equal(channel.teamId, seeded.teamId)
  assert.equal(channel.visibility, 'private')

  const channelMembers = await prisma.channelMember.findMany({
    where: { channelId: channel.id },
    select: { userId: true },
  })
  assert.deepEqual(channelMembers, [{ userId: seeded.ownerId }])
})

runDatabaseTest('two projects can belong to one team', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const [first, second] = await Promise.all([
    createProjectForUser(prisma, {
      name: 'Editorial',
      organizationId: seeded.organizationId,
      teamId: seeded.teamId,
      selectedTeamId: seeded.teamId,
      userId: seeded.ownerId,
    }),
    createProjectForUser(prisma, {
      name: 'Marketing',
      organizationId: seeded.organizationId,
      teamId: seeded.teamId,
      selectedTeamId: seeded.teamId,
      userId: seeded.ownerId,
    }),
  ])

  const projects = await prisma.project.findMany({
    where: { id: { in: [first.id, second.id] } },
    select: { id: true, teamId: true },
  })
  assert.deepEqual(new Set(projects.map((project) => project.teamId)), new Set([seeded.teamId]))
  assert.equal(
    await prisma.board.count({ where: { projectId: { in: [first.id, second.id] } } }),
    2,
  )
})

runDatabaseTest('an unauthorised member cannot create a project or its dependent rows', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  await assert.rejects(
    createProjectForUser(prisma, {
      name: 'Forbidden',
      organizationId: seeded.organizationId,
      teamId: seeded.teamId,
      selectedTeamId: seeded.teamId,
      userId: seeded.unauthorizedUserId,
    }),
    /not allowed to create a project in that team/,
  )

  const forbiddenProject = {
    name: 'Forbidden',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
  }
  assert.equal(await prisma.project.count({ where: forbiddenProject }), 0)
  assert.equal(
    await prisma.projectMember.count({ where: { project: forbiddenProject } }),
    0,
  )
  assert.equal(await prisma.board.count({ where: { project: forbiddenProject } }), 0)
})

runDatabaseTest('a bound organisation decides project creation from UnlikeOtherAI, with no local rows', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const creator = await prisma.user.create({
    data: { displayName: 'Creator', email: `structure-bound-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `structure-bound-${suffix}`, externalOrgId: `org-${suffix}` },
  })
  const anchorProject = await prisma.project.create({
    data: { name: `structure-bound-anchor-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: {
      externalOrgId: organization.externalOrgId,
      externalTeamId: `team-${suffix}`,
      name: `structure-bound-team-${suffix}`,
      projectId: anchorProject.id,
    },
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: creator.id } })
    await prisma.$disconnect()
  })
  const base = {
    organizationId: organization.id,
    selectedTeamId: team.id,
    teamId: team.id,
    userId: creator.id,
  }
  const live = (teamIds: string[], organizationRole = 'member') => ({
    kind: 'uoa' as const, organizationId: organization.id, organizationRole,
    teamIds, teamRoles: {}, userId: creator.id,
  })

  // No OrganizationMember or TeamMember row exists, as for every person in a
  // bound organisation since UnlikeOtherAI became its membership authority.
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  await assert.rejects(createProjectForUser(prisma, { ...base, name: 'No proof' }),
    /not allowed to create a project in that team/)
  await assert.rejects(createProjectForUser(prisma, {
    ...base, name: 'Other team', resolveLiveEntitlements: async () => live([]),
  }), /not allowed to create a project in that team/)
  await assert.rejects(createProjectForUser(prisma, {
    ...base, name: 'Someone else', resolveLiveEntitlements: async () => ({ ...live([team.id]), userId: randomUUID() }),
  }), /not allowed to create a project in that team/)

  const asMember = await createProjectForUser(prisma, {
    ...base, name: 'Sales', resolveLiveEntitlements: async () => live([team.id]),
  })
  const asOwner = await createProjectForUser(prisma, {
    ...base, name: 'Events', resolveLiveEntitlements: async () => live([], 'owner'),
  })
  for (const project of [asMember, asOwner]) {
    const members = await prisma.projectMember.findMany({ where: { projectId: project.id }, select: { userId: true } })
    assert.deepEqual(members.map((member) => member.userId), [creator.id])
  }
})

runDatabaseTest('createTeamForUser refuses a cross-organisation project', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const team = await createTeamForUser(prisma, {
    name: 'Campaigns',
    organizationId: seeded.organizationId,
    projectId: seeded.otherProjectId,
    userId: seeded.ownerId,
  })
  assert.equal(team, null)
  assert.equal(
    await prisma.team.count({ where: { projectId: seeded.otherProjectId } }),
    0,
  )
})

runDatabaseTest('the project list is scoped by entitlement and by organisation', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const ownerProject = await createProjectForUser(prisma, {
    name: 'Owner only',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.ownerId,
  })
  const memberProject = await createProjectForUser(prisma, {
    name: 'Member project',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.memberId,
  })

  const asOwner = await listProjectsForUser(prisma, {
    isOrganizationAdmin: true,
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    userId: seeded.ownerId,
  })
  const ownerIds = new Set(asOwner.map((project) => project.id))
  assert.ok(ownerIds.has(ownerProject.id))
  assert.ok(ownerIds.has(memberProject.id))
  assert.ok(!ownerIds.has(seeded.otherProjectId), 'never another organisation')

  // A project is created `public`, and a public project is listed for every
  // member of the organisation — the deliberate widening in
  // `docs/plans/2026-09-16-project-and-channel-visibility.md`. Membership is
  // what a PROTECTED project takes, so both halves are pinned: the owner's
  // project is listed while public, and gone the moment it is closed.
  const listedWhilePublic = await listProjectsForUser(prisma, {
    isOrganizationAdmin: false,
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    userId: seeded.memberId,
  })
  const publicIds = new Set(listedWhilePublic.map((project) => project.id))
  assert.ok(publicIds.has(memberProject.id), 'their own project')
  assert.ok(publicIds.has(ownerProject.id), 'somebody else\'s public project')
  assert.ok(!publicIds.has(seeded.otherProjectId), 'never another organisation')

  await prisma.project.update({
    where: { id: ownerProject.id },
    data: { visibility: 'protected' },
  })
  const asMember = await listProjectsForUser(prisma, {
    isOrganizationAdmin: false,
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    userId: seeded.memberId,
  })
  const memberIds = new Set(asMember.map((project) => project.id))
  assert.ok(memberIds.has(memberProject.id))
  assert.ok(!memberIds.has(ownerProject.id), 'a protected project they are not in')
  assert.ok(!memberIds.has(seeded.otherProjectId), 'never another organisation')

  // Teams narrow to the projects handed in, and never leave the organisation.
  // Only the selected team's row names projects: another team's projects are
  // that team's content, so a team anchored on this project is not listed
  // against it from here.
  const team = await createTeamForUser(prisma, {
    name: 'Campaigns',
    organizationId: seeded.organizationId,
    projectId: memberProject.id,
    userId: seeded.memberId,
  })
  assert.ok(team)
  const memberTeams = await listTeamsForOrganization(prisma, {
    organizationId: seeded.organizationId,
    projectIds: [memberProject.id],
    selectedTeamId: seeded.teamId,
  })
  assert.deepEqual(new Set(memberTeams.map((row) => row.id)), new Set([seeded.teamId]))
  assert.deepEqual(
    (await listTeamsForOrganization(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [memberProject.id],
      selectedTeamId: team.id,
    })).map((row) => row.id),
    [team.id],
  )
  assert.deepEqual(
    (await listTeamsForOrganization(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [ownerProject.id],
      selectedTeamId: seeded.teamId,
    })).map((row) => row.id),
    [seeded.teamId],
  )
})

runDatabaseTest('explicit project search returns only a protected project limited card', async (t) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  t.after(() => cleanup(prisma, seeded).then(() => prisma.$disconnect()))

  const protectedProject = await createProjectForUser(prisma, {
    name: 'Zebra launch road',
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    selectedTeamId: seeded.teamId,
    userId: seeded.ownerId,
  })
  await prisma.project.update({
    where: { id: protectedProject.id },
    data: { description: 'A protected search canary', visibility: 'protected' },
  })

  const viewer = {
    isOrganizationAdmin: false,
    organizationId: seeded.organizationId,
    teamId: seeded.teamId,
    userId: seeded.memberId,
  }
  const browse = await listProjectDirectory(prisma, viewer, { personDisplays: createLivePersonDisplayResolver() })
  assert.ok(!browse.some((entry) => entry.id === protectedProject.id))

  const matches = await listProjectDirectory(prisma, viewer, {
    personDisplays: createLivePersonDisplayResolver(), includeProtectedMatches: true,
    query: 'zebra launch',
  })
  const match = matches.find((entry) => entry.id === protectedProject.id)
  assert.equal(match?.access, 'limited')
  assert.deepEqual(match && Object.keys(match).sort(), [
    'access',
    'description',
    'id',
    'members',
    'name',
    'visibility',
  ])

  assert.ok(!(
    await listProjectDirectory(prisma, viewer, {
      personDisplays: createLivePersonDisplayResolver(), includeProtectedMatches: true,
      query: 'does-not-match',
    })
  ).some((entry) => entry.id === protectedProject.id))
  assert.ok(!(
    await listProjectDirectory(prisma, {
      ...viewer,
      organizationId: seeded.otherOrganizationId,
    }, {
      personDisplays: createLivePersonDisplayResolver(), includeProtectedMatches: true,
      query: 'zebra launch',
    })
  ).some((entry) => entry.id === protectedProject.id))
})
