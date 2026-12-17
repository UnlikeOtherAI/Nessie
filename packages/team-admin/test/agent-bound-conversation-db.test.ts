import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  AgentSourceConversationError, ensureBoundConversation, openTriggerConversation, resolveAgentDirectRoom,
  type BoundConversationOutcome,
} from '../src/agent-source-conversation.js'
import {
  createSourceTrigger, reportThreadOf, withSourceRoom, type SourceSeed,
} from './agent-source-conversation-fixture.js'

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

const isCode = (code: string) => (error: unknown) => error instanceof AgentSourceConversationError && error.code === code

runDatabaseTest('a trigger conversation opens in the DM person\'s name, titled only for what they set up', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const open = (triggerId: string) => prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId }))
    const mine = await createSourceTrigger(prisma, seed, { name: '  Weekly review  ' })
    const opened = await open(mine.id)
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: opened.threadId } })
    assert.deepEqual([thread.channelId, thread.agentId, thread.startedByUserId, thread.title],
      [seed.dmId, seed.agentId, seed.personId, 'Weekly review'])
    assert.equal((await reportThreadOf(prisma, mine.id)).reportThreadId, opened.threadId, 'stored as its route')
    assert.deepEqual(await open(mine.id), { threadId: opened.threadId, created: false }, 'kept, not reopened')

    // A teammate's team trigger in the person's DM: the name is theirs, the title stays neutral.
    const teammates = await createSourceTrigger(prisma, seed, { name: 'Teammate plan',
      config: { cron: '0 9 * * 1', authorUserId: seed.teammateId } })
    const untitled = await open(teammates.id)
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: untitled.threadId } })).title, null)

    const oneOff = await createSourceTrigger(prisma, seed, { config: { mode: 'once', at: '2099-01-01T00:00:00Z' } })
    await prisma.agentTrigger.update({ where: { id: oneOff.id }, data: { nextRunAt: new Date('2099-01-01') } })
    await assert.rejects(open(oneOff.id), isCode('not_standing'), 'a one-off is not standing')
    const inRoom = await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId,
      targetThreadId: seed.roomThreadId })
    await assert.rejects(open(inRoom.id), isCode('not_agent_direct_room'))
    await assert.rejects(openTriggerConversation(prisma, { triggerId: inRoom.id }), isCode('not_in_transaction'))
  })
})

runDatabaseTest('a mailbox rule\'s conversation is untitled: its name needs live mailbox access', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const rule = await createSourceTrigger(prisma, seed, { type: 'event', name: 'Invoices from Acme', config: {
      createdByUserId: seed.personId,
      mailboxRouting: { accountId: randomUUID(), teamId: seed.teamId, source: 'mailbox' },
    } })
    const opened = await prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId: rule.id }))
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: opened.threadId } })).title, null)
  })
})

/**
 * Hold the trigger's row in a transaction that writes `data` and stays open,
 * and start an opener meanwhile: the opener must wait for it and read what it
 * committed.
 */
const openWhileHeld = async (prisma: PrismaClient, triggerId: string, data: Prisma.AgentTriggerUncheckedUpdateInput) => {
  const held = prisma.$transaction(async (tx) => {
    await tx.agentTrigger.update({ where: { id: triggerId }, data })
    await tx.$executeRaw`SELECT pg_sleep(0.5)`
  }, { timeout: 20_000 })
  await new Promise((resolve) => setTimeout(resolve, 150))
  const opener = prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId }), { timeout: 20_000 })
  const [, opened] = await Promise.allSettled([held, opener])
  return opened
}

runDatabaseTest('the opener reads the route under the trigger\'s lock', async () => {
  await withSourceRoom(async (prisma, seed) => {
    // Two openers at once give one conversation and no orphan thread.
    const both = await createSourceTrigger(prisma, seed)
    const before = await threadsInDm(prisma, seed)
    const first = prisma.$transaction(async (tx) => {
      const result = await openTriggerConversation(tx, { triggerId: both.id })
      await tx.$executeRaw`SELECT pg_sleep(0.5)`
      return result
    }, { timeout: 20_000 })
    await new Promise((resolve) => setTimeout(resolve, 150))
    const second = prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId: both.id }), { timeout: 20_000 })
    const [a, b] = await Promise.all([first, second])
    assert.equal(a.threadId, b.threadId)
    assert.deepEqual([a.created, b.created], [true, false])
    assert.equal(await threadsInDm(prisma, seed), before + 1, 'no orphan thread')

    // A move that commits first is kept.
    const moved = await createSourceTrigger(prisma, seed)
    const kept = await openWhileHeld(prisma, moved.id, { reportThreadId: seed.secondChatId })
    assert.equal(kept.status, 'fulfilled')
    assert.deepEqual(kept.status === 'fulfilled' && kept.value, { threadId: seed.secondChatId, created: false })
    assert.equal((await reportThreadOf(prisma, moved.id)).reportThreadId, seed.secondChatId)

    // A skipWhenEmpty set meanwhile makes it no standing trigger: nothing is opened.
    const quiet = await createSourceTrigger(prisma, seed)
    const threads = await threadsInDm(prisma, seed)
    const refused = await openWhileHeld(prisma, quiet.id,
      { config: { cron: '0 9 * * 1', createdByUserId: seed.personId, skipWhenEmpty: true } })
    assert.equal(refused.status, 'rejected')
    assert.ok(refused.status === 'rejected' && isCode('not_standing')(refused.reason))
    assert.equal(await threadsInDm(prisma, seed), threads, 'no orphan thread')
    assert.equal((await reportThreadOf(prisma, quiet.id)).reportThreadId, null)
  })
})

