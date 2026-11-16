import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { countAgentRunFailures } from '../src/services/agent-read-model.js'

test('attention bounds candidates and counts failure events without reading payloads', async () => {
  let queries = 0
  const prisma = { run: {
    findMany: async (query: unknown) => {
      queries += 1
      assert.deepEqual(query, { orderBy: { finishedAt: 'desc' }, select: { finishedAt: true, id: true }, take: 20,
        where: { agentId: 'agent', status: 'failed', triggerDeliveryId: { not: null } } })
      return [{ id: 'newest' }, { id: 'without-event' }]
    },
    count: async (query: unknown) => {
      queries += 1
      assert.deepEqual(query, { where: { id: { in: ['newest', 'without-event'] },
        tasks: { some: { events: { some: { eventType: 'run.failed' } } } } } })
      return 1
    },
  } } as unknown as PrismaClient
  assert.equal(await countAgentRunFailures(prisma, 'agent'), 1)
  assert.equal(queries, 2)
})

test('attention needs only one query when no failure candidates exist', async () => {
  const prisma = { run: { findMany: async () => [], count: async () => {
    assert.fail('an empty preview must not count anything')
  } } } as unknown as PrismaClient
  assert.equal(await countAgentRunFailures(prisma, 'agent'), 0)
})
