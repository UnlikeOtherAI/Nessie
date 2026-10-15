import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { sweepAppConnectionContinuations } from '../src/services/app-connection-continuation.js'

test('a failed request and a persistently eligible first batch cannot starve later recovery', async () => {
  const ids = Array.from({ length: 201 }, (_, index) => String(index).padStart(5, '0'))
  const attempted: string[] = []
  const prisma = { agentAppConnectionRequest: {
    findMany: async ({ where, take, orderBy }: { where: { id?: { gt: string } }; take: number; orderBy: unknown }) => {
      assert.deepEqual(orderBy, { id: 'asc' })
      return ids.filter((id) => !where.id || id > where.id.gt).slice(0, take).map((id) => ({ id }))
    },
    findUnique: async ({ where }: { where: { id: string } }) => {
      attempted.push(where.id)
      if (where.id === ids[0]) throw new Error('Synthetic first-request failure')
      return null
    },
  } } as unknown as PrismaClient
  await assert.rejects(sweepAppConnectionContinuations(prisma), /Synthetic first-request failure/)
  assert.deepEqual(attempted, ids)
})
