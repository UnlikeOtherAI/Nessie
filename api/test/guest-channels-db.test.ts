import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  ChannelTeamAccessError, createChannelForUser, loadConversationForUser, loadTicketWorkThreadGate,
} from '@nessie/team-admin'

import { createChannelViewerAccess } from '../src/services/channel-viewer-access.js'
import { joinPublicChannel, listChannelsForUser } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { guestTeam } from './guest-team-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a guest opens named threads through the same room and work checks as a member', async t => {
  const { prisma, organizationId, teamId, guest, inside, outside, ownDirect } = await guestTeam(t)
  const viewer = { organizationId, teamId, userId: guest }
  for (const room of [inside, outside]) {
    const thread = await prisma.thread.create({ data: {
      channelId: room.channelId, agentId: room.agentId, title: 'Project conversation',
    } })
    const input = { ...viewer, threadId: thread.id }
    const conversation = await loadConversationForUser(prisma, input)
    const access = await loadTicketWorkThreadGate(prisma, { ...input, channelId: room.channelId })
    if (room === inside) {
      assert.equal(conversation?.channel.id, inside.channelId)
      assert.equal(access, null, 'a readable ordinary conversation')
      assert.equal(await loadTicketWorkThreadGate(prisma, { ...input, channelId: ownDirect.channelId }), undefined,
        'another readable room cannot stand in for this one')
    } else {
      assert.equal(conversation, null)
      assert.equal(access, undefined, 'outside the projects shared with this guest')
    }
  }
})

/**
 * A guest's rooms against a real database (docs/standards/project-guests.md):
 * the rooms of their projects by the ordinary rules, and their own direct
 * messages; never another project's public room, the team's shared rooms, a
 * closed room they are not in, or other people's direct messages.
 */
dbTest('a guest lists, opens, joins and creates rooms in their projects, and has direct messages', async t => {
  const team = await guestTeam(t)
  const { prisma, organizationId, teamId, guest, inside, outside } = team
  const listed = await listChannelsForUser(prisma, guest, organizationId, { selectedTeamId: teamId })
  assert.deepEqual(listed.map((row) => row.id).sort(), [inside.channelId, team.ownDirect.channelId].sort())
  assert.equal(listed.find((row) => row.id === team.ownDirect.channelId)?.projectName, 'Direct messages',
    'a direct chat never names the project its row sits in')

  const { getVisibleChannel } = createChannelViewerAccess(prisma)
  for (const room of [inside, team.ownDirect]) {
    assert.ok(await findThreadForUser(prisma, room.threadId, guest, organizationId, teamId))
    assert.ok(await getVisibleChannel(guest, organizationId, room.channelId, teamId))
  }
  for (const hidden of [outside, team.general, team.direct, team.closedRoom]) {
    assert.equal(await findThreadForUser(prisma, hidden.threadId, guest, organizationId, teamId), null)
    assert.equal(await getVisibleChannel(guest, organizationId, hidden.channelId, teamId), null)
  }

  const join = (channelId: string) => joinPublicChannel(prisma, { userId: guest, organizationId, teamId, channelId })
  await prisma.channelMember.deleteMany({ where: { channelId: inside.channelId, userId: guest } })
  assert.equal((await join(inside.channelId))?.id, inside.channelId)
  for (const hidden of [outside, team.general]) {
    assert.equal(await join(hidden.channelId), null)
    assert.equal(await prisma.channelMember.count({ where: { channelId: hidden.channelId, userId: guest } }), 0)
  }

  const create = (input: { projectId?: string; scope?: 'standalone' }) => createChannelForUser(prisma, {
    isOrganizationAdmin: false, label: `guest-room-${randomUUID().slice(0, 6)}`, organizationId,
    selectedTeamId: teamId, teamId, userId: guest, visibility: 'public', ...input,
  })
  assert.equal((await create({ projectId: inside.projectId }))?.projectId, inside.projectId)
  await assert.rejects(create({ projectId: outside.projectId }), ChannelTeamAccessError)
  await assert.rejects(create({ scope: 'standalone' }), ChannelTeamAccessError,
    'a room outside every project would be one they cannot open')
})
