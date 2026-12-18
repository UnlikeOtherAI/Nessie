import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import { ensureSharedAgentDm } from '../src/agent-conversation.js'
import { referenceCardsFor } from '../src/agent-conversation-move-request.js'
import {
  MOVED_HERE_CARD_TEXT, announceConversationMove, keyedUuid, requestConversationMove,
  type ConversationMoveAudit, type ConversationMoveRequest, type MoveConversationActor,
} from '../src/agent-source-conversation.js'
import { createSourceTrigger, reportThreadOf, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * The request both doors make (`requestConversationMove`,
 * docs/plans/2026-12-17-agent-conversation-organisation.md → D3): the move,
 * the destination's reference card and a keyed request's receipt in one
 * transaction, then its audit row; a repeat that answers from the receipt and
 * writes nothing; and a room binding checked before any other verdict.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const personOf = (seed: SourceSeed, userId = seed.personId, teamId = seed.teamId): MoveConversationActor =>
  ({ userId, organizationId: seed.organizationId, teamId })

const auditOf = (seed: SourceSeed): ConversationMoveAudit =>
  ({ actorType: 'user', actorId: seed.personId, requestId: `request-${seed.personId}`, via: 'rest' })

const referenceCards = (prisma: PrismaClient, threadId: string) => prisma.message.findMany({
  where: { threadId, content: MOVED_HERE_CARD_TEXT }, select: { id: true, metadata: true, role: true },
})

const moveAudits = (prisma: PrismaClient, seed: SourceSeed) => prisma.auditLog.findMany({
  where: { organizationId: seed.organizationId, action: 'conversation.updates_moved' },
  select: { resourceId: true, metadata: true },
})

runDatabaseTest('a keyed move to a new conversation opens it with one reference card, and its retry writes nothing',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const trigger = await createSourceTrigger(prisma, seed, { name: 'Model review' })
      const request: ConversationMoveRequest = { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new',
        title: 'Model reviews', requestKey: 'message-1:args', room: { channelId: seed.dmId, agentId: seed.agentId },
        audit: auditOf(seed) }
      const first = await requestConversationMove(prisma, request)
      assert.equal(first.kind, 'moved')
      if (first.kind !== 'moved') return
      assert.equal(first.repeated, false)
      assert.equal(first.threadId, keyedUuid(`nessie:conversation-move:${seed.personId}:message-1:args`),
        'the person and the key name the conversation')
      assert.deepEqual(first.moved.map((source) => [source.id, source.fromThreadId]), [[trigger.id, seed.chatId]])
      assert.equal(first.referenceCards.length, 1)
      const cards = await referenceCards(prisma, first.threadId)
      assert.equal(cards.length, 1)
      assert.equal(cards[0]!.role, 'assistant')
      assert.equal((cards[0]!.metadata as { conversationRef?: { threadId?: string } }).conversationRef?.threadId,
        seed.chatId, 'the card links the conversation the updates left')
      const audits = await moveAudits(prisma, seed)
      assert.equal(audits.length, 1, 'audited once the move has committed')
      assert.equal(audits[0]!.resourceId, first.threadId)
      assert.deepEqual((audits[0]!.metadata as { sourceIds: string[] }).sourceIds, [trigger.id])
      assert.ok(!JSON.stringify(audits[0]!.metadata).includes('Model review'), 'no name enters the audit chain')

      const retry = await requestConversationMove(prisma, request)
      assert.equal(retry.kind, 'moved')
      if (retry.kind !== 'moved') return
      assert.equal(retry.repeated, true)
      assert.equal(retry.threadId, first.threadId)
      assert.deepEqual(retry.moved.map((source) => [source.id, source.name, source.fromThreadId]),
        [[trigger.id, 'Model review', seed.chatId]], 'the receipt says what moved and from where')
      assert.deepEqual(retry.referenceCards, [])
      assert.equal((await referenceCards(prisma, first.threadId)).length, 1, 'no second card')
      assert.equal(await prisma.thread.count({ where: { channelId: seed.dmId, title: 'Model reviews' } }), 1,
        'no second conversation')
      assert.equal((await moveAudits(prisma, seed)).length, 1, 'a repeat is not audited again')

      // An unkeyed repeat finds nothing left to move, rather than a second conversation.
      assert.deepEqual(await requestConversationMove(prisma, { ...request, requestKey: undefined }),
        { kind: 'refused', reason: 'nothing_to_move' })
    })
  })

/**
 * Holds what `hold` locks in a transaction of its own until a move waits for
 * it, then takes the trigger's row too, as whoever locks in that order does.
 * A move that held the row while it waited would never let go of it.
 */
