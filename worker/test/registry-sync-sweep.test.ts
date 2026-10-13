import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { maybeSyncRegistry } from '../src/control/registry-sync-sweep.js'

test('worker uses only the shared complete-success watermark', async () => {
  let query: unknown
  const prisma = { mcpRegistrySyncRun: {
    findFirst: async (value: unknown) => { query = value; return { successfulAt: new Date() } },
  } } as unknown as PrismaClient
  assert.equal((await maybeSyncRegistry(prisma)).outcome, 'fresh')
  assert.deepEqual(query, {
    where: { source: 'nessie-catalog', successfulAt: { not: null } },
    orderBy: { successfulAt: 'desc' }, select: { successfulAt: true },
  })
})