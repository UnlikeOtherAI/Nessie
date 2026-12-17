import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import {
  listProjectsForUser,
  projectTaskVisibilityFor,
  projectTaskVisibilityWhere,
  resolveProjectAccess,
  type ProjectViewer,
} from '@nessie/team-admin'

import { endGuestAccess, setGuestProjects } from '../src/services/project-guest-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A project guest's reach against a real database
 * (docs/plans/2026-12-17-project-guests): only the projects they are in, even
 * where every member of the team reads more (a public project, projectless
 * tickets); and an owner changing or ending that reach.
 */
dbTest('a guest reads only their projects, and an owner changes or ends them', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `guest-reach-${randomUUID()}` } })
  const users: string[] = []
  t.after(async () => {
    try {
      await prisma.task.deleteMany({ where: { organizationId: organization.id } })
      await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: users } } })
    } finally { await prisma.$disconnect() }
  })
  const user = async (name: string) => {
    const created = await prisma.user.create({ data: { displayName: name, email: `${randomUUID()}@example.test` } })
    users.push(created.id)
    return created.id
  }
  const owner = await user('Owner')
  const guest = await user('Guest')
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Team' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Team' } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const project = (name: string, visibility: 'public' | 'protected') => prisma.project.create({
    data: { organizationId: organization.id, teamId: team.id, name, visibility },
  }).then((row) => row.id)
  const shared = await project('Shared', 'protected')
  const open = await project('Open to the team', 'public')
  const second = await project('Second', 'protected')
  for (const projectId of [shared, open, second]) {
    await prisma.projectMember.create({ data: { projectId, userId: owner, role: 'owner' } })
  }
  await prisma.projectMember.create({ data: { projectId: shared, userId: guest } })
  await prisma.guestSetup.create({ data: { teamId: team.id, userId: guest, standingId: 'invite-1' } })

  const guestViewer = (projectIds: string[]): ProjectViewer => ({
    isOrganizationAdmin: false, organizationId: organization.id, teamId: NO_SELECTED_TEAM_ID, userId: guest,
    reach: { kind: 'projects', teamId: team.id, projectIds },
  })
  const listed = await listProjectsForUser(prisma, guestViewer([shared]))
  assert.deepEqual(listed.map((row) => row.id), [shared], 'a public project of the team is not theirs')
  assert.equal(await resolveProjectAccess(prisma, guestViewer([shared]), shared), 'full')
  assert.equal(await resolveProjectAccess(prisma, guestViewer([shared]), open), 'none')

  const ticket = (projectId: string | null) => prisma.task.create({ data: {
    organizationId: organization.id, title: 'Ticket', status: 'inbox',
    ...(projectId ? { projectId } : { teamId: team.id }), ownerUserId: guest,
  } }).then((row) => row.id)
  const inShared = await ticket(shared)
  await ticket(open)
  await ticket(null)
  const visibility = await projectTaskVisibilityFor(prisma, guestViewer([shared]))
  const readable = await prisma.task.findMany({
    where: { organizationId: organization.id,
      AND: [projectTaskVisibilityWhere({ ...visibility, includePublicProjects: true })] },
    select: { id: true },
  })
  assert.deepEqual(readable.map((row) => row.id), [inShared], 'not even the tickets they own outside their projects')

  const actor = { requestId: 'req-guest-reach', userId: owner }
  const set = (projectIds: string[], by = owner) => setGuestProjects(prisma, {
    organizationId: organization.id, teamId: team.id, guestUserId: guest,
    actor: { ...actor, userId: by }, projectIds,
  })
  const room = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: shared, teamId: team.id, type: 'standard', visibility: 'private',
    label: 'Room', slug: `room-${randomUUID().slice(0, 8)}`,
  } })
  await prisma.channelMember.create({ data: { channelId: room.id, userId: guest } })

  assert.deepEqual(await set([shared, second], guest), { ok: false, reason: 'project_not_shareable' })
  const changed = await set([second])
  assert.ok(changed.ok)
  assert.deepEqual(changed.projects.map((row) => row.id), [second])
  assert.equal(await prisma.channelMember.count({ where: { userId: guest, channelId: room.id } }), 0,
    'their rooms go with the project')

  assert.equal(await endGuestAccess(prisma, { organizationId: organization.id, teamId: team.id, userId: owner, actor }),
    false, 'a member is not a guest to end')
  assert.equal(await endGuestAccess(prisma, { organizationId: organization.id, teamId: team.id, userId: guest, actor }),
    true)
  assert.equal(await prisma.guestSetup.count({ where: { teamId: team.id, userId: guest } }), 0)
  assert.equal(await prisma.projectMember.count({ where: { userId: guest } }), 0)
  assert.deepEqual(await set([shared]), { ok: false, reason: 'not_a_guest' })
})
