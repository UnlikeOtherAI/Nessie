import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

import { ensureGuestSetup, readGuestProjectIds } from '../src/services/guest-setup.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a guest standing is set up once, from the projects the inviter may share', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `guests-${randomUUID()}` } })
  const users: string[] = []
  t.after(async () => {
    try {
      await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
      // An archived project takes no other change, so it is restored before it leaves its team.
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { archivedAt: null } })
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
  const inviter = await user('Inviter')
  const guest = await user('Guest')
  const newTeam = async (name: string) => {
    const anchor = await prisma.project.create({ data: { organizationId: organization.id, name } })
    const team = await prisma.team.create({ data: { projectId: anchor.id, name } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    return team.id
  }
  const teamId = await newTeam('Team')
  const otherTeamId = await newTeam('Other team')
  const project = (name: string, data: Record<string, unknown> = {}, team = teamId) => prisma.project.create({
    data: { organizationId: organization.id, teamId: team, name, ...data },
  }).then((row) => row.id)
  const open = await project('Open', { visibility: 'public' })
  const inviterOnly = await project('Inviter is a member', { visibility: 'protected' })
  const closed = await project('Inviter is not a member', { visibility: 'protected' })
  const archived = await project('Archived', { visibility: 'public', archivedAt: new Date() })
  const elsewhere = await project('Another team', { visibility: 'public' }, otherTeamId)
  await prisma.projectMember.create({ data: { projectId: inviterOnly, userId: inviter } })

  // What the person held in the team before the guest standing must not come back.
  await prisma.projectMember.create({ data: { projectId: closed, userId: guest } })
  const room = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: closed, teamId, type: 'standard', visibility: 'private',
    label: 'Earlier room', slug: `earlier-${randomUUID().slice(0, 8)}`,
  } })
  await prisma.channelMember.create({ data: { channelId: room.id, userId: guest } })
  // A membership in another team is not this team's to remove.
  await prisma.projectMember.create({ data: { projectId: elsewhere, userId: guest } })

  const reference = randomUUID()
  await prisma.projectGuestInvitation.create({ data: {
    reference, teamId, invitedByUserId: inviter, projectIds: [open, inviterOnly, closed, archived, elsewhere],
  } })
  const setUp = (standingId: string, clientReference: string | null) => ensureGuestSetup(prisma, {
    organizationId: organization.id, teamId, userId: guest, standing: { standingId, clientReference },
  })

  await Promise.all([setUp('invite-1', reference), setUp('invite-1', reference)])
  assert.deepEqual(new Set(await readGuestProjectIds(prisma, { teamId, userId: guest })), new Set([open, inviterOnly]))
  assert.equal(await prisma.projectGuestInvitation.count({ where: { reference } }), 0, 'an invitation is used once')
  assert.equal(await prisma.channelMember.count({ where: { userId: guest, channelId: room.id } }), 0)
  assert.equal(await prisma.projectMember.count({ where: { userId: guest, projectId: elsewhere } }), 1)
  assert.equal((await prisma.guestSetup.findUniqueOrThrow({
    where: { teamId_userId: { teamId, userId: guest } },
  })).standingId, 'invite-1')

  // The same standing is never set up twice: later changes inside it stand.
  await prisma.projectMember.deleteMany({ where: { userId: guest, projectId: open } })
  await setUp('invite-1', reference)
  assert.deepEqual(await readGuestProjectIds(prisma, { teamId, userId: guest }), [inviterOnly])

  // A new standing starts again from its own invitation; one Nessie did not send shares nothing.
  await setUp('invite-2', null)
  assert.deepEqual(await readGuestProjectIds(prisma, { teamId, userId: guest }), [])
  assert.equal(await prisma.projectMember.count({ where: { userId: guest, projectId: elsewhere } }), 1)
})
