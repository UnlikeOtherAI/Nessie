import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { externalAgentHomeKey, globalAgentHomeKey, groupDmKey, personDmKey } from '@nessie/schemas'

import { ensurePersonalAssistantHome } from '../src/personal-assistant-home.js'
import { ensurePrivateAgentHome } from '../src/private-agent-home.js'
import { agentDirectRoomSql, loadAgentDirectRoom } from '../src/agent-direct-room.js'
import { loadChannelUnreadCount, loadUnreadCountsByThread } from '../src/message-unread.js'
import { loadLastMessageAtByChannel } from '../src/channel-records.js'
import { loadRoomCountedThreadIds } from '../src/room-counted-thread.js'
import { withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * "One place counts" (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D2): in an agent DM a workspace thread adds nothing to the room's unread,
 * recency or badge; every other room counts every thread. The SQL reading of
 * "agent DM" (`agentDirectRoomSql`) agrees with `loadAgentDirectRoom` on every
 * kind of room, including those that look like one structurally and are not.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Room = { kind: string; channelId: string; agentId: string; agentDm: boolean }

const roomsOf = async (prisma: PrismaClient, seed: SourceSeed): Promise<Room[]> => {
  const privateAgent = await prisma.agent.create({ data: { name: 'Mine', role: 'assistant',
    organizationId: seed.organizationId, projectId: seed.projectId, visibility: 'private', ownerUserId: seed.personId } })
  const privateHome = await ensurePrivateAgentHome(prisma, { agentId: privateAgent.id, label: 'Mine',
    organizationId: seed.organizationId, ownerUserId: seed.personId, teamId: seed.teamId })
  const assistant = await prisma.agent.create({ data: { name: 'Personal Assistant', role: 'assistant',
    organizationId: seed.organizationId, agentKind: 'personal_assistant', systemManaged: true,
    surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
  const paHome = await ensurePersonalAssistantHome(prisma, { agentId: assistant.id,
    organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.personId })
  const dm = (label: string, data: Partial<Prisma.ChannelUncheckedCreateInput> & { dmKey: string }) =>
    prisma.channel.create({ data: { label, slug: `${label}-${randomUUID()}`, type: 'dm',
      organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId, ...data } })
  const bind = async (channelId: string, userIds: string[], agentId: string) => {
    await prisma.channelMember.createMany({ data: userIds.map((userId) => ({ channelId, userId })) })
    await prisma.agentBinding.create({ data: { agentId, channelId } })
  }
  const group = await dm('group', { dmKey: groupDmKey({ agentIds: [seed.agentId], organizationId: seed.organizationId,
    teamId: seed.teamId, userIds: [seed.personId, seed.teammateId] }) })
  await bind(group.id, [seed.personId, seed.teammateId], seed.agentId)
  // A group DM the others left: one member and one agent, but its key names no single reader.
  const leftGroup = await dm('left', { dmKey: groupDmKey({ agentIds: [seed.agentId], organizationId: seed.organizationId,
    teamId: seed.teamId, userIds: [seed.personId, seed.adminId] }) })
  await bind(leftGroup.id, [seed.personId], seed.agentId)
  const selfDm = await dm('self', { dmKey: personDmKey({ organizationId: seed.organizationId, teamId: seed.teamId,
    userIds: [seed.personId, seed.personId] }) })
  await bind(selfDm.id, [seed.personId], seed.agentId)
  const external = await dm('external', { systemChannelType: 'external_agent', visibility: 'private', dmKey: externalAgentHomeKey({
    externalTeamId: 'uoa-team', organizationId: seed.organizationId, productSlug: 'deepsignal', userId: seed.personId }) })
  await bind(external.id, [seed.personId], seed.agentId)
  const designer = await prisma.agent.create({ data: { name: 'Designer', role: 'assistant',
    organizationId: seed.organizationId, systemManaged: true, surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user' } })
  const globalHome = await dm('global', { systemChannelType: 'system_agent', visibility: 'private', dmKey: globalAgentHomeKey({
    organizationId: seed.organizationId, slug: 'designer', teamId: seed.teamId, userId: seed.personId }) })
  await bind(globalHome.id, [seed.personId], designer.id)
  // A shared-agent DM whose key names another agent than the one bound.
  const misKeyed = await dm('miskeyed', { dmKey: `${seed.organizationId}:${seed.teamId}:${seed.personId}:agent:${seed.otherAgentId}` })
  await bind(misKeyed.id, [seed.personId], seed.agentId)
  // Unread is counted for a room's members only (`message-unread.ts`): the reader joins the shared room.
  // Every other room above already has them as a member (its creator, or `bind`).
  await prisma.channelMember.create({ data: { channelId: seed.roomId, userId: seed.personId } })
  return [
    { kind: 'shared-agent DM', channelId: seed.dmId, agentId: seed.agentId, agentDm: true },
    { kind: 'private agent home', channelId: privateHome, agentId: privateAgent.id, agentDm: true },
    { kind: 'Personal Assistant', channelId: paHome.channelId, agentId: assistant.id, agentDm: true },
    { kind: 'global agent home', channelId: globalHome.id, agentId: designer.id, agentDm: true },
    { kind: 'group DM with an agent', channelId: group.id, agentId: seed.agentId, agentDm: false },
    { kind: 'group DM the others left', channelId: leftGroup.id, agentId: seed.agentId, agentDm: false },
    { kind: 'self-DM with an agent bound', channelId: selfDm.id, agentId: seed.agentId, agentDm: false },
    { kind: 'external agent DM', channelId: external.id, agentId: seed.agentId, agentDm: false },
    { kind: 'DM keyed to another agent', channelId: misKeyed.id, agentId: seed.agentId, agentDm: false },
    { kind: 'shared room', channelId: seed.roomId, agentId: seed.agentId, agentDm: false },
  ]
}

runDatabaseTest('an agent DM\'s workspace threads count nowhere but in themselves', async () => {
  await withSourceRoom(async (prisma, seed) => {
    for (const room of await roomsOf(prisma, seed)) {
      assert.equal(await loadAgentDirectRoom(prisma, room.channelId) !== null, room.agentDm,
        `${room.kind}: the TypeScript reading`)
      const [sql] = await prisma.$queryRaw<Array<{ dm: boolean }>>(Prisma.sql`
        SELECT ${agentDirectRoomSql(Prisma.sql`${room.channelId}::uuid`)} AS dm`)
      assert.equal(sql?.dm, room.agentDm, `${room.kind}: the SQL reading agrees`)
      const chat = await prisma.thread.create({ data: { channelId: room.channelId, agentId: room.agentId } })
      const workspace = await prisma.thread.create({ data: { channelId: room.channelId, agentId: room.agentId,
        metadata: { triggerId: randomUUID(), taskId: randomUUID() } } })
      const counted = await loadRoomCountedThreadIds(prisma, [chat.id, workspace.id])
      assert.deepEqual([counted.has(chat.id), counted.has(workspace.id)], [true, !room.agentDm], room.kind)

      const before = await loadChannelUnreadCount(prisma, room.channelId, seed.personId)
      const recencyBefore = (await loadLastMessageAtByChannel(prisma, [room.channelId])).get(room.channelId) ?? null
      const late = new Date(Date.now() + 60_000)
      await prisma.message.create({ data: { threadId: workspace.id, role: 'assistant', content: 'news',
        createdAt: late } })
      const after = await loadChannelUnreadCount(prisma, room.channelId, seed.personId)
      assert.equal(after - before, room.agentDm ? 0 : 1, `${room.kind}: the room's unread`)
      const recency = (await loadLastMessageAtByChannel(prisma, [room.channelId])).get(room.channelId) ?? null
      assert.equal(recency === late.toISOString(), !room.agentDm,
        `${room.kind}: the room's recency (was ${recencyBefore})`)
      assert.equal((await loadUnreadCountsByThread(prisma, [workspace.id], seed.personId)).get(workspace.id), 1,
        `${room.kind}: the workspace still counts itself`)
    }
  })
})