const whileAMoveWaits = async (prisma: PrismaClient, seed: SourceSeed, triggerId: string,
  hold: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
  const request: ConversationMoveRequest = { actor: personOf(seed), from: { sourceIds: [triggerId] }, to: 'new',
    audit: auditOf(seed) }
  const started: { move?: ReturnType<typeof requestConversationMove> } = {}
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`
      await hold(tx)
      const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`
      started.move = requestConversationMove(prisma, request)
      started.move.catch(() => undefined)
      const deadline = Date.now() + 10_000
      for (;;) {
        const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
        if (waiting > 0) break
        if (Date.now() > deadline) throw new Error('no move waited')
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR UPDATE`
    }, { timeout: 20_000 })
  } finally {
    await started.move?.catch(() => undefined)
  }
  return await started.move!
}

runDatabaseTest('a move never holds the updates it moves while it waits for the audit chain or for the agent\'s row',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const trigger = await createSourceTrigger(prisma, seed)
      const audited = await whileAMoveWaits(prisma, seed, trigger.id, (tx) =>
        tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`audit_chain:${seed.organizationId}`}, 0))`)
      assert.equal(audited.kind, 'moved')
      assert.equal((await moveAudits(prisma, seed)).length, 1, 'audited when its turn came')
      const agentFirst = await whileAMoveWaits(prisma, seed, trigger.id, (tx) =>
        tx.$queryRaw`SELECT id FROM agents WHERE id = ${seed.agentId}::uuid FOR UPDATE`)
      assert.equal(agentFirst.kind, 'moved')
    })
  })

runDatabaseTest('a keyed move to an existing conversation repeats as the first one did, even after a new source',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const first = await createSourceTrigger(prisma, seed, { name: 'First' })
      const request: ConversationMoveRequest = { actor: personOf(seed), from: { threadId: seed.chatId },
        to: { threadId: seed.secondChatId }, requestKey: 'message-3:args', audit: auditOf(seed) }
      const once = await requestConversationMove(prisma, request)
      assert.equal(once.kind, 'moved')
      // A source that arrived since stays where it reports: the repeat moves nothing.
      const later = await createSourceTrigger(prisma, seed, { name: 'Later' })
      const again = await requestConversationMove(prisma, request)
      assert.equal(again.kind, 'moved')
      if (again.kind !== 'moved') return
      assert.equal(again.repeated, true)
      assert.deepEqual(again.moved.map((source) => source.id), [first.id], 'the original ids')
      assert.equal((await reportThreadOf(prisma, later.id)).reportThreadId, null, 'the newcomer did not move')

      // The same key for something else is refused.
      assert.deepEqual(await requestConversationMove(prisma, { ...request, title: 'Other' }),
        { kind: 'refused', reason: 'request_key_reused' })
      assert.deepEqual(await requestConversationMove(prisma, { ...request, to: 'new' }),
        { kind: 'refused', reason: 'request_key_reused' })

      // A destination deleted since reads as missing.
      await prisma.thread.delete({ where: { id: seed.secondChatId } })
      assert.deepEqual(await requestConversationMove(prisma, request),
        { kind: 'refused', reason: 'destination_not_found' })
    })
  })

runDatabaseTest('a repeat names each source under the reader\'s access now', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const theirs = await createSourceTrigger(prisma, seed, { name: 'Teammate weekly',
      config: { cron: '0 9 * * 1', createdByUserId: seed.teammateId } })
    const request: ConversationMoveRequest = { actor: personOf(seed), from: { sourceIds: [theirs.id] }, to: 'new',
      requestKey: 'message-4:args', audit: auditOf(seed) }
    const once = await requestConversationMove(prisma, request)
    const again = await requestConversationMove(prisma, request)
    for (const outcome of [once, again]) {
      assert.equal(outcome.kind, 'moved')
      if (outcome.kind !== 'moved') return
      assert.deepEqual(outcome.moved.map((source) => [source.id, source.kind, source.name]),
        [[theirs.id, 'schedule', null]], 'one they did not set up is named by its kind alone')
    }
  })
})

runDatabaseTest('moving between the same two conversations again keeps their one reference card', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const first = await createSourceTrigger(prisma, seed, { name: 'First' })
    const second = await createSourceTrigger(prisma, seed, { name: 'Second' })
    const to = { threadId: seed.secondChatId }
    const once = await requestConversationMove(prisma, { actor: personOf(seed), from: { sourceIds: [first.id] }, to,
      audit: auditOf(seed) })
    assert.equal(once.kind === 'moved' ? once.referenceCards.length : -1, 1)
    const twice = await requestConversationMove(prisma, { actor: personOf(seed), from: { sourceIds: [second.id] }, to,
      audit: auditOf(seed) })
    assert.equal(twice.kind === 'moved' ? twice.referenceCards.length : -1, 0)
    assert.equal((await referenceCards(prisma, seed.secondChatId)).length, 1)
  })
})

