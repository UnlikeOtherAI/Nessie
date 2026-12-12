import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConversationForUser } from '@nessie/team-admin'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { readChannelForViewer, readChannelRoster } from '../src/services/channel-directory.js'
import { listChannelsForUser, joinPublicChannel } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { createClientsActivityFixture } from './support/clients-activity-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Clients activity opens without joining and closes with the owning team access', async (t) => {
  const fixture = await createClientsActivityFixture()
  t.after(fixture.close)
  const { app, endpoint, message, org, prisma, room, team, thread, user, viewer } = fixture
  const helpers = createRequestHelpers(prisma)
  const url = `/api/v1/messaging/threads/${thread.id}/messages`
  const read = await app.inject({ method: 'GET', url })
  assert.equal(read.statusCode, 200, read.body)
  assert.equal(read.json().data[0].content, message.content)
  const entry = await readChannelForViewer(prisma, viewer, room.id)
  assert.equal(entry?.access, 'full')
  assert.equal(entry?.access === 'full' && entry.channel.viewerIsMember, true, 'nothing to join')
  assert.equal(entry?.access === 'full' && entry.channel.viewerCanPost, false, 'a reader cannot steer the agent')
  assert.equal((await app.inject({ method: 'POST', url, payload: { content: 'Please send a reply' } })).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${room.id}/members` })).statusCode, 200)
  assert.equal(await prisma.channelMember.count({ where: { channelId: room.id } }), 0)
  const ordinary = await prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: team.projectId,
    label: 'General', slug: 'general', visibility: 'public',
  } })
  assert.equal((await listChannelsForUser(prisma, user.id, org.id, { selectedTeamId: team.id }))
    .some((channel) => channel.id === ordinary.id), true, 'ordinary public channels still list')
  assert.equal((await listChannelsForUser(prisma, user.id, org.id, { selectedTeamId: team.id }))
    .some((channel) => channel.id === room.id), false, 'system activity never leaks into Channels')
  assert.equal(await joinPublicChannel(prisma, { ...viewer, channelId: room.id }), null)
  assert.equal(await helpers.canAccessChannelRealtimeEvent({ ...viewer, channelId: room.id }), true)
  await prisma.commsEndpointGrant.create({ data: {
    endpointId: endpoint.id, userId: user.id, role: 'responder', grantedByUserId: user.id,
  } })
  const responderEntry = await readChannelForViewer(prisma, viewer, room.id)
  assert.equal(responderEntry?.access === 'full' && responderEntry.channel.viewerCanPost, true)
  await prisma.commsEndpointGrant.deleteMany({ where: { endpointId: endpoint.id } })
  const revokedResponder = await readChannelForViewer(prisma, viewer, room.id)
  assert.equal(revokedResponder?.access === 'full' && revokedResponder.channel.viewerCanPost, false)
  await prisma.channel.update({ where: { id: room.id }, data: { deletedAt: new Date() } })
  assert.equal(await findThreadForUser(prisma, thread.id, user.id, org.id, team.id), null)
  assert.equal(await helpers.canAccessChannelRealtimeEvent({ ...viewer, channelId: room.id }), false)
  assert.equal(await readChannelRoster(prisma, viewer, room.id), null, 'deleted activity has no roster')
  await prisma.channel.update({ where: { id: room.id }, data: { deletedAt: null } })

  const otherProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Other team' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: user.id } })
  assert.equal(await findThreadForUser(prisma, thread.id, user.id, org.id, otherTeam.id), null)
  assert.equal(await readChannelForViewer(prisma, { ...viewer, teamId: otherTeam.id }, room.id), null)
  assert.equal(await readChannelRoster(prisma, { ...viewer, teamId: otherTeam.id }, room.id), null)
  assert.equal(await helpers.canAccessChannelRealtimeEvent({
    ...viewer, teamId: otherTeam.id, channelId: room.id,
  }), false)
  assert.equal(await loadConversationForUser(prisma, { ...viewer, threadId: thread.id }), null,
    'a General thread without an agent is a room, not an agent conversation')
  const agent = await prisma.agent.create({ data: {
    organizationId: org.id, teamId: team.id, name: 'Support agent', visibility: 'team',
  } })
  const conversationThread = await prisma.thread.create({ data: {
    channelId: room.id, agentId: agent.id, title: 'Customer support',
  } })
  const conversation = await loadConversationForUser(prisma, { ...viewer, threadId: conversationThread.id })
  assert.equal(conversation?.id, conversationThread.id, 'the Clients activity deep link opens its agent conversation')

  // Even a legacy Join must never bypass the resource's current audience.
  await prisma.channelMember.create({ data: { channelId: room.id, userId: user.id } })
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${room.id}/members` })).statusCode, 404)
  assert.equal(await readChannelForViewer(prisma, viewer, room.id), null)
  assert.equal(await helpers.canAccessChannelRealtimeEvent({ ...viewer, channelId: room.id }), false)
})
