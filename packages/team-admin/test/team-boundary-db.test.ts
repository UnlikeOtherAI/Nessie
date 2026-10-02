import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  buildAccessibleChannelWhere,
  canModifyChannel,
  canModifyProject,
  createProjectForUser,
  createProjectTask,
  findAccessibleTask,
  isProjectAccessibleToUser,
  listAccessibleProjectIds,
  listProjectDirectory,
  listProjectsForUser,
  listProjectTasks,
  listTeamsForOrganization,
  ProjectValidationError,
  projectTaskVisibilityFor,
  resolveProjectAccess,
  taskTeamScope,
} from '../src/index.js'

/**
 * Teams in one organisation are wholly independent
 * (docs/standards/team-model.md → "The team is the data boundary").
 *
 * One organisation, Team A and Team B, each with its own project carrying
 * `Project.teamId`; a person in both teams, an organisation admin, and A-only
 * content — a public project, a public channel in it, a ticket assigned to the
 * person in both. With Team B selected every predicate answers as if A's
 * content did not exist, for the admin too; with Team A selected it all works.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Fixture = {
  adminId: string
  bothId: string
  channelAId: string
  organizationId: string
  projectAId: string
  projectBId: string
  taskAId: string
  teamAId: string
  teamBId: string
}

const createTeam = async (prisma: PrismaClient, organizationId: string, name: string) => {
  const anchor = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
  const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  return team
}

const seed = async (prisma: PrismaClient): Promise<Fixture> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `boundary-${suffix}` } })
  const [admin, both] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Admin', email: `boundary-admin-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Both', email: `boundary-both-${suffix}@example.test` } }),
  ])
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'admin', userId: admin.id },
      { organizationId: organization.id, role: 'member', userId: both.id },
    ],
  })
  const teamA = await createTeam(prisma, organization.id, `Team A ${suffix}`)
  const teamB = await createTeam(prisma, organization.id, `Team B ${suffix}`)
  await prisma.teamMember.createMany({
    data: [
      { role: 'member', teamId: teamA.id, userId: both.id },
      { role: 'member', teamId: teamB.id, userId: both.id },
    ],
  })
  const projectA = await prisma.project.create({
    data: {
      name: 'A launch',
      organizationId: organization.id,
      teamId: teamA.id,
      visibility: 'public',
      members: { create: { role: 'owner', userId: both.id } },
    },
  })
  const projectB = await prisma.project.create({
    data: { name: 'B roadmap', organizationId: organization.id, teamId: teamB.id, visibility: 'public' },
  })
  const channelA = await prisma.channel.create({
    data: {
      label: 'a-general',
      slug: `a-general-${suffix}`,
      organizationId: organization.id,
      projectId: projectA.id,
      teamId: teamA.id,
      visibility: 'public',
    },
  })
  const taskA = await prisma.task.create({
    data: {
      title: 'A ticket',
      organizationId: organization.id,
      projectId: projectA.id,
      assigneeUserId: both.id,
      ownerUserId: both.id,
    },
  })
  return {
    adminId: admin.id,
    bothId: both.id,
    channelAId: channelA.id,
    organizationId: organization.id,
    projectAId: projectA.id,
    projectBId: projectB.id,
    taskAId: taskA.id,
    teamAId: teamA.id,
    teamBId: teamB.id,
  }
}

const cleanup = async (prisma: PrismaClient, fixture: Fixture): Promise<void> => {
  await prisma.task.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.adminId, fixture.bothId] } } })
}

const viewers = (fixture: Fixture, teamId: string) => ({
  admin: { isOrganizationAdmin: true, organizationId: fixture.organizationId, teamId, userId: fixture.adminId },
  both: { isOrganizationAdmin: false, organizationId: fixture.organizationId, teamId, userId: fixture.bothId },
})

runDatabaseTest('another team\'s project is missing for a member of both teams and for an admin', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(() => cleanup(prisma, fixture).then(() => prisma.$disconnect()))

  const inB = viewers(fixture, fixture.teamBId)
  const inA = viewers(fixture, fixture.teamAId)
  for (const viewer of [inB.both, inB.admin]) {
    assert.ok(!(await listAccessibleProjectIds(prisma, viewer)).includes(fixture.projectAId))
    assert.equal(await isProjectAccessibleToUser(prisma, viewer, fixture.projectAId), false)
    assert.equal(await canModifyProject(prisma, viewer, fixture.projectAId), false)
    assert.equal(await resolveProjectAccess(prisma, viewer, fixture.projectAId), 'none')
    const listed = (await listProjectsForUser(prisma, viewer)).map((project) => project.id)
    assert.ok(!listed.includes(fixture.projectAId), 'a public project of another team is not listed')
    assert.ok(listed.includes(fixture.projectBId), 'the selected team\'s public project is')
    const directory = await listProjectDirectory(prisma, viewer, { includeProtectedMatches: true, query: 'launch' })
    assert.deepEqual(directory.map((entry) => entry.id), [])
  }
  // The selected team's own content still answers in full.
  for (const viewer of [inA.both, inA.admin]) {
    assert.ok((await listAccessibleProjectIds(prisma, viewer)).includes(fixture.projectAId))
    assert.equal(await isProjectAccessibleToUser(prisma, viewer, fixture.projectAId), true)
    assert.equal(await canModifyProject(prisma, viewer, fixture.projectAId), true)
    assert.equal(await resolveProjectAccess(prisma, viewer, fixture.projectAId), 'full')
    assert.ok((await listProjectsForUser(prisma, viewer)).some((project) => project.id === fixture.projectAId))
  }

  // Teams are organisation structure, but only the selected team names projects.
  const teams = await listTeamsForOrganization(prisma, {
    organizationId: fixture.organizationId,
    selectedTeamId: fixture.teamBId,
  })
  assert.deepEqual(teams.find((team) => team.id === fixture.teamAId)?.projectIds, [])
  assert.ok(teams.find((team) => team.id === fixture.teamBId)?.projectIds?.includes(fixture.projectBId))

  // A team id in the request never places a project outside the selected team.
  await assert.rejects(
    createProjectForUser(prisma, {
      name: 'Smuggled',
      organizationId: fixture.organizationId,
      selectedTeamId: fixture.teamBId,
      teamId: fixture.teamAId,
      userId: fixture.bothId,
    }),
    ProjectValidationError,
  )
})

runDatabaseTest('another team\'s public channel is neither readable nor manageable', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(() => cleanup(prisma, fixture).then(() => prisma.$disconnect()))

  const readable = async (userId: string, teamId: string, includeAllOrgChannels = false) =>
    prisma.channel.count({
      where: {
        id: fixture.channelAId,
        ...buildAccessibleChannelWhere({
          includeAllOrgChannels, organizationId: fixture.organizationId, teamId, userId,
        }),
      },
    })
  assert.equal(await readable(fixture.bothId, fixture.teamBId), 0)
  assert.equal(await readable(fixture.adminId, fixture.teamBId, true), 0)
  assert.equal(await readable(fixture.bothId, fixture.teamAId), 1)
  assert.equal(await readable(fixture.adminId, fixture.teamAId, true), 1)

  const manage = (teamId: string) => canModifyChannel(prisma, {
    channelId: fixture.channelAId,
    isOrganizationAdmin: true,
    organizationId: fixture.organizationId,
    teamId,
    userId: fixture.adminId,
  })
  assert.equal(await manage(fixture.teamBId), null)
  assert.equal((await manage(fixture.teamAId))?.channel.id, fixture.channelAId)
})

runDatabaseTest('another team\'s ticket is missing even to its owner and assignee', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(() => cleanup(prisma, fixture).then(() => prisma.$disconnect()))

  const inB = viewers(fixture, fixture.teamBId)
  const inA = viewers(fixture, fixture.teamAId)
  for (const viewer of [inB.both, inB.admin]) {
    assert.equal(await findAccessibleTask(prisma, viewer, fixture.taskAId), null)
    const listed = await listProjectTasks(
      prisma, fixture.organizationId, {}, await projectTaskVisibilityFor(prisma, viewer),
    )
    assert.ok(!listed.some((task) => task.id === fixture.taskAId))
  }
  for (const viewer of [inA.both, inA.admin]) {
    assert.equal((await findAccessibleTask(prisma, viewer, fixture.taskAId))?.id, fixture.taskAId)
    const listed = await listProjectTasks(
      prisma, fixture.organizationId, {}, await projectTaskVisibilityFor(prisma, viewer),
    )
    assert.ok(listed.some((task) => task.id === fixture.taskAId))
  }
})

runDatabaseTest('a projectless ticket a person creates is in the team they had selected', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(() => cleanup(prisma, fixture).then(() => prisma.$disconnect()))

  const created = await createProjectTask(prisma, {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: fixture.bothId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: fixture.organizationId, teamId: fixture.teamAId },
    } as never,
    createdByUserId: fixture.bothId,
    organizationId: fixture.organizationId,
    title: 'A loose note',
  })
  assert.ok(!('error' in created))
  assert.equal(
    (await prisma.task.findUniqueOrThrow({ where: { id: created.id }, select: { teamId: true } })).teamId,
    fixture.teamAId,
  )

  const inB = viewers(fixture, fixture.teamBId)
  const inA = viewers(fixture, fixture.teamAId)
  for (const viewer of [inB.both, inB.admin]) {
    assert.equal(await findAccessibleTask(prisma, viewer, created.id), null)
    const listed = await listProjectTasks(
      prisma, fixture.organizationId, {}, await projectTaskVisibilityFor(prisma, viewer),
    )
    assert.ok(!listed.some((task) => task.id === created.id))
  }
  for (const viewer of [inA.both, inA.admin]) {
    assert.equal((await findAccessibleTask(prisma, viewer, created.id))?.id, created.id)
    const listed = await listProjectTasks(
      prisma, fixture.organizationId, {}, await projectTaskVisibilityFor(prisma, viewer),
    )
    assert.ok(listed.some((task) => task.id === created.id))
  }
})

runDatabaseTest('a ticket’s events go to the ticket’s own team, whoever publishes them', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(() => cleanup(prisma, fixture).then(() => prisma.$disconnect()))

  const scopeOf = async (taskId: string, fallbackTeamId: string) =>
    taskTeamScope(prisma, { organizationId: fixture.organizationId, taskId, fallbackTeamId })
  // A caller in another team (or none) still announces on the ticket's team.
  assert.equal(((await scopeOf(fixture.taskAId, fixture.teamBId)) as { teamId: string }).teamId, fixture.teamAId)
  const loose = await prisma.task.create({
    data: { title: 'loose', organizationId: fixture.organizationId, teamId: fixture.teamAId },
  })
  assert.equal(((await scopeOf(loose.id, fixture.teamBId)) as { teamId: string }).teamId, fixture.teamAId)
  // With no team of its own, the caller's selected team is the one left.
  const orphan = await prisma.task.create({ data: { title: 'orphan', organizationId: fixture.organizationId } })
  assert.equal(((await scopeOf(orphan.id, fixture.teamBId)) as { teamId: string }).teamId, fixture.teamBId)
})
