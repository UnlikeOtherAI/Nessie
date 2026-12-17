import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  AgentSourceConversationError, ensureBoundConversation, openTriggerConversation, resolveAgentDirectRoom,
} from '../src/agent-source-conversation.js'
import { withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * Finding and opening a source's conversation in an agent DM
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Data): only in
 * one agent's DM with one person, in that person's name, and under a lock so
 * two first reports open one conversation and leave no orphan thread.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const threadsInDm = (prisma: PrismaClient, seed: SourceSeed) =>
  prisma.thread.count({ where: { channelId: seed.dmId } })

runDatabaseTest('the agent direct room is the shared-agent DM with its person, and nothing else', async () => {
  await withSourceRoom(async (prisma, seed) => {
    assert.deepEqual(await resolveAgentDirectRoom(prisma, { channelId: seed.dmId, agentId: seed.agentId }),
      { personUserId: seed.personId })
    assert.equal(await resolveAgentDirectRoom(prisma, { channelId: seed.dmId, agentId: seed.otherAgentId }), null)
    assert.equal(await resolveAgentDirectRoom(prisma, { channelId: seed.roomId, agentId: seed.agentId }), null,
      'a shared room is not one')
    // A second agent in the DM makes it a group conversation.
    await prisma.agentBinding.create({ data: { agentId: seed.otherAgentId, channelId: seed.dmId } })
    assert.equal(await resolveAgentDirectRoom(prisma, { channelId: seed.dmId, agentId: seed.agentId }), null)
  })
})

runDatabaseTest('a trigger conversation opens in the DM person\'s name, and only there', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const opened = await prisma.$transaction((tx) => openTriggerConversation(tx, {
      agentId: seed.agentId, channelId: seed.dmId, name: '  Weekly review  ', personUserId: seed.personId,
    }))
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: opened.threadId } })
    assert.deepEqual([thread.channelId, thread.agentId, thread.startedByUserId, thread.title],
      [seed.dmId, seed.agentId, seed.personId, 'Weekly review'])
    const untitled = await prisma.$transaction((tx) => openTriggerConversation(tx, {
      agentId: seed.agentId, channelId: seed.dmId, name: null, personUserId: seed.personId,
    }))
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: untitled.threadId } })).title, null)

    for (const [input, code] of [
      [{ channelId: seed.roomId, personUserId: seed.personId }, 'not_agent_direct_room'],
      [{ channelId: seed.dmId, personUserId: seed.teammateId }, 'not_room_person'],
    ] as const) {
      await assert.rejects(prisma.$transaction((tx) => openTriggerConversation(tx, {
        agentId: seed.agentId, name: null, ...input,
      })), (error: unknown) => error instanceof AgentSourceConversationError && error.code === code)
    }
  })
})

runDatabaseTest('a bound conversation is found again, per source, and refuses another team\'s project', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const base = { agentId: seed.agentId, channelId: seed.dmId, personUserId: seed.personId }
    const first = await prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: seed.projectId }))
    const again = await prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: seed.projectId }))
    assert.equal(first.created, true)
    assert.deepEqual(again, { threadId: first.threadId, created: false })
    const crm = await prisma.$transaction((tx) => ensureBoundConversation(tx, { ...base, kind: 'crm_watches' }))
    assert.notEqual(crm.threadId, first.threadId)
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: first.threadId } })
    assert.deepEqual([thread.agentId, thread.startedByUserId, thread.title], [seed.agentId, seed.personId, null])

    const elsewhere = await prisma.project.findFirstOrThrow({ where: { teams: { some: { id: seed.otherTeamId } } } })
    await assert.rejects(prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: elsewhere.id })),
    (error: unknown) => error instanceof AgentSourceConversationError && error.code === 'source_outside_room')
    await assert.rejects(prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, channelId: seed.roomId, kind: 'crm_watches' })),
    (error: unknown) => error instanceof AgentSourceConversationError && error.code === 'not_agent_direct_room')
  })
})

runDatabaseTest('ensureBoundConversation refuses a client outside a transaction', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await assert.rejects(ensureBoundConversation(prisma, { agentId: seed.agentId, channelId: seed.dmId,
      personUserId: seed.personId, kind: 'newsletter_subscribers' }),
    (error: unknown) => error instanceof AgentSourceConversationError && error.code === 'not_in_transaction')
  })
})

runDatabaseTest('two first reports at once open one conversation and leave no orphan thread', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const before = await threadsInDm(prisma, seed)
    const input = { agentId: seed.agentId, channelId: seed.dmId, personUserId: seed.personId,
      kind: 'newsletter_subscribers' as const }
    // The first holds its transaction open after creating, so the second runs
    // its whole find-or-create while the first is uncommitted.
    const first = prisma.$transaction(async (tx) => {
      const result = await ensureBoundConversation(tx, input)
      await tx.$executeRaw`SELECT pg_sleep(0.5)`
      return result
    }, { timeout: 20_000 })
    await new Promise((resolve) => setTimeout(resolve, 150))
    const second = prisma.$transaction((tx) => ensureBoundConversation(tx, input), { timeout: 20_000 })
    const [a, b] = await Promise.all([first, second])
    assert.equal(a.threadId, b.threadId)
    assert.deepEqual([a.created, b.created], [true, false])
    assert.equal(await prisma.agentConversationBinding.count({ where: { channelId: seed.dmId } }), 1)
    assert.equal(await threadsInDm(prisma, seed), before + 1, 'no orphan thread')
  })
})
