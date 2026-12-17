import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { GuestReach } from '@nessie/db'
import { createChannelForUser } from '@nessie/team-admin'

import { createChannelViewerAccess } from '../src/services/channel-viewer-access.js'
import { joinPublicChannel, listChannelsForUser } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A project guest's rooms against a real database
 * (docs/plans/2026-12-17-project-guests): the ordinary rooms of their projects
 * that are public or theirs, never another project's public room, a protected
 * room they are not in, or a direct message filed in their project.
 */
dbTest('a guest lists, opens, joins and creates only the rooms of their projects', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `guest-rooms-${randomUUID()}` } })
  const users: string[] = []
  t.after(async () => {
    try {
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
  const project = (name: string) => prisma.project.create({
    data: { organizationId: organization.id, teamId: team.id, name, visibility: 'public' },
  }).then((row) => row.id)
  const shared = await project('Shared')
  const other = await project('Other')
  await prisma.projectMember.create({ data: { projectId: shared, userId: guest } })
  const reach: GuestReach = { kind: 'projects', teamId: team.id, projectIds: [shared] }

  const room = async (label: string, projectId: string, visibility: 'public' | 'protected', extra = {}) => {
    const channel = await prisma.channel.create({ data: {
      organizationId: organization.id, projectId, teamId: team.id, visibility, label,
      slug: `${label.toLowerCase().replace(/\W+/g, '-')}-${randomUUID().slice(0, 8)}`, ...extra,
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
    return { id: channel.id, threadId: thread.id }
  }
  const open = await room('Open', shared, 'public')
  const mine = await room('Mine', shared, 'protected')
  await prisma.channelMember.create({ data: { channelId: mine.id, userId: guest } })
  const locked = await room('Locked', shared, 'protected')
  const elsewhere = await room('Elsewhere', other, 'public')
  const direct = await room('Direct', shared, 'public', { type: 'dm', dmKey: `dm:${randomUUID()}` })
  await prisma.channelMember.createMany({ data: [{ channelId: direct.id, userId: guest },
    { channelId: direct.id, userId: owner }] })

  const listed = await listChannelsForUser(prisma, guest, organization.id, { selectedTeamId: reach })
  assert.deepEqual(listed.map((row) => row.id).sort(), [open.id, mine.id].sort())

  const thread = (id: string) => findThreadForUser(prisma, id, guest, organization.id, reach)
  assert.ok(await thread(open.threadId))
  assert.ok(await thread(mine.threadId))
  for (const hidden of [locked, elsewhere, direct]) {
    assert.equal(await thread(hidden.threadId), null, 'another project, a closed room or a direct message')
  }
  const { getVisibleChannel } = createChannelViewerAccess(prisma)
  assert.ok(await getVisibleChannel(guest, organization.id, open.id, reach))
  assert.equal(await getVisibleChannel(guest, organization.id, elsewhere.id, reach), null)
  assert.equal(await getVisibleChannel(guest, organization.id, direct.id, reach), null)

  const join = (channelId: string) => joinPublicChannel(prisma, {
    userId: guest, organizationId: organization.id, teamId: reach, channelId,
  })
  assert.equal((await join(open.id))?.id, open.id)
  assert.equal(await join(elsewhere.id), null)
  assert.equal(await prisma.channelMember.count({ where: { channelId: elsewhere.id, userId: guest } }), 0)

  const create = (input: { projectId?: string; scope?: 'standalone' }) => createChannelForUser(prisma, {
    isOrganizationAdmin: false, label: `Guest room ${randomUUID().slice(0, 6)}`, organizationId: organization.id,
    selectedTeamId: reach, teamId: team.id, userId: guest, visibility: 'public', ...input,
  })
  const created = await create({ projectId: shared })
  assert.equal(created?.projectId, shared)
  assert.equal(await create({ projectId: other }), null, 'not in a project they were not given')
  assert.equal(await create({ scope: 'standalone' }), null, 'not a room outside any project')
})
