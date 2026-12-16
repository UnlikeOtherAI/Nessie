import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'

// The delivery INSERT itself locks the trigger through the audience stamp.
// Inspect the preceding claim on another connection, before that implicit lock.
export function observeTicketDeliveryLocks(db: PrismaClient, ...triggerIds: string[]): PrismaClient {
  async function check() {
    for (const id of triggerIds) {
      await assert.rejects(db.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${id}::uuid
        FOR NO KEY UPDATE NOWAIT`, /55P03|could not obtain lock/)
    }
  }
  return db.$extends({ query: { agentTriggerDelivery: {
    async create({ args, query }) { await check(); return query(args) },
    async createManyAndReturn({ args, query }) { await check(); return query(args) },
  } } }) as unknown as PrismaClient
}
