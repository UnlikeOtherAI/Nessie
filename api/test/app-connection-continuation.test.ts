import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { settleAppConnectionRequest } from '../src/services/app-connection-continuation.js'
import { cleanupWaitingCard, prismaForRaces, seedWaitingCard } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const seedRequest = async (prisma: PrismaClient, expired = false) => {
  const seed = await seedWaitingCard(prisma)
  const request = await prisma.agentAppConnectionRequest.create({ data: {
    id: randomUUID(), organizationId: seed.organization.id, threadId: seed.thread.id,
    messageId: seed.cardMessage.id, originRunId: seed.run.id, originTriggerMessageId: seed.trigger.id,
    agentId: seed.agent.id, requestedByUserId: seed.user.id, candidateCatalogEntryIds: [],
    consentSnapshot: {}, status: expired ? 'offered' : 'failed', failureCode: 'oauth_access_denied',
    offerCooldownUntil: new Date(), expiresAt: new Date(Date.now() + (expired ? -60_000 : 60_000)),
    resumeState: { wait: true, actorContext: seed.actorContext, interactive: true, messageId: seed.trigger.id } as never,
  } })
  return { seed, request }
}

databaseTest('racing failed callbacks resume one parked request and consume one checkpoint', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  let reached = 0
  let release: () => void = () => undefined
  const barrier = new Promise<void>((resolve) => { release = resolve })
  const racing = new Proxy(prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property)
    return async (action: Parameters<PrismaClient['$transaction']>[0]) => {
      reached += 1
      if (reached === 2) release()
      await barrier
      return target.$transaction(action as never)
    }
  } })
  await Promise.all([settleAppConnectionRequest(racing, request.id), settleAppConnectionRequest(racing, request.id)])
  assert.equal(reached, 2)
  const saved = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
  assert.ok(saved.continuationRunId)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })).consumedByRunId,
    saved.continuationRunId)
})

databaseTest('completion before suspension remains recoverable on the next maintenance sweep', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await prisma.run.update({ where: { id: seed.run.id }, data: { status: 'running' } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).continuationRunId, null)
  await prisma.run.update({ where: { id: seed.run.id }, data: { status: 'waiting_input' } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
})

databaseTest('an expired app request ends its parked run and never starts a continuation', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma, true)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'failed')
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status, 'expired')
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
})
