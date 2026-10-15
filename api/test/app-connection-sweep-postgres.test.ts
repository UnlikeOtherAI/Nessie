import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { sweepAppConnectionContinuations } from '../src/services/app-connection-continuation.js'
import { cleanupWaitingCard, seedWaitingCard, type WaitingCardSeed } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a real continuation beyond 200 retained requests progresses despite independent old failures', async (t) => {
  const prisma = new PrismaClient()
  const prefix = randomUUID().slice(0, 8)
  const ids = Array.from({ length: 201 }, (_, index) =>
    `${prefix}-0000-4000-8000-${String(index).padStart(12, '0')}`)
  const seeds: WaitingCardSeed[] = []
  const organizationIds: string[] = []
  let passed = false
  t.after(async () => {
    try {
      if (passed) {
        for (const seed of seeds) await cleanupWaitingCard(prisma, seed)
      } else {
        t.diagnostic(`Retained N42 fixture: ${JSON.stringify({ organizationIds,
          requestRange: [ids[0], ids[200]], runs: seeds.map((seed) => seed.run.id) })}`)
      }
    } finally { await prisma.$disconnect() }
  })
  // Record each organization as it is created, so a partially failed seed is
  // discoverable even when seedWaitingCard never returns its completed tuple.
  const recording = new Proxy(prisma, { get(target, property) {
    if (property !== 'organization') return Reflect.get(target, property)
    return new Proxy(target.organization, { get(delegate, operation) {
      if (operation !== 'create') return Reflect.get(delegate, operation)
      return async (args: Parameters<typeof delegate.create>[0]) => {
        const organization = await delegate.create(args)
        organizationIds.push(organization.id)
        return organization
      }
    } })
  } })
  const parked = await seedWaitingCard(recording)
  seeds.push(parked)
  const ready = await seedWaitingCard(recording)
  seeds.push(ready)
  const candidateId = randomUUID()
  const expiresAt = new Date(Date.now() + 60 * 60_000)
  const rows = ids.map((id, index) => {
    const seed = index < 200 ? parked : ready
    return {
      id, organizationId: seed.organization.id, threadId: seed.thread.id,
      messageId: randomUUID(), originRunId: seed.run.id, originTriggerMessageId: seed.trigger.id,
      agentId: seed.agent.id, requestedByUserId: seed.user.id, candidateCatalogEntryIds: [candidateId],
      consentSnapshot: { agent: { id: seed.agent.id, name: seed.agent.name }, candidates: [{
        catalogEntryId: candidateId, authMethod: 'oauth2', capabilityCount: 1,
        displayName: 'Fixture app', iconUrl: null, shortDescription: 'Fixture', trustLevel: 'verified',
      }], scope: { label: 'Only you', scopeId: seed.user.id, scopeType: 'user' } },
      status: index < 200 ? 'needs_client' as const : 'failed' as const,
      failureCode: index < 200 ? null : 'oauth_access_denied',
      offerCooldownUntil: new Date(), expiresAt,
      resumeState: { wait: true, actorContext: seed.actorContext,
        interactive: true, messageId: seed.trigger.id } as never,
    }
  })
  await prisma.message.createMany({ data: rows.map((row) => ({
    id: row.messageId, content: 'Connection request', role: 'assistant' as const,
    threadId: row.threadId, agentId: row.agentId,
  })) })
  await prisma.agentAppConnectionRequest.createMany({ data: rows })
  const retainedWhere = { id: { in: ids.slice(0, 200) } }
  const before = await prisma.agentAppConnectionRequest.findMany({ where: retainedWhere, orderBy: { id: 'asc' } })
  const attempted: string[] = []
  const pages: string[][] = []
  const firstFailure = new Error('Controlled oldest request read failure')
  const secondFailure = new Error('Controlled independent request read failure')
  let injectFailures = true
  const observing = new Proxy(prisma, { get(target, property) {
    if (property !== 'agentAppConnectionRequest') return Reflect.get(target, property)
    return new Proxy(target.agentAppConnectionRequest, { get(delegate, operation) {
      if (operation === 'findMany') return async (args: Parameters<typeof delegate.findMany>[0]) => {
        assert.equal(args?.take, 200)
        assert.deepEqual(args.orderBy, { id: 'asc' })
        const selected = await delegate.findMany({ ...args, where: { AND: [args.where ?? {},
          { organizationId: { in: [parked.organization.id, ready.organization.id] } }],
        } })
        pages.push(selected.map((row) => row.id))
        return selected
      }
      if (operation === 'findUnique') return async (args: Parameters<typeof delegate.findUnique>[0]) => {
        const id = args.where.id!
        attempted.push(id)
        if (injectFailures && id === ids[0]) throw firstFailure
        if (injectFailures && id === ids[150]) throw secondFailure
        return delegate.findUnique(args)
      }
      return Reflect.get(delegate, operation)
    } })
  } })

  await assert.rejects(sweepAppConnectionContinuations(observing), (error) => error === firstFailure)
  assert.deepEqual(pages.map((page) => page.length), [200, 1])
  assert.deepEqual(attempted, ids, 'both failing items leave later candidates reachable')
  const completed = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: ids[200] } })
  assert.ok(completed.continuationRunId, 'the later request actually resumes its parked run')
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: ready.run.id } })).consumedByRunId,
    completed.continuationRunId)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: ready.run.id } }), 1)
  assert.deepEqual(await prisma.agentAppConnectionRequest.findMany({ where: retainedWhere, orderBy: { id: 'asc' } }),
    before, 'all 200 failed or still-waiting requests remain intact for normal recovery')
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: parked.run.id } })).status, 'waiting_input')

  injectFailures = false
  attempted.length = 0
  pages.length = 0
  await sweepAppConnectionContinuations(observing)
  assert.deepEqual(attempted, ids.slice(0, 200), 'the next ordinary sweep retries the retained failures')
  assert.deepEqual(pages.map((page) => page.length), [200, 0])
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: ready.run.id } }), 1)
  assert.deepEqual(await prisma.agentAppConnectionRequest.findMany({ where: retainedWhere, orderBy: { id: 'asc' } }),
    before)
  passed = true
})