const conversationOf = (outcome: BoundConversationOutcome) => {
  assert.equal(outcome.outcome, 'conversation')
  return outcome as Extract<BoundConversationOutcome, { outcome: 'conversation' }>
}

runDatabaseTest('a bound conversation is found again, per source, and refuses another team\'s project', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const base = { agentId: seed.agentId, channelId: seed.dmId, personUserId: seed.personId }
    const first = conversationOf(await prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: seed.projectId })))
    const again = await prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: seed.projectId }))
    assert.equal(first.created, true)
    assert.deepEqual(again, { outcome: 'conversation', threadId: first.threadId, created: false })
    const crm = conversationOf(await prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'crm_watches' })))
    assert.notEqual(crm.threadId, first.threadId)
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: first.threadId } })
    assert.deepEqual([thread.agentId, thread.startedByUserId, thread.title], [seed.agentId, seed.personId, null])

    // A caller's mistake throws: another team's project, a room that never was this DM, another person.
    const elsewhere = await prisma.project.findFirstOrThrow({ where: { teams: { some: { id: seed.otherTeamId } } } })
    await assert.rejects(prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, kind: 'project', projectId: elsewhere.id })), isCode('source_outside_room'))
    await assert.rejects(prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, channelId: seed.roomId, kind: 'crm_watches' })), isCode('not_agent_direct_room'))
    await assert.rejects(prisma.$transaction((tx) => ensureBoundConversation(tx,
      { ...base, personUserId: seed.teammateId, kind: 'project', projectId: seed.projectId })), isCode('not_room_person'))
  })
})

runDatabaseTest('a lapsed DM or a project no longer live is a refusal, checked before a binding is handed back',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const base = { agentId: seed.agentId, channelId: seed.dmId, personUserId: seed.personId }
      const ensureProject = () => prisma.$transaction((tx) => ensureBoundConversation(tx,
        { ...base, kind: 'project', projectId: seed.projectId }))
      conversationOf(await ensureProject())
      const refused = (reason: string) => ({ outcome: 'refused', reason })

      await prisma.project.update({ where: { id: seed.projectId }, data: { archivedAt: new Date() } })
      assert.deepEqual(await ensureProject(), refused('source_unavailable'), 'an archived project')
      await prisma.project.update({ where: { id: seed.projectId }, data: { archivedAt: null, deletedAt: new Date() } })
      assert.deepEqual(await ensureProject(), refused('source_unavailable'), 'a deleted project')
      await prisma.project.update({ where: { id: seed.projectId }, data: { deletedAt: null } })

      await prisma.channel.update({ where: { id: seed.dmId }, data: { archivedAt: new Date() } })
      assert.deepEqual(await ensureProject(), refused('room_unavailable'), 'an archived DM')
      await prisma.channel.update({ where: { id: seed.dmId }, data: { archivedAt: null, deletedAt: new Date() } })
      assert.deepEqual(await ensureProject(), refused('room_unavailable'), 'a deleted DM')
      await prisma.channel.update({ where: { id: seed.dmId }, data: { deletedAt: null } })
      // A second agent makes it a group conversation: no longer this agent's DM with one person.
      await prisma.agentBinding.create({ data: { agentId: seed.otherAgentId, channelId: seed.dmId } })
      assert.deepEqual(await ensureProject(), refused('room_unavailable'), 'a DM that gained an agent')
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
    const [a, b] = (await Promise.all([first, second])).map(conversationOf)
    assert.equal(a!.threadId, b!.threadId)
    assert.deepEqual([a!.created, b!.created], [true, false])
    assert.equal(await prisma.agentConversationBinding.count({ where: { channelId: seed.dmId } }), 1)
    assert.equal(await threadsInDm(prisma, seed), before + 1, 'no orphan thread')
  })
})
