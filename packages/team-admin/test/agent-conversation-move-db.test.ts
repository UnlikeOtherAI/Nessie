import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  ensureBoundConversation, listConversationSources, moveConversationUpdates, type MoveConversationActor,
  type MoveConversationUpdatesOutcome,
} from '../src/agent-source-conversation.js'
import { createSourceTrigger, reportThreadOf, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * "Move this to another conversation"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3): one write,
 * by the DM's own person only, into an ordinary conversation of the same DM
 * with the same agent, carrying sources the person may not read (named by
 * kind), never a `skipWhenEmpty` schedule, and never a new rule.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const personOf = (seed: SourceSeed, userId = seed.personId, teamId = seed.teamId): MoveConversationActor =>
  ({ userId, organizationId: seed.organizationId, teamId })

const move = (prisma: PrismaClient, input: Parameters<typeof moveConversationUpdates>[1]) =>
  prisma.$transaction((tx) => moveConversationUpdates(tx, input))

const refusal = (outcome: MoveConversationUpdatesOutcome) => outcome.kind === 'refused' ? outcome.reason : null

runDatabaseTest('the person moves everything that reports into a chat, in one write, with no new revision', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await createSourceTrigger(prisma, seed, { name: 'Model review' })
    const oneOff = await createSourceTrigger(prisma, seed, { name: 'Remind me',
      config: { mode: 'once', at: '2099-01-01T09:00:00.000Z', createdByUserId: seed.personId } })
    await prisma.agentTrigger.update({ where: { id: oneOff.id }, data: { nextRunAt: new Date('2099-01-01') } })
    const elsewhere = await createSourceTrigger(prisma, seed, { name: 'Stays', targetThreadId: seed.secondChatId })
    const bound = await prisma.$transaction((tx) => ensureBoundConversation(tx, { agentId: seed.agentId,
      channelId: seed.dmId, personUserId: seed.personId, kind: 'crm_watches' }))
    await prisma.agentConversationBinding.updateMany({ where: { threadId: bound.threadId },
      data: { threadId: seed.chatId } })
    const before = await reportThreadOf(prisma, own.id)

    const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new',
      title: 'Model reviews' })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    assert.equal(outcome.created, true)
    assert.deepEqual(outcome.moved.map((source) => String(source.name)).sort(), ['Model review', 'Remind me', 'null'])
    const created = await prisma.thread.findUniqueOrThrow({ where: { id: outcome.threadId } })
    assert.deepEqual([created.channelId, created.agentId, created.startedByUserId, created.title],
      [seed.dmId, seed.agentId, seed.personId, 'Model reviews'])

    const after = await reportThreadOf(prisma, own.id)
    assert.equal(after.reportThreadId, outcome.threadId)
    assert.equal(after.targetThreadId, seed.chatId, 'the target, where it was approved, stays')
    assert.equal(after.launchRevision, before.launchRevision, 'a move is not a new rule')
    assert.equal((await reportThreadOf(prisma, oneOff.id)).reportThreadId, outcome.threadId)
    assert.equal((await reportThreadOf(prisma, elsewhere.id)).reportThreadId, null, 'another chat\'s source stays')
    assert.equal((await prisma.agentConversationBinding.findFirstOrThrow({ where: { channelId: seed.dmId } }))
      .threadId, outcome.threadId)

    const sources = await listConversationSources(prisma, { viewer: personOf(seed), threadId: outcome.threadId })
    assert.equal(sources?.length, 3)
  })
})

runDatabaseTest('only the DM\'s own person may move, in their own team', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const admin = { ...personOf(seed, seed.adminId), isOrganizationAdmin: true }
    for (const actor of [personOf(seed, seed.teammateId), admin, personOf(seed, seed.personId, seed.otherTeamId)]) {
      const outcome = await move(prisma, { actor, from: { threadId: seed.chatId }, to: 'new' })
      assert.equal(refusal(outcome), 'not_found', actor.userId)
      const named = await move(prisma, { actor, from: { sourceIds: [trigger.id] }, to: { threadId: seed.secondChatId } })
      assert.equal(refusal(named), 'not_found')
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
    assert.equal(await listConversationSources(prisma, { viewer: personOf(seed, seed.teammateId),
      channelId: seed.dmId }), null)
  })
})

runDatabaseTest('every destination that is not an ordinary conversation of this DM is refused, with its reason', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const thread = (data: Partial<Prisma.ThreadUncheckedCreateInput>) =>
      prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId, ...data } })
    const mailbox = await prisma.channel.create({ data: { label: 'Mailbox', slug: `mailbox-${seed.dmId}`,
      organizationId: seed.organizationId,
      projectId: seed.projectId, teamId: seed.teamId, systemChannelType: 'agent_email' } })
    const destinations: Array<[string, string]> = [
      [seed.generalId, 'general'],
      [(await thread({ metadata: { taskId: seed.projectId, triggerId: trigger.id } })).id, 'workspace'],
      [(await thread({ metadata: { pageId: seed.projectId, triggerId: trigger.id } })).id, 'workspace'],
      [(await thread({ metadata: { personalSmsKey: 'k' } })).id, 'sms'],
      [(await thread({ metadata: { personalSmsInboxKey: 'k' } })).id, 'sms'],
      [(await thread({ metadata: { personalGuestBookingRequestId: 'k' } })).id, 'booking'],
      [(await prisma.thread.create({ data: { channelId: mailbox.id, agentId: seed.agentId } })).id, 'other_room'],
      [seed.roomThreadId, 'other_room'],
      [(await thread({ agentId: seed.otherAgentId })).id, 'other_agent'],
      [seed.chatId, 'same_conversation'],
      ['00000000-0000-4000-8000-000000000000', 'destination_not_found'],
    ]
    for (const [threadId, reason] of destinations) {
      const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: { threadId } })
      assert.equal(refusal(outcome), reason, threadId)
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'nothing moved')
    const ordinary = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: seed.secondChatId } })
    assert.equal(ordinary.kind, 'moved')
  })
})

