import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'

import { DELIVERY_MANAGER_BLUEPRINT } from '../src/global-agent-blueprints.js'
import { ensureGlobalAgentBootstrap } from '../src/global-agent-bootstrap.js'
import { ensurePersonalAssistantHome } from '../src/personal-assistant-home.js'
import { ensurePrivateAgentHome } from '../src/private-agent-home.js'
import {
  ensureBoundConversation, listConversationSources, loadAgentDirectRoom, moveConversationUpdates,
  openTriggerConversation,
} from '../src/agent-source-conversation.js'
import { conversationOf, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * Every kind of agent DM with one person
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → scope): a
 * shared agent's DM, a private agent's home, the Personal Assistant's DM and a
 * global agent's home. Each is in the team it belongs to — never the hidden
 * system team a system home hangs from — and in each a trigger opens its
 * conversation, a project binds, and the person moves updates.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Room = { kind: string; agentId: string; channelId: string; threadId: string }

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
  const global = await ensureGlobalAgentBootstrap(prisma, { blueprint: DELIVERY_MANAGER_BLUEPRINT,
    organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.personId })
  const homeThread = async (channelId: string) => (await prisma.thread.create({ data: { channelId,
    agentId: (await prisma.agentBinding.findFirstOrThrow({ where: { channelId } })).agentId,
    startedByUserId: seed.personId, title: 'Chat' } })).id
  return [
    { kind: 'shared-agent DM', agentId: seed.agentId, channelId: seed.dmId, threadId: seed.chatId },
    { kind: 'private agent home', agentId: privateAgent.id, channelId: privateHome,
      threadId: await homeThread(privateHome) },
    { kind: 'Personal Assistant', agentId: assistant.id, channelId: paHome.channelId,
      threadId: await homeThread(paHome.channelId) },
    { kind: 'global agent home', agentId: global.agentId, channelId: global.channelId,
      threadId: await homeThread(global.channelId) },
  ]
}

runDatabaseTest('every kind of agent DM is in its own team, and opens, binds and moves', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const actor = { userId: seed.personId, organizationId: seed.organizationId, teamId: seed.teamId }
    for (const room of await roomsOf(prisma, seed)) {
      const loaded = await loadAgentDirectRoom(prisma, room.channelId)
      assert.deepEqual(loaded && [loaded.agentId, loaded.personUserId, loaded.teamId],
        [room.agentId, seed.personId, seed.teamId], `${room.kind}: the room's own team, not a system team`)

      const trigger = await prisma.agentTrigger.create({ data: { agentId: room.agentId, type: 'scheduled',
        name: `Review ${room.kind}`, targetChannelId: room.channelId, targetThreadId: room.threadId,
        config: { cron: '0 9 * * 1', authorUserId: seed.personId } as Prisma.InputJsonValue } })
      const opened = await prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId: trigger.id }))
      const conversation = await prisma.thread.findUniqueOrThrow({ where: { id: opened.threadId } })
      assert.deepEqual([conversation.channelId, conversation.startedByUserId, conversation.title],
        [room.channelId, seed.personId, `Review ${room.kind}`], room.kind)

      const bound = conversationOf(await prisma.$transaction((tx) => ensureBoundConversation(tx, {
        agentId: room.agentId, channelId: room.channelId, personUserId: seed.personId, kind: 'project',
        projectId: seed.projectId })))
      assert.equal(bound.created, true, room.kind)

      const moved = await prisma.$transaction((tx) => moveConversationUpdates(tx, { actor,
        from: { threadId: opened.threadId }, to: { threadId: bound.threadId } }))
      assert.equal(moved.kind, 'moved', room.kind)
      const listed = await listConversationSources(prisma, { viewer: actor, threadId: bound.threadId })
      assert.deepEqual(listed?.map((source) => source.kind).sort(), ['project', 'schedule'], room.kind)
    }
  })
})

runDatabaseTest('an archived room, a deleted agent and a deleted room are not agent DMs', async () => {
  await withSourceRoom(async (prisma, seed) => {
    assert.notEqual(await loadAgentDirectRoom(prisma, seed.dmId), null)
    await prisma.channel.update({ where: { id: seed.dmId }, data: { archivedAt: new Date() } })
    assert.equal(await loadAgentDirectRoom(prisma, seed.dmId), null, 'archived')
    await prisma.channel.update({ where: { id: seed.dmId }, data: { archivedAt: null } })
    await prisma.agent.update({ where: { id: seed.agentId }, data: { deletedAt: new Date() } })
    assert.equal(await loadAgentDirectRoom(prisma, seed.dmId), null, 'deleted agent')
    await prisma.agent.update({ where: { id: seed.agentId }, data: { deletedAt: null } })
    await prisma.channel.update({ where: { id: seed.dmId }, data: { deletedAt: new Date() } })
    assert.equal(await loadAgentDirectRoom(prisma, seed.dmId), null, 'deleted room')
  })
})
