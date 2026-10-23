import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { loadReadableCard, presentAgentCard } from '../src/services/agent-cards.js'
import {
  appFor,
  cleanupWaitingCard,
  press,
  prismaForRaces,
  queuedKeys,
  SECRET_SPEC,
  seedWaitingCard,
  sendMessage,
  type Published,
  type WaitingCardSeed,
} from './agent-card-waiting-fixture.js'

/**
 * A typed reply answers a waiting card (docs/standards/agent-cards.md).
 *
 * In a one-on-one room a person who types instead of pressing used to get
 * silence: the parked run held the conversation's slot and their message
 * pended behind it until somebody pressed. Now the message is the answer —
 * decided from the room's structure, never from what the message says. These
 * drive the real send and press routes over real rows.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const withSeed = async (
  t: test.TestContext,
  options: Parameters<typeof seedWaitingCard>[1],
  prisma: PrismaClient = new PrismaClient(),
) => {
  const seed = await seedWaitingCard(prisma, options)
  const published: Published[] = []
  const app = appFor(prisma, seed, published)
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  return { app, prisma, published, seed }
}

const cardRow = (prisma: PrismaClient, seed: WaitingCardSeed) =>
  prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })

const continuations = (prisma: PrismaClient, seed: WaitingCardSeed) =>
  prisma.run.findMany({ where: { continuationOfRunId: seed.run.id }, select: { id: true, status: true } })

const presented = async (prisma: PrismaClient, seed: WaitingCardSeed) => {
  const card = await loadReadableCard(prisma, {
    cardId: seed.card.id,
    organizationId: seed.organization.id,
    teamId: seed.team.id,
    userId: seed.user.id,
  })
  assert.ok(card, 'the asker can read the card')
  const view = await presentAgentCard(prisma, card, seed.user.id, async () => new Map([[seed.user.id, 'asker']]))
  assert.ok(view)
  return view
}

runDatabaseTest('a typed reply answers the waiting choice card and resumes its run, with one reply', async (t) => {
  const { app, prisma, published, seed } = await withSeed(t, {})
  // Czech, slang, a letter: nothing reads it to decide that it answers.
  const sent = await sendMessage(app, seed, 'jo, B a C, vrtačka je soukromá lol')
  assert.equal(sent.statusCode, 201, sent.body)
  const messageId = (sent.json() as { data: { message: { id: string } } }).data.message.id

  const card = await cardRow(prisma, seed)
  assert.equal(card.status, 'resolved')
  assert.equal(card.responseMessageId, messageId)
  assert.equal(card.resolvedActionKey, null, 'no action was taken, so none is recorded')
  assert.equal(card.resolutionValues, null)
  assert.equal(card.resolvedByUserId, seed.user.id)

  const parked = await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })
  assert.equal(parked.status, 'completed')
  const [continuation, ...others] = await continuations(prisma, seed)
  assert.ok(continuation, 'the run carries on')
  assert.equal(others.length, 0)
  assert.equal(card.resumedByRunId, continuation.id)
  const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })
  assert.equal(checkpoint.consumedByRunId, continuation.id)

  // Exactly one reply: the resumed run. The message is not also orchestrated,
  // which would queue a second run answering the same words.
  assert.deepEqual(await queuedKeys(prisma, seed), [`run:card:${continuation.id}`])
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: seed.thread.id } }), 0)

  const updated = published.filter((entry) => entry.event === 'card.updated')
  assert.deepEqual(updated.map((entry) => entry.data), [{
    cardId: seed.card.id, messageId: seed.cardMessage.id, status: 'resolved', threadId: seed.thread.id,
  }])

  const view = await presented(prisma, seed)
  assert.equal(view.status, 'resolved')
  assert.equal(view.resolution, null)
  assert.equal(view.chatAnswer?.byName, 'asker')
  assert.ok(view.chatAnswer?.at)
  assert.equal(view.action, 'none')

  // It stays the person's own, editable message: no card-response stamp.
  const message = await prisma.message.findUniqueOrThrow({ where: { id: messageId } })
  assert.equal((message.metadata as Record<string, unknown>).agentCardResponse, undefined)
  assert.equal(message.rootMessageId, null)
})

runDatabaseTest('a typed reply closes a card that asks for a secret, and the run still resumes', async (t) => {
  const { app, prisma, published, seed } = await withSeed(t, { spec: SECRET_SPEC })
  const sent = await sendMessage(app, seed, 'I will paste it into Xero myself later')
  assert.equal(sent.statusCode, 201, sent.body)

  const card = await cardRow(prisma, seed)
  assert.equal(card.status, 'cancelled')
  assert.equal(card.secretOutcomes, null, 'no secret was stored')
  assert.equal((await continuations(prisma, seed)).length, 1)
  assert.deepEqual(
    published.filter((entry) => entry.event === 'card.updated').map((entry) => entry.data.status),
    ['cancelled'],
  )
  const view = await presented(prisma, seed)
  assert.equal(view.status, 'cancelled')
  assert.equal(view.resolution, null)
  assert.equal(view.chatAnswer?.byName, 'asker')
})

runDatabaseTest('a card under a reply thread is answered by a main-chat message too', async (t) => {
  const { app, prisma, seed } = await withSeed(t, { underReply: true })
  const sent = await sendMessage(app, seed, 'only the ink')
  assert.equal(sent.statusCode, 201, sent.body)
  const card = await cardRow(prisma, seed)
  assert.equal(card.status, 'resolved')
  const [continuation] = await continuations(prisma, seed)
  assert.ok(continuation)
  // The continuation replays the original trigger, which sits in the reply
  // thread: its window is that thread, and it must still hold the answer.
  const run = await prisma.run.findUniqueOrThrow({ where: { id: continuation.id } })
  assert.equal(run.triggerMessageId, seed.trigger.id)
  assert.equal(seed.trigger.rootMessageId, seed.root?.id)
})

runDatabaseTest('where the rule does not apply, the message pends behind the parked run as it always has', async (t) => {
  const cases: Array<[string, Parameters<typeof seedWaitingCard>[1], string | undefined]> = [
    ['a second person in the room', { otherPerson: true }, undefined],
    ['a second agent in the room', { otherAgent: true }, undefined],
    ['a card carrying a disclosure basis', { restrictedCard: true }, undefined],
    ['a reply inside a thread', {}, 'root'],
  ]
  for (const [name, options, reply] of cases) {
    const { app, prisma, published, seed } = await withSeed(t, options)
    const sent = await sendMessage(app, seed, 'B', reply ? seed.trigger.id : undefined)
    assert.equal(sent.statusCode, 201, `${name}: ${sent.body}`)
    const messageId = (sent.json() as { data: { message: { id: string } } }).data.message.id
    const card = await cardRow(prisma, seed)
    assert.equal(card.status, 'open', name)
    assert.equal(card.responseMessageId, null, name)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input', name)
    assert.equal((await continuations(prisma, seed)).length, 0, name)
    // Its ordinary path: the orchestrator decides, and pends it behind the run.
    assert.deepEqual(await queuedKeys(prisma, seed), [`orchestrate:${messageId}`], name)
    assert.equal(published.filter((entry) => entry.event === 'card.updated').length, 0, name)
  }
})

runDatabaseTest('whichever answer comes second, a press or a typed reply, changes nothing', async (t) => {
  // Typed first: the press finds the card answered and is refused.
  const typedFirst = await withSeed(t, {})
  const typed = await sendMessage(typedFirst.app, typedFirst.seed, 'jen inkoust')
  assert.equal(typed.statusCode, 201, typed.body)
  const late = await press(typedFirst.app, typedFirst.seed, { actionKey: 'send', secrets: {}, values: { expenses: ['ink'] } })
  assert.equal(late.statusCode, 409, late.body)
  assert.match(late.body, /CARD_NOT_OPEN/)
  const answered = await cardRow(typedFirst.prisma, typedFirst.seed)
  assert.equal(answered.responseMessageId, (typed.json() as { data: { message: { id: string } } }).data.message.id)
  assert.equal(answered.resolutionValues, null)
  assert.equal((await continuations(typedFirst.prisma, typedFirst.seed)).length, 1)

  // Pressed first: the typed message is an ordinary message again.
  const pressedFirst = await withSeed(t, {})
  const pressed = await press(pressedFirst.app, pressedFirst.seed, { actionKey: 'send', secrets: {}, values: { expenses: ['drill'] } })
  assert.equal(pressed.statusCode, 200, pressed.body)
  const after = await sendMessage(pressedFirst.app, pressedFirst.seed, 'oh and the ink too')
  assert.equal(after.statusCode, 201, after.body)
  const afterId = (after.json() as { data: { message: { id: string } } }).data.message.id
  const card = await cardRow(pressedFirst.prisma, pressedFirst.seed)
  assert.equal(card.resolvedActionKey, 'send')
  assert.notEqual(card.responseMessageId, afterId)
  assert.equal((await continuations(pressedFirst.prisma, pressedFirst.seed)).length, 1)
  assert.ok((await queuedKeys(pressedFirst.prisma, pressedFirst.seed)).includes(`orchestrate:${afterId}`))
})

runDatabaseTest('a press and a typed reply racing for the card have exactly one winner', async (t) => {
  const prisma = prismaForRaces()
  const { app, published, seed } = await withSeed(t, {}, prisma)
  // Hold the card's row so both answers reach their claim before either can
  // take it, then let them race — overlap proved, not hoped for.
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  let holderPid = 0
  const holding = prisma.$transaction(async (tx) => {
    holderPid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${seed.card.id}::uuid FOR UPDATE`
    await released
  }, { timeout: 20_000 })
  const lockDeadline = Date.now() + 5_000
  while (holderPid === 0) {
    if (Date.now() > lockDeadline) {
      release()
      assert.fail('the card row was never locked')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  const pressing = press(app, seed, { actionKey: 'send', values: { expenses: ['ink'] } })
  const typing = sendMessage(app, seed, 'drill and ink')
  // The first claim waits on the holder; the second queues on the row behind
  // the first, so it is blocked by that one rather than by the holder.
  const waiting = async () => (await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity waiter
    WHERE ${holderPid}::int = ANY(pg_blocking_pids(waiter.pid))
      OR EXISTS (
        SELECT 1 FROM pg_stat_activity ahead
        WHERE ${holderPid}::int = ANY(pg_blocking_pids(ahead.pid))
          AND ahead.pid = ANY(pg_blocking_pids(waiter.pid))
      )
  `)[0]!.n
  let reached = false
  try {
    const deadline = Date.now() + 4_000
    while (!reached && Date.now() < deadline) {
      reached = (await waiting()) >= 2
      if (!reached) await new Promise((resolve) => setTimeout(resolve, 20))
    }
  } finally {
    // Released whatever happened, so a failure never leaves the row locked.
    release()
  }
  await holding
  const [pressed, sent] = await Promise.all([pressing, typing])
  assert.ok(reached, 'the press and the message both reached the card claim before either could take it')
  assert.equal(sent.statusCode, 201, sent.body)
  const messageId = (sent.json() as { data: { message: { id: string } } }).data.message.id

  const card = await cardRow(prisma, seed)
  const pressWon = pressed.statusCode === 200
  const messageWon = card.responseMessageId === messageId
  assert.notEqual(pressWon, messageWon, `exactly one winner (press ${pressed.statusCode})`)
  assert.equal((await continuations(prisma, seed)).length, 1, 'the run is resumed once')
  assert.equal(published.filter((entry) => entry.event === 'card.updated').length, 1)
  if (pressWon) {
    assert.equal(card.resolvedActionKey, 'send')
    // The losing message changed nothing: it is an ordinary message again.
    assert.ok((await queuedKeys(prisma, seed)).includes(`orchestrate:${messageId}`))
  } else {
    assert.equal(pressed.statusCode, 409, pressed.body)
    assert.match(pressed.body, /CARD_NOT_OPEN/)
    assert.equal(card.resolvedActionKey, null)
    assert.equal(await prisma.message.count({
      where: { metadata: { path: ['agentCardResponse', 'cardId'], equals: seed.card.id } },
    }), 0, 'the losing press wrote no response')
  }
})


runDatabaseTest('card attribution uses the request people reader instead of stored profile labels', async t => {
  const { prisma, seed } = await withSeed(t, {})
  await prisma.user.update({ where: { id: seed.user.id }, data: { displayName: 'Retained profile canary' } })
  const card = await loadReadableCard(prisma, { cardId: seed.card.id, organizationId: seed.organization.id,
    teamId: seed.team.id, userId: seed.user.id })
  assert.ok(card)
  const live = await presentAgentCard(prisma, card, seed.user.id,
    async () => new Map([[seed.user.id, 'Current requester']]))
  assert.deepEqual(live?.waitingFor, ['Current requester'])
  const unavailable = await presentAgentCard(prisma, card, seed.user.id, async () => new Map())
  assert.deepEqual(unavailable?.waitingFor, [])
  assert.doesNotMatch(JSON.stringify([live, unavailable]), /Retained profile canary/)
})