runDatabaseTest('a skipWhenEmpty schedule never moves: refused when named, kept behind when swept', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const skip = await createSourceTrigger(prisma, seed, { name: 'Inbox sweep',
      config: { cron: '0 9 * * *', skipWhenEmpty: true, createdByUserId: seed.personId } })
    const named = await move(prisma, { actor: personOf(seed), from: { sourceIds: [skip.id] }, to: 'new' })
    assert.deepEqual(named, { kind: 'refused', reason: 'skip_when_empty', sourceId: skip.id })
    const alone = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new' })
    assert.equal(refusal(alone), 'skip_when_empty')

    const other = await createSourceTrigger(prisma, seed, { name: 'Daily' })
    const namedWithOther = await move(prisma, { actor: personOf(seed), from: { sourceIds: [other.id, skip.id] },
      to: 'new' })
    assert.deepEqual(namedWithOther, { kind: 'refused', reason: 'skip_when_empty', sourceId: skip.id },
      'named alongside another, the whole move is refused rather than half done')
    const swept = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: seed.secondChatId } })
    assert.equal(swept.kind, 'moved')
    if (swept.kind !== 'moved') return
    assert.deepEqual(swept.moved.map((source) => source.id), [other.id])
    assert.deepEqual(swept.keptBehind.map((source) => [source.id, source.reason]), [[skip.id, 'skip_when_empty']])
    assert.equal((await reportThreadOf(prisma, skip.id)).reportThreadId, null)
  })
})

runDatabaseTest('a source the person may not read moves too and is named only by its kind', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const theirs = await createSourceTrigger(prisma, seed, { name: 'Teammate secret',
      config: { cron: '0 9 * * *', createdByUserId: seed.teammateId } })
    const mine = await createSourceTrigger(prisma, seed, { name: 'Mine', type: 'webhook', config: { apiKey: 'x',
      launchOrigin: { userId: seed.personId, organizationId: seed.organizationId, teamId: seed.teamId } } })
    const listed = await listConversationSources(prisma, { viewer: personOf(seed), threadId: seed.chatId })
    assert.deepEqual(listed?.map((source) => [source.id, source.kind, source.name]).sort(),
      [[theirs.id, 'schedule', null], [mine.id, 'event', 'Mine']].sort())

    const outcome = await move(prisma, { actor: personOf(seed), from: { sourceIds: [theirs.id] },
      to: { threadId: seed.secondChatId } })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    assert.deepEqual(outcome.moved, [{ id: theirs.id, kind: 'schedule', name: null, threadId: seed.secondChatId }])
    assert.equal((await reportThreadOf(prisma, theirs.id)).reportThreadId, seed.secondChatId)
    assert.equal((await reportThreadOf(prisma, mine.id)).reportThreadId, null, 'only the named source moved')
  })
})

runDatabaseTest('named sources from any conversation of the DM move; one from another room is not found', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const here = await createSourceTrigger(prisma, seed, { name: 'Here' })
    const there = await createSourceTrigger(prisma, seed, { name: 'There', targetThreadId: seed.secondChatId })
    const room = await createSourceTrigger(prisma, seed, { name: 'Room', targetChannelId: seed.roomId,
      targetThreadId: seed.roomThreadId })
    const outcome = await move(prisma, { actor: personOf(seed), from: { sourceIds: [here.id, there.id] }, to: 'new' })
    assert.equal(outcome.kind, 'moved')
    const mixed = await move(prisma, { actor: personOf(seed), from: { sourceIds: [here.id, room.id] }, to: 'new' })
    assert.equal(refusal(mixed), 'not_found')
    const unknown = await move(prisma, { actor: personOf(seed),
      from: { sourceIds: [here.id, '00000000-0000-4000-8000-000000000000'] }, to: 'new' })
    assert.equal(refusal(unknown), 'not_found', 'every named source must be this DM\'s, or nothing moves')
    assert.equal((await reportThreadOf(prisma, here.id)).reportThreadId, outcome.kind === 'moved'
      ? outcome.threadId : null)
    assert.equal(refusal(await move(prisma, { actor: personOf(seed), from: { sourceIds: [] }, to: 'new' })),
      'nothing_to_move')
  })
})

runDatabaseTest('platform-managed, finished, retired and ticket sources are neither listed nor moved', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const live = await createSourceTrigger(prisma, seed, { name: 'Live' })
    const excluded = [
      await prisma.agentTrigger.update({ where: { id: (await createSourceTrigger(prisma, seed)).id },
        data: { managedSourceKey: `agent-reminder:${live.id}` } }),
      await createSourceTrigger(prisma, seed, { config: { mode: 'once', at: '2020-01-01T00:00:00.000Z' } }),
      await prisma.agentTrigger.update({ where: { id: (await createSourceTrigger(prisma, seed)).id },
        data: { retiredAt: new Date() } }),
      await createSourceTrigger(prisma, seed, { type: 'ticket_changed', config: {} }),
      await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId }),
    ]
    const listed = await listConversationSources(prisma, { viewer: personOf(seed), channelId: seed.dmId })
    assert.deepEqual(listed?.map((source) => source.id), [live.id])
    const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new' })
    assert.equal(outcome.kind, 'moved')
    for (const trigger of excluded) {
      assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, trigger.id)
    }
  })
})
