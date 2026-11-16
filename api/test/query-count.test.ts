import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createDatabaseOperationObserver, recordOutboundCall } from '@nessie/runtime'
import { countRequestQueries, createPrismaQueryCounter, requestQueryCount } from './support/query-count.js'

test('query counter isolates concurrent operations and only counts the UOA origin', async () => {
  const observe = createDatabaseOperationObserver({ slowQueryMs: 0 })
  const run = (count: number) => countRequestQueries(async () => {
    for (let index = 0; index < count; index++) {
      await Promise.resolve()
      observe({ model: 'Agent', operation: 'findMany', durationMs: 1 })
      recordOutboundCall('https://uoa.test/org/me', 2)
      recordOutboundCall('https://elsewhere.test/not-uoa', 3)
    }
    return count
  }, 'https://uoa.test')
  const results = await Promise.all([run(1), run(3)])
  assert.deepEqual(results, [{ result: 1, queries: 1, uoaCalls: 1 }, { result: 3, queries: 3, uoaCalls: 3 }])
})

test('HTTP counters accept singular and plural spans and reject missing instrumentation', () => {
  assert.deepEqual(requestQueryCount('db;dur=1;desc="1 query", uoa;dur=2;desc="1 call"'),
    { queries: 1, uoaCalls: 1 })
  assert.deepEqual(requestQueryCount(['db;dur=1;desc="12 queries"', 'uoa;dur=2;desc="0 calls"']),
    { queries: 12, uoaCalls: 0 })
  assert.throws(() => requestQueryCount(undefined), /Missing db/)
})

test('SQL counter drains delayed statements and serializes measurements on its isolated client', async () => {
  let listener = (_event: { query: string }): void => {}
  const client = {
    $on: (_event: 'query', onQuery: typeof listener) => { listener = onQuery },
    $queryRawUnsafe: async (query: string) => { setImmediate(() => listener({ query })); return [] },
  }
  const count = createPrismaQueryCounter(client)
  const operation = async (queries: number) => {
    for (let index = 0; index < queries; index++) setImmediate(() => listener({ query: 'SELECT relation' }))
    return queries
  }
  const [first, second] = await Promise.all([count(() => operation(2)), count(() => operation(1))])
  assert.equal(first.queries, 2)
  assert.equal(second.queries, 1)
})

test('SQL counter measures a real Prisma statement and excludes its marker queries',
  { skip: !process.env.DATABASE_URL }, async () => {
    const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
    try {
      const count = createPrismaQueryCounter(prisma)
      const first = await count(() => prisma.$queryRawUnsafe('SELECT 42'))
      const second = await count(async () => 'cached')
      assert.equal(first.queries, 1)
      assert.equal(first.uoaCalls, 0)
      assert.equal(second.queries, 0)
    } finally { await prisma.$disconnect() }
  })
