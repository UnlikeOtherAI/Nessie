import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import test from 'node:test'

import { disconnectPrismaClient, getPrismaClient, type DbOperation } from '../src/index.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * `getPrismaClient({ onOperation })` is what Server-Timing's `db` span and the
 * slow-query log stand on. Pinned here against a real Postgres: every kind of
 * operation is reported, it is reported in the caller's async context (or no
 * request could claim its queries), and an argument value never reaches the
 * observer. Read-only, so it shares a database safely.
 */
runDatabaseTest('every operation is observed in its caller\'s context, without its arguments', async (t) => {
  const seen: Array<DbOperation & { request: string | undefined }> = []
  const requestContext = new AsyncLocalStorage<string>()
  const prisma = getPrismaClient({
    connectionLimit: 2,
    onOperation: operation => seen.push({ ...operation, request: requestContext.getStore() }),
  })
  t.after(disconnectPrismaClient)
  const marker = 'observed-operations-marker@example.invalid'

  await requestContext.run('request-1', async () => {
    await prisma.user.findMany({ where: { email: marker }, take: 1 })
    await prisma.$queryRaw`SELECT ${marker}::text AS value`
    await prisma.$transaction(async (tx) => {
      await tx.organization.count({ where: { name: marker } })
    })
    await prisma.$transaction([prisma.user.count({ where: { email: marker } })])
  })

  assert.deepEqual(seen.map(({ model, operation, request }) => ({ model, operation, request })), [
    { model: 'User', operation: 'findMany', request: 'request-1' },
    { model: undefined, operation: '$queryRaw', request: 'request-1' },
    { model: 'Organization', operation: 'count', request: 'request-1' },
    { model: 'User', operation: 'count', request: 'request-1' },
  ])
  assert.ok(seen.every(operation => operation.durationMs >= 0))
  assert.equal(JSON.stringify(seen).includes(marker), false)
})
