import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'

import { resolveRunOccurrenceDelivery, resolveRunTriggerDelivery } from '../src/run-trigger-lineage.js'
import { createSourceTrigger, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/** The one recursive read of a run's ancestry, on Postgres: no cap on length, loops and scope refused. */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const continuation = (prisma: PrismaClient, seed: SourceSeed, of: string, data: Partial<{
  triggerId: string; threadId: string; agentId: string; principalUserId: string }> = {}) =>
  prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.chatId, status: 'completed',
    principalUserId: seed.personId, continuationOfRunId: of, ...data } })

const scopeOf = (seed: SourceSeed, runId: string) =>
  ({ runId, agentId: seed.agentId, threadId: seed.chatId, organizationId: seed.organizationId })

runDatabaseTest('a long continuation chain reaches its receipt in one read', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { reportThreadId: seed.chatId })
    const receipt = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
      runThreadId: seed.chatId } })
    const root = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.chatId,
      status: 'completed', principalUserId: seed.personId, triggerId: trigger.id, triggerDeliveryId: receipt.id } })
    let last = root.id
    // Past the 64 links the old walk stopped at.
    for (let i = 0; i < 70; i += 1) last = (await continuation(prisma, seed, last, { triggerId: trigger.id })).id
    assert.deepEqual(await resolveRunTriggerDelivery(prisma, scopeOf(seed, last)),
      { triggerId: trigger.id, triggerDeliveryId: receipt.id, sourceRunId: root.id })
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma, scopeOf(seed, last)),
      { kind: 'found', runThreadId: seed.chatId })
  })
})

runDatabaseTest('a loop, an ancestor elsewhere and a changed principal are invalid; a bare root is none', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const bare = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.chatId,
      status: 'completed', principalUserId: seed.personId, triggerId: trigger.id } })
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma, scopeOf(seed, bare.id)), { kind: 'none' })
    const onBare = await continuation(prisma, seed, bare.id)
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma, scopeOf(seed, onBare.id)), { kind: 'none' },
      'a continuation of a run with no receipt compares with the target')

    const a = await continuation(prisma, seed, bare.id)
    const b = await continuation(prisma, seed, a.id)
    await prisma.$executeRaw(Prisma.sql`UPDATE runs SET continuation_of_run_id = ${b.id}::uuid
      WHERE id = ${a.id}::uuid`)
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma, scopeOf(seed, b.id)), { kind: 'invalid' }, 'loop')

    const elsewhere = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.secondChatId,
      status: 'completed', principalUserId: seed.personId } })
    const fromElsewhere = await continuation(prisma, seed, elsewhere.id)
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma, scopeOf(seed, fromElsewhere.id)),
      { kind: 'invalid' }, 'an ancestor in another thread breaks the lineage')
    const otherAgent = await prisma.run.create({ data: { agentId: seed.otherAgentId, threadId: seed.chatId,
      status: 'completed', principalUserId: seed.personId } })
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma,
      scopeOf(seed, (await continuation(prisma, seed, otherAgent.id)).id)), { kind: 'invalid' })
    const otherPrincipal = await continuation(prisma, seed, bare.id, { principalUserId: seed.teammateId })
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma,
      scopeOf(seed, (await continuation(prisma, seed, otherPrincipal.id)).id)), { kind: 'invalid' })
    assert.deepEqual(await resolveRunOccurrenceDelivery(prisma,
      { ...scopeOf(seed, bare.id), organizationId: randomUUID() }), { kind: 'invalid' },
    'a run outside the scope is no lineage at all')
  })
})
