import assert from 'node:assert/strict'
import test from 'node:test'
import type { CommsMessage, PrismaClient } from '@prisma/client'
import { serializeCommsMessageRows } from '../src/services/comms/message-page.js'

test('sent history follows the canonical message on its conversation in the selected team', async () => {
  const messages = ['a', 'b', 'other', 'note'].map(id => ({
    id, kind: id === 'note' ? 'note' : 'outbound', conversationId: 'thread', occurredAt: new Date(),
  })) as CommsMessage[]
  let lookups = 0
  const db = {
    user: { findMany: async () => [] },
    outboxItem: { findMany: async ({ where }: { where: unknown }) => {
      lookups++
      assert.deepEqual(where, { organizationId: 'org', teamId: 'team', status: 'sent',
        messageId: { in: ['a', 'b', 'other'] } })
      return [
        { messageId: 'b', conversationId: 'thread', id: 'second' },
        { messageId: 'a', conversationId: 'thread', id: 'first' },
        { messageId: 'other', conversationId: 'different', id: 'unrelated' },
      ]
    } },
  } as unknown as PrismaClient
  const result = await serializeCommsMessageRows(db, 'org', messages, 'team')
  assert.deepEqual(result.map(row => row.outboxItemId), ['first', 'second', undefined, undefined])
  const unscoped = await serializeCommsMessageRows(db, 'org', messages)
  assert.ok(unscoped.every(row => !row.outboxItemId))
  assert.equal(lookups, 1)
})