test('the reference cards are locked in one order, whatever order the sources came in', () => {
  const to = '00000000-0000-4000-8000-00000000000c'
  const a = '00000000-0000-4000-8000-00000000000a'
  const b = '00000000-0000-4000-8000-00000000000b'
  assert.deepEqual(referenceCardsFor(to, [a, b]), referenceCardsFor(to, [b, a]))
  assert.deepEqual(referenceCardsFor(to, [a, to, a]).map((card) => card.fromThreadId), [a],
    'one card per conversation left, none for the destination itself')
})

runDatabaseTest('a move bound to one room reads another room\'s conversation as not found, before any other verdict',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const trigger = await createSourceTrigger(prisma, seed)
      const otherDm = await ensureSharedAgentDm(prisma, {
        agentId: seed.otherAgentId, agentName: 'Other', organizationId: seed.organizationId, projectId: seed.projectId,
        teamId: seed.teamId, userId: seed.personId,
      })
      const bound = { channelId: otherDm, agentId: seed.otherAgentId }
      const outcome = await requestConversationMove(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
        to: 'new', requestKey: 'message-2:args', room: bound, audit: auditOf(seed) })
      assert.deepEqual(outcome, { kind: 'refused', reason: 'not_found' })
      assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'nothing moved')
      assert.equal(await prisma.thread.findUnique({
        where: { id: keyedUuid(`nessie:conversation-move:${seed.personId}:message-2:args`) } }),
      null, 'and no conversation was opened')
      // A conversation with nothing reporting, and a skip-when-empty schedule, would each have had their own
      // verdict in their own room. Bound to another room, both read as not found.
      assert.deepEqual(await requestConversationMove(prisma, { actor: personOf(seed),
        from: { threadId: seed.secondChatId }, to: 'new', room: bound, audit: auditOf(seed) }),
      { kind: 'refused', reason: 'not_found' })
      const skipping = await createSourceTrigger(prisma, seed, { targetThreadId: seed.secondChatId,
        config: { cron: '0 9 * * 1', createdByUserId: seed.personId, skipWhenEmpty: true } })
      assert.deepEqual(await requestConversationMove(prisma, { actor: personOf(seed),
        from: { sourceIds: [skipping.id] }, to: 'new', room: bound, audit: auditOf(seed) }),
      { kind: 'refused', reason: 'not_found', sourceId: skipping.id })
      assert.equal((await moveAudits(prisma, seed)).length, 0, 'a refusal is not audited')
    })
  })

runDatabaseTest('another person, an organisation admin and the person in another team move nothing', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const actors: MoveConversationActor[] = [
      personOf(seed, seed.teammateId),
      { ...personOf(seed, seed.adminId), isOrganizationAdmin: true },
      personOf(seed, seed.personId, seed.otherTeamId),
    ]
    for (const actor of actors) {
      for (const to of ['new', { threadId: seed.secondChatId }] as const) {
        assert.deepEqual(await requestConversationMove(prisma, { actor, from: { threadId: seed.chatId }, to,
          requestKey: `${actor.userId}:${actor.teamId}`, audit: auditOf(seed) }),
        { kind: 'refused', reason: 'not_found' }, actor.userId)
      }
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
    assert.equal(await prisma.message.count({ where: { content: MOVED_HERE_CARD_TEXT } }), 0)
  })
})

runDatabaseTest('the announcement refreshes every conversation the move touched and posts its cards', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await createSourceTrigger(prisma, seed)
    const request: ConversationMoveRequest = { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: seed.secondChatId }, requestKey: 'message-5:args', audit: auditOf(seed) }
    const outcome = await requestConversationMove(prisma, request)
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    const sent: Array<{ event: string; threadId: string; scopes: unknown }> = []
    const realtime = {
      publishWs: async (scopes: unknown, { event, data }: { event: string; data: unknown }) => {
        sent.push({ event, threadId: (data as { threadId: string }).threadId, scopes })
      },
    }
    await announceConversationMove(realtime, outcome)
    assert.deepEqual(sent.map(({ event, threadId }) => [event, threadId]).sort(), [
      ['conversation.updated', seed.chatId], ['conversation.updated', seed.secondChatId],
      ['message.new', seed.secondChatId],
    ].sort())
    assert.ok(sent.every(({ scopes }) => JSON.stringify(scopes) === JSON.stringify([{ kind: 'channel',
      channelId: seed.dmId }])), 'only the DM hears it')

    // A repeat announces both conversations again, with no card, so a screen a crash left stale catches up.
    sent.length = 0
    const repeated = await requestConversationMove(prisma, request)
    assert.equal(repeated.kind, 'moved')
    if (repeated.kind !== 'moved') return
    await announceConversationMove(realtime, repeated)
    assert.deepEqual(sent.map(({ event, threadId }) => [event, threadId]).sort(), [
      ['conversation.updated', seed.chatId], ['conversation.updated', seed.secondChatId],
    ].sort())
  })
})
