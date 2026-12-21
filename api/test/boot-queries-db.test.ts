import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  agentEntitlementInclude,
  buildAccessibleChannelWhere,
  buildAgentEntitlementWhere,
  listAgentsForUser,
  loadLastMessageAtByThread,
  mapAgentRecord,
} from '@nessie/team-admin'
import { messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin/feed-visibility'

import { joinPublicChannel, listChannelsForUser } from '../src/services/channels.js'
import { listThreadMessages } from '../src/services/message-read-model.js'
import { findThreadForUser, markThreadRead } from '../src/services/message-read-state.js'
import { listUnreadChannelMessages, listUnreadDirectMessages } from '../src/services/unread-direct-messages.js'

/**
 * The reads every admin page load makes — the channel list, the unread DM
 * inbox and the agent list — answer exactly what they answered before their
 * queries were bounded (a thread's last activity apart, which is now what the
 * feed shows), on a fixture built to catch a widened or narrowed
 * rule: messages older than the read cursor, reply threads, another team's
 * room, a private room the viewer is not in, and other people's Personal
 * Assistant DMs. Each result is compared with a plain query as an oracle.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 9, minute))

type Fixture = Awaited<ReturnType<typeof seed>>

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `boot-queries-${suffix}` } })
  const user = (name: string) => prisma.user.create({
    data: { displayName: name, email: `boot-${name}-${suffix}@example.test` },
  })
  const [viewer, other, admin] = await Promise.all([user('viewer'), user('other'), user('admin')])
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, role: 'member', userId: viewer.id },
    { organizationId: organization.id, role: 'member', userId: other.id },
    { organizationId: organization.id, role: 'admin', userId: admin.id },
  ] })
  const team = async (name: string) => {
    const project = await prisma.project.create({ data: { name: `${name} ${suffix}`, organizationId: organization.id,
      visibility: 'public' } })
    const created = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: created.id } })
    await prisma.teamMember.createMany({ data: [viewer, other, admin].map((member) => ({
      role: 'member', teamId: created.id, userId: member.id })) })
    return { projectId: project.id, teamId: created.id }
  }
  const teamA = await team('Team A')
  const teamB = await team('Team B')

  const channel = async (input: {
    members: string[]; name: string; scope: { projectId: string; teamId: string }
    systemChannelType?: 'personal_assistant'; type: 'dm' | 'standard'; visibility: 'private' | 'public'
  }) => {
    const created = await prisma.channel.create({ data: {
      label: input.name,
      organizationId: organization.id,
      projectId: input.scope.projectId,
      teamId: input.scope.teamId,
      type: input.type,
      visibility: input.visibility,
      ...(input.systemChannelType ? { systemChannelType: input.systemChannelType } : {}),
      ...(input.type === 'standard'
        ? { slug: `${input.name}-${suffix.slice(0, 8)}` }
        // A PA home's key is `pa:`-prefixed (`channels_personal_assistant_surface_chk`).
        : { dmKey: `${input.systemChannelType ? 'pa:' : ''}${input.name}:${suffix}` }),
      members: { create: input.members.map((userId) => ({ userId, createdAt: at(-1) })) },
    } })
    const general = await prisma.thread.create({ data: { channelId: created.id, title: 'General', createdAt: at(0) } })
    return { generalId: general.id, id: created.id }
  }
  const publicRoom = await channel({ members: [other.id], name: 'public', scope: teamA, type: 'standard',
    visibility: 'public' })
  const privateRoom = await channel({ members: [other.id, admin.id], name: 'private', scope: teamA,
    type: 'standard', visibility: 'private' })
  const dm = await channel({ members: [viewer.id, other.id], name: 'dm', scope: teamA, type: 'dm',
    visibility: 'private' })
  const otherDm = await channel({ members: [other.id, admin.id], name: 'other-dm', scope: teamA, type: 'dm',
    visibility: 'private' })
  const teamBDm = await channel({ members: [viewer.id, other.id], name: 'team-b-dm', scope: teamB, type: 'dm',
    visibility: 'private' })
  const viewerPaDm = await channel({ members: [viewer.id], name: 'viewer-pa', scope: teamA, type: 'dm',
    visibility: 'private', systemChannelType: 'personal_assistant' })
  const otherPaDm = await channel({ members: [other.id], name: 'other-pa', scope: teamA, type: 'dm',
    visibility: 'private', systemChannelType: 'personal_assistant' })

  const agent = await prisma.agent.create({ data: { name: `Worker ${suffix}`, organizationId: organization.id,
    teamId: teamA.teamId, visibility: 'team' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: publicRoom.id } })
  const pa = await prisma.agent.create({ data: { name: `PA ${suffix}`, organizationId: organization.id,
    agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user' } })
  // A conversation with the agent inside the viewer's DM: its unread counts
  // toward the DM's badge, as every thread of a room does.
  const conversation = await prisma.thread.create({ data: { channelId: dm.id, agentId: agent.id, createdAt: at(1) } })

  const say = (threadId: string, minute: number, extra: Partial<Prisma.MessageUncheckedCreateInput> = {}) =>
    prisma.message.create({ data: { threadId, role: 'user', userId: other.id, content: `m${minute}`,
      createdAt: at(minute), ...extra } })
  // The DM: two roots and a reply before the viewer reads, then more after.
  const oldRoot = await say(dm.generalId, 2)
  await say(dm.generalId, 3)
  await say(dm.generalId, 4, { rootMessageId: oldRoot.id })
  await markThreadRead(prisma, { organizationId: organization.id, teamId: teamA.teamId, threadId: dm.generalId,
    userId: viewer.id })
  await say(dm.generalId, 10)
  await say(dm.generalId, 11, { rootMessageId: oldRoot.id })
  await say(dm.generalId, 12, { userId: viewer.id })
  await say(dm.generalId, 13, { deletedAt: at(14), content: '' })
  const latestConversationMessage = await say(conversation.id, 15, { role: 'assistant', userId: null, agentId: agent.id })
  // Negatives: unread for somebody else, or in another team.
  await say(otherDm.generalId, 16, { userId: admin.id })
  await say(teamBDm.generalId, 17)
  await say(privateRoom.generalId, 18)

  // The agent: older work in the public room, newer work where the viewer
  // cannot look (a private room, another team's DM).
  await say(publicRoom.generalId, 20, { role: 'assistant', userId: null, agentId: agent.id })
  const visibleRun = await prisma.run.create({ data: { agentId: agent.id, threadId: publicRoom.generalId,
    status: 'running', createdAt: at(21) } })
  await prisma.toolCall.create({ data: { runId: visibleRun.id, agentId: agent.id, toolName: 'web_search',
    inputSummary: '', startedAt: at(22) } })
  await say(privateRoom.generalId, 30, { role: 'assistant', userId: null, agentId: agent.id })
  await prisma.run.create({ data: { agentId: agent.id, threadId: privateRoom.generalId, status: 'completed',
    createdAt: at(31) } })
  await say(teamBDm.generalId, 32, { role: 'assistant', userId: null, agentId: agent.id })
  // The Personal Assistant: the viewer's DM is older than another person's.
  await say(viewerPaDm.generalId, 40, { role: 'assistant', userId: null, agentId: pa.id })
  await say(otherPaDm.generalId, 41, { role: 'assistant', userId: null, agentId: pa.id })
  await prisma.run.create({ data: { agentId: pa.id, threadId: otherPaDm.generalId, status: 'running',
    createdAt: at(42) } })

  return { admin, agent, conversation, latestConversationMessage, dm, organization, other, pa,
    privateRoom, publicRoom, teamA, teamB, viewer,
    viewerPaDm: viewerPaDm.id, threads: [
    publicRoom.generalId, privateRoom.generalId, dm.generalId, conversation.id, otherDm.generalId,
    teamBDm.generalId, viewerPaDm.generalId, otherPaDm.generalId,
  ] }
}

const cleanup = async (prisma: PrismaClient, fixture: Fixture) => {
  await prisma.agent.deleteMany({ where: { organizationId: fixture.organization.id } })
  await prisma.organization.delete({ where: { id: fixture.organization.id } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.viewer.id, fixture.other.id, fixture.admin.id] } } })
}

// The newest message the feed shows, said plainly: this fixture's only `system` rows are internal kickoffs.
const newestShownMessageAt = async (prisma: PrismaClient, threadIds: string[]) => {
  const rows = await prisma.$queryRaw<Array<{ thread_id: string; last_message_at: Date }>>(Prisma.sql`
    SELECT m.thread_id AS thread_id, MAX(m.created_at) AS last_message_at
    FROM "messages" m
    WHERE m.thread_id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})
      AND m.deleted_at IS NULL AND m.role <> 'system'
    GROUP BY m.thread_id
  `)
  return new Map(rows.map((row) => [row.thread_id, row.last_message_at.toISOString()]))
}

// The previous statements, verbatim, as oracles.
const legacyLatestUnread = async (prisma: PrismaClient, threadIds: string[], userId: string) => {
  if (threadIds.length === 0) return new Map<string, string>()
  const rows = await prisma.$queryRaw<Array<{ message_id: string; thread_id: string }>>(Prisma.sql`
    SELECT DISTINCT ON (m.thread_id) m.id AS message_id, m.thread_id
    FROM "messages" m
    JOIN threads t ON t.id = m.thread_id
    JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${userId}::uuid
    ${messageReadStateJoins(userId)}
    WHERE m.thread_id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})
      AND ${unreadMessagePredicate(userId)}
    ORDER BY m.thread_id, m.created_at DESC, m.id DESC
  `)
  return new Map(rows.map((row) => [row.thread_id, row.message_id]))
}

type LegacyScope = {
  includeSystemManaged: boolean; includeUnbound: boolean; organizationId: string; teamId: string; userId: string
}

const legacyAgentList = async (prisma: PrismaClient, scope: LegacyScope) => {
  const visibleChannelWhere = buildAccessibleChannelWhere({ includeAllOrgChannels: scope.includeUnbound,
    organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId })
  const agents = await prisma.agent.findMany({
    where: buildAgentEntitlementWhere(scope),
    include: {
      ...agentEntitlementInclude(scope),
      messages: { where: { thread: { channel: visibleChannelWhere } }, orderBy: { createdAt: 'desc' },
        select: { createdAt: true }, take: 1 },
      runs: { include: { toolCalls: { orderBy: { startedAt: 'desc' },
        select: { endedAt: true, startedAt: true, toolName: true }, take: 1 } },
      where: { thread: { channel: visibleChannelWhere } }, orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { createdAt: 'asc' },
  })
  return agents.map(mapAgentRecord)
}

databaseTest('boot reads answer as before, inside the same visibility', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
  })

  await t.test('last activity per thread is the newest message the feed shows: no tombstone, no hidden kickoff', async (subtest) => {
    const kickoff = await prisma.message.create({ data: { threadId: fixture.conversation.id, role: 'system',
      content: 'Check the build.', createdAt: at(50) } })
    subtest.after(async () => { await prisma.message.delete({ where: { id: kickoff.id } }) })
    const latest = await loadLastMessageAtByThread(prisma, fixture.threads)
    assert.deepEqual(latest, await newestShownMessageAt(prisma, fixture.threads))
    assert.equal(latest.get(fixture.dm.generalId), at(12).toISOString(), 'the deleted m13 is not activity')
    assert.equal(latest.get(fixture.conversation.id), at(15).toISOString(), 'the kickoff does not lift it')
  })

  for (const [name, userId] of [['viewer', fixture.viewer.id], ['other', fixture.other.id],
    ['admin', fixture.admin.id]] as const) {
    await t.test(`the ${name}'s unread DM inbox is the channel list's DMs with unread`, async () => {
      const input = { organizationId: fixture.organization.id, teamId: fixture.teamA.teamId, userId }
      const channels = await listChannelsForUser(prisma, userId, fixture.organization.id,
        { selectedTeamId: fixture.teamA.teamId })
      const expected = channels.filter((channel) => channel.type === 'dm' && (channel.unreadCount ?? 0) > 0)
      const latest = await legacyLatestUnread(prisma, expected.map((channel) => channel.defaultThreadId), userId)
      const messages = await prisma.message.findMany({ where: { id: { in: [...latest.values()] } } })
      const items = await listUnreadDirectMessages(prisma, input)
      assert.deepEqual(
        items.map((item) => [item.channelId, item.unreadCount, item.latestMessage.createdAt]).sort(),
        expected.flatMap((channel) => {
          const message = messages.find((row) => row.id === latest.get(channel.defaultThreadId))
          return message ? [[channel.id, channel.unreadCount, message.createdAt.toISOString()]] : []
        }).sort(),
      )
    })
  }

  await t.test('the viewer sees the DM with its replies and conversation, and nothing of others', async () => {
    const items = await listUnreadDirectMessages(prisma, { organizationId: fixture.organization.id,
      teamId: fixture.teamA.teamId, userId: fixture.viewer.id })
    // The DM: m4 (a reply the panel never opened), m10, m11 and the
    // conversation's m15; never the viewer's own m12, the tombstone, or a read
    // root. Their own PA home: its one unread reply. Never another person's DM
    // or PA home, or the DM of another team.
    assert.deepEqual(items.map((item) => [item.channelId, item.unreadCount, item.latestMessage.createdAt]), [
      [fixture.viewerPaDm, 1, at(40).toISOString()],
      [fixture.dm.id, 4, at(11).toISOString()],
    ])
  })

  await t.test('Unread messages tallies the channel list and opens the latest unread conversation', async () => {
    const input = { organizationId: fixture.organization.id, teamId: fixture.teamA.teamId,
      userId: fixture.viewer.id }
    const roomTotal = async () => {
      const channels = await listChannelsForUser(prisma, input.userId, input.organizationId,
        { selectedTeamId: input.teamId })
      return channels.flatMap((channel) => channel.unreadCount ? [[channel.id, channel.unreadCount]] : []).sort()
    }
    const items = await listUnreadChannelMessages(prisma, input)
    assert.deepEqual(items.map((row) => [row.channelId, row.unreadCount]).sort(), await roomTotal())
    assert.equal(items.find((row) => row.channelId === fixture.dm.id)?.href,
      `/channels/${fixture.dm.id}/threads/${fixture.conversation.id}?message=${fixture.latestConversationMessage.id}`)
    assert.ok(!items.some((row) => row.channelId === fixture.publicRoom.id))
    assert.ok(!items.some((row) => row.channelId === fixture.privateRoom.id))

    await markThreadRead(prisma, { ...input, threadId: fixture.dm.generalId })
    const remaining = await listUnreadChannelMessages(prisma, input)
    const dm = remaining.find((row) => row.channelId === fixture.dm.id)
    assert.equal(dm?.latestMessage.createdAt, at(15).toISOString())
    assert.deepEqual(remaining.map((row) => [row.channelId, row.unreadCount]).sort(), await roomTotal())
  })

  await t.test('a public channel counts only conversations with messages after the viewer joins', async () => {
    const input = { organizationId: fixture.organization.id, teamId: fixture.teamA.teamId, userId: fixture.viewer.id }
    const room = await prisma.channel.create({ data: {
      organizationId: input.organizationId, projectId: fixture.teamA.projectId, teamId: input.teamId,
      label: 'General', slug: 'empty-general', type: 'standard', visibility: 'public',
    } })
    const main = await prisma.thread.create({ data: { channelId: room.id, title: 'General', createdAt: at(0) } })
    const conversations = await Promise.all([1, 2].map((minute) => prisma.thread.create({ data: {
      channelId: room.id, agentId: fixture.agent.id, createdAt: at(minute),
      messages: { create: { role: 'assistant', agentId: fixture.agent.id, content: `Update ${minute}`, createdAt: at(minute) } },
    } })))

    const channels = await listChannelsForUser(prisma, input.userId, input.organizationId,
      { selectedTeamId: input.teamId })
    const record = channels.find((channel) => channel.id === room.id)
    assert.equal(record?.defaultThreadId, main.id)
    assert.equal(record?.viewerIsMember, false)
    assert.equal(record?.unreadCount, 0)
    assert.deepEqual(await listUnreadChannelMessages(prisma, input, room.id), [])
    assert.ok(await findThreadForUser(prisma, conversations[0]!.id, input.userId, input.organizationId, input.teamId))
    const joined = await joinPublicChannel(prisma, { ...input, channelId: room.id })
    assert.equal(joined?.viewerIsMember, true)
    assert.equal(joined?.unreadCount, 0)
    assert.deepEqual(await listUnreadChannelMessages(prisma, input, room.id), [])
    const join = await prisma.channelMember.findUniqueOrThrow({
      where: { channelId_userId: { channelId: room.id, userId: input.userId } },
    })
    const afterJoin = (offset: number) => new Date(join.createdAt.getTime() + offset)
    const newMessages = new Map<string, string>()
    for (const [index, thread] of conversations.entries()) {
      const createdAt = afterJoin(index + 1)
      const message = await prisma.message.create({ data: {
        id: '00000000' + randomUUID().slice(8), threadId: thread.id, role: 'assistant', agentId: fixture.agent.id,
        content: `New update ${index + 1}`, createdAt,
      } })
      // The keyset index finds this higher id first. It is the viewer's own
      // message and cannot supply the preview of the unread row it ties.
      await prisma.message.create({ data: {
        id: 'ffffffff' + randomUUID().slice(8), threadId: thread.id, role: 'user', userId: input.userId,
        content: 'Own message', createdAt,
      } })
      newMessages.set(thread.id, message.id)
    }
    assert.deepEqual((await listThreadMessages(prisma, main.id)).data, [])

    const itemHref = (threadId: string) => `/channels/${room.id}/threads/${threadId}?message=${newMessages.get(threadId)}`
    const items = await listUnreadChannelMessages(prisma, input, room.id)
    assert.deepEqual(items.map(({ href, unreadCount, latestMessage }) => [href, unreadCount, latestMessage.content]), [
      [itemHref(conversations[1]!.id), 1, 'New update 2'],
      [itemHref(conversations[0]!.id), 1, 'New update 1'],
    ])
    for (const thread of conversations) {
      assert.ok(await findThreadForUser(prisma, thread.id, input.userId, input.organizationId, input.teamId))
    }
    await markThreadRead(prisma, { ...input, threadId: conversations[1]!.id })
    assert.deepEqual((await listUnreadChannelMessages(prisma, input, room.id)).map(({ href }) => href),
      [itemHref(conversations[0]!.id)])

    await Promise.all(conversations.map((thread) => prisma.message.create({ data: {
      threadId: thread.id, role: 'assistant', agentId: fixture.agent.id, content: 'Restricted update', createdAt: afterJoin(3),
      basisScopes: { create: { organizationId: input.organizationId, scopeType: 'user', scopeId: fixture.other.id } },
    } })))
    const withheld = await listUnreadChannelMessages(prisma, input, room.id)
    assert.deepEqual(withheld.map(({ href, unreadCount, latestMessage }) => [
      href, unreadCount, latestMessage.content, latestMessage.restricted,
    ]), [[`/channels/${room.id}`, 3, '', true]])

    assert.deepEqual(await listUnreadChannelMessages(prisma, input, fixture.privateRoom.id), [])
    assert.deepEqual(await listUnreadChannelMessages(prisma, { ...input, teamId: fixture.teamB.teamId }, room.id), [])
  })

  for (const [name, userId, includeUnbound] of [['viewer', fixture.viewer.id, false],
    ['admin', fixture.admin.id, true]] as const) {
    await t.test(`the ${name}'s agent list reports only activity they can see`, async () => {
      const scope = { includeSystemManaged: true, includeUnbound, organizationId: fixture.organization.id,
        teamId: fixture.teamA.teamId, userId }
      const listed = await listAgentsForUser(prisma, userId, fixture.organization.id, fixture.teamA.teamId,
        includeUnbound, true)
      const legacy = await legacyAgentList(prisma, scope)
      assert.deepEqual(listed, legacy)
    })
  }

  await t.test('the viewer never sees the agent’s private-room run or the PA’s work for another person', async () => {
    const listed = await listAgentsForUser(prisma, fixture.viewer.id, fixture.organization.id,
      fixture.teamA.teamId, false, true)
    const agent = listed.find((row) => row.id === fixture.agent.id)
    assert.equal(agent?.currentToolName, 'web_search')
    assert.equal(agent?.lastActivityAt, at(22).toISOString())
    const pa = listed.find((row) => row.id === fixture.pa.id)
    assert.equal(pa?.currentRunId, undefined)
    assert.equal(pa?.lastActivityAt, at(40).toISOString())
  })
})
