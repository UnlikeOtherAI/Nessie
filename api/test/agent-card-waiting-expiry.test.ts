import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { isThreadRunSlotBusy } from '@nessie/db'
import type { WsScope } from '@nessie/schemas'
import Fastify from 'fastify'
import { seedAdmittedChat } from '../../packages/db/test/chat-launch-fixture.js'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerRunRoutes } from '../src/routes/runs.js'
import type { RouteDeps } from '../src/routes/types.js'
import { sweepExpiredAgentCards } from '../src/services/agent-card-sweep.js'
import {
  cleanupWaitingCard,
  queuedKeys,
  seedWaitingCard,
  type Published,
  type WaitingCardSeed,
} from './agent-card-waiting-fixture.js'

/**
 * A waiting card that expires ends its run (docs/standards/agent-cards.md →
 * "An expired waiting card ends its run"), the way an expired approval does.
 * It used to flip the card and nothing else: the run stayed parked for good,
 * holding the conversation's slot, and every message pended behind it.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const recorder = (published: Published[]) => ({
  publishWs: async (scopes: WsScope[], input: { data: unknown; event: string }) => {
    published.push({ data: input.data as Record<string, unknown>, event: input.event, scopes })
  },
})

const withSeed = async (t: test.TestContext, options: Parameters<typeof seedWaitingCard>[1]) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, options)
  t.after(async () => {
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  return { prisma, seed }
}

/** A message the person sent while the run waited, pended behind it as the orchestrator does. */
const pendBehindTheRun = (prisma: PrismaClient, seed: WaitingCardSeed) => prisma.$transaction(async tx => {
  const message = await tx.message.create({
    data: { content: 'are you still there?', role: 'user', threadId: seed.thread.id, userId: seed.user.id },
  })
  const source = {
    actorContext: seed.actorContext,
    agentId: seed.agent.id,
    channelId: seed.channel.id,
    messageId: message.id,
    threadId: seed.thread.id,
  }
  const { delivery } = await seedAdmittedChat(tx, source)
  await tx.runThreadPendingMessage.create({
    data: { ...source, ...delivery, actorContext: source.actorContext as never, interactive: true },
  })
  return message
})

const sweep = (prisma: PrismaClient, published: Published[]) =>
  sweepExpiredAgentCards({
    buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes,
    prisma,
    realtimeHub: recorder(published),
  })

runDatabaseTest('an expired waiting card ends its run, frees the slot and answers what pended', async (t) => {
  const { prisma, seed } = await withSeed(t, { expiresAt: new Date(Date.now() - 60_000) })
  const pended = await pendBehindTheRun(prisma, seed)
  const published: Published[] = []

  assert.deepEqual(await sweep(prisma, published), [seed.card.id])

  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.equal(card.status, 'expired')
  const run = await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })
  assert.equal(run.status, 'failed')
  assert.ok(run.finishedAt)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agent.id } })).status, 'idle')
  // Its checkpoint is left for the person's next reply to carry on from.
  const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })
  assert.equal(checkpoint.consumedByRunId, null)

  // The notice says why the agent stopped, as the agent, in the conversation.
  const notice = await prisma.message.findFirstOrThrow({
    where: { agentId: seed.agent.id, threadId: seed.thread.id, id: { not: seed.cardMessage.id } },
  })
  assert.match(notice.content, /The question “Business expenses” expired before anyone answered/)
  assert.equal(notice.rootMessageId, null)

  // The slot is free, so the message that pended behind the run got a run of
  // its own: the drain claims only a slot nothing else holds.
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: seed.thread.id } }), 0)
  const answering = await prisma.run.findFirstOrThrow({
    where: { threadId: seed.thread.id, triggerMessageId: pended.id } })
  assert.equal(answering.status, 'pending')
  assert.equal(answering.launchParentRunId, null)
  assert.ok((await queuedKeys(prisma, seed)).includes(`run:batch:${answering.id}`))

  // It does not wake the agent on the card: no continuation of the parked run.
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)

  const events = published.map((entry) => entry.event)
  assert.ok(events.includes('message.new'), 'the notice is announced')
  assert.deepEqual(published.filter((entry) => entry.event === 'card.updated').map((entry) => entry.data), [{
    cardId: seed.card.id, messageId: seed.cardMessage.id, status: 'expired', threadId: seed.thread.id,
  }])

  // A second pass finds nothing left to do.
  assert.deepEqual(await sweep(prisma, []), [])
})

runDatabaseTest('the sweep finishes a card that expired while its run stayed parked', async (t) => {
  const { prisma, seed } = await withSeed(t, { expiresAt: new Date(Date.now() - 60_000), underReply: true })
  // As the sweep before this change left it: the card expired, the run parked.
  await prisma.agentCard.update({ where: { id: seed.card.id }, data: { status: 'expired' } })
  const published: Published[] = []

  assert.deepEqual(await sweep(prisma, published), [seed.card.id])
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'failed')
  const notice = await prisma.message.findFirstOrThrow({
    where: { agentId: seed.agent.id, threadId: seed.thread.id, id: { not: seed.cardMessage.id } },
  })
  // A run answering inside a reply thread stops inside it.
  assert.equal(notice.rootMessageId, seed.root?.id)
  assert.ok(published.some((entry) => entry.event === 'message.reply'))
  assert.equal(await prisma.$transaction((tx) =>
    isThreadRunSlotBusy(tx, { agentId: seed.agent.id, threadId: seed.thread.id })), false, 'the slot is free')
})

runDatabaseTest('cancelling a waiting run tells the room its card is cancelled', async (t) => {
  const { prisma, seed } = await withSeed(t, {})
  const published: Published[] = []
  const app = Fastify({ logger: false })
  registerRunRoutes(app, {
    ...createRequestHelpers(prisma),
    prisma,
    realtimeHub: recorder(published),
    requireActorContext: () => seed.actorContext,
  } as unknown as RouteDeps)
  t.after(() => app.close())

  const response = await app.inject({ method: 'POST', url: `/api/v1/agents/runs/${seed.run.id}/cancel` })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })).status, 'cancelled')
  assert.deepEqual(published.filter((entry) => entry.event === 'card.updated').map((entry) => entry.data), [{
    cardId: seed.card.id, messageId: seed.cardMessage.id, status: 'cancelled', threadId: seed.thread.id,
  }])
})
