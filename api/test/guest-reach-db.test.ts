import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createProjectForUser,
  listProjectsForUser,
  projectTaskVisibilityFor,
  projectTaskVisibilityWhere,
  resolveProjectAccess,
  type ProjectViewer,
} from '@nessie/team-admin'

import { endGuestAccess, setGuestProjects } from '../src/services/project-guest-access.js'
import { ensureGuestSetup } from '../src/services/guest-setup.js'
import { guestTeam } from './guest-team-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A guest's reach against a real database (docs/standards/project-guests.md):
 * the projects they are in, even where every member of the team reads more (a
 * public project, tickets in no project), in which they are a member like any
 * other; and an owner changing or ending that reach.
 */
dbTest('a guest has the projects they are in, fully, and no other', async t => {
  const team = await guestTeam(t)
  const { prisma, organizationId, teamId, guest, inside, outside } = team
  const viewer = (userId: string): ProjectViewer => ({ isOrganizationAdmin: false, organizationId, teamId, userId })
  const projects = async (userId: string) => (await listProjectsForUser(prisma, viewer(userId))).map((row) => row.id)
  assert.deepEqual(await projects(guest), [inside.projectId], 'a public project of the team is not theirs')
  assert.ok((await projects(team.colleague)).includes(outside.projectId))
  assert.equal(await resolveProjectAccess(prisma, viewer(guest), inside.projectId), 'full')
  assert.equal(await resolveProjectAccess(prisma, viewer(guest), outside.projectId), 'none')
  await assert.rejects(createProjectForUser(prisma, {
    name: 'New project', organizationId, selectedTeamId: teamId, teamId, userId: guest,
  }), /Team not found/)

  const tickets = async (userId: string) => {
    const visibility = await projectTaskVisibilityFor(prisma, viewer(userId))
    const rows = await prisma.task.findMany({
      where: { organizationId, AND: [projectTaskVisibilityWhere({ ...visibility, includePublicProjects: true })] },
      select: { id: true },
    })
    return rows.map((row) => row.id).sort()
  }
  assert.deepEqual(await tickets(guest), [inside.taskId, team.ownTaskId].sort(),
    'their project and what they made themselves, not the team’s loose tickets')
})

dbTest('an owner changes a guest’s projects or ends their access, and both take effect at once', async t => {
  const team = await guestTeam(t)
  const { prisma, organizationId, teamId, owner, guest, inside } = team
  const second = await prisma.project.create({ data: {
    organizationId, teamId, name: 'Second', visibility: 'protected', members: { create: { userId: owner, role: 'owner' } },
  } }).then((row) => row.id)
  const actor = { requestId: 'req-guest-reach', userId: owner }
  const set = (projectIds: string[], by = owner) => setGuestProjects(prisma, {
    organizationId, teamId, guestUserId: guest, actor: { ...actor, userId: by }, projectIds,
  })
  const viewer: ProjectViewer = { isOrganizationAdmin: false, organizationId, teamId, userId: guest }
  const projects = async () => (await listProjectsForUser(prisma, viewer)).map((row) => row.id)

  assert.deepEqual(await set([inside.projectId, second], guest), { ok: false, reason: 'project_not_shareable' },
    'a guest cannot give themselves a project')
  const changed = await set([second])
  assert.ok(changed.ok)
  assert.deepEqual(changed.projects.map((row) => row.id), [second])
  assert.deepEqual(await projects(), [second])
  assert.equal(await prisma.channelMember.count({ where: { userId: guest, channelId: inside.channelId } }), 0,
    'their rooms go with the project')

  const end = (userId: string) => endGuestAccess(prisma, { organizationId, teamId, userId, actor })
  assert.equal(await end(owner), false, 'a member is not a guest to end')
  assert.equal(await end(guest), true)
  const endedSetup = await prisma.guestSetup.findUniqueOrThrow({
    where: { teamId_userId: { teamId, userId: guest } }, select: { endedStandingId: true },
  })
  assert.ok(endedSetup.endedStandingId)
  await ensureGuestSetup(prisma, { organizationId, teamId, userId: guest,
    standing: { standingId: endedSetup.endedStandingId, clientReference: null } })
  assert.deepEqual(await prisma.guestSetup.findMany({ where: { teamId }, select: { userId: true, standingId: true } }),
    [{ userId: guest, standingId: null }], 'they stay known as a guest, so nothing reads them as a member meanwhile')
  assert.equal(await prisma.projectMember.count({ where: { userId: guest } }), 0)
  assert.deepEqual(await projects(), [])
  assert.deepEqual(await set([inside.projectId]), { ok: false, reason: 'not_a_guest' })
})
